import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  hexToBytes,
  http,
  isAddressEqual,
  keccak256,
  parseAbi,
  toHex,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type LocalAccount,
  type Log,
  type PublicClient,
  type Transport,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import {
  entryPoint07Abi,
  type PackedUserOperation,
} from "viem/account-abstraction";

import { FRAMEWORK, votingEnvironment } from "./framework";
import { decodeRevert } from "./revert-messages";
import { refusal, revertData, type Preflight } from "./vote";
import type { WalletCall } from "./voting-account";

/**
 * A DeleGator's user operation, signed by any of its signers and sent by any
 * account (spec/plan/delegation-account.md, "Accounts"). A DeleGator executes
 * only for the EntryPoint (`onlyEntryPointOrSelf`); no bundler and no
 * paymaster run on the Intuition chains, so the submitter sends
 * `EntryPoint.handleOps` itself, as its own beneficiary. The operation asks
 * no fee: the account prefunds nothing and its TRUST stays whole; the
 * submitter pays its transaction's gas.
 */
export type PackedUserOp = PackedUserOperation;

/** The DeleGator implementations, by their EIP-712 domain name (`NAME`, v1.3.0). */
export type DeleGatorName = "HybridDeleGator" | "MultiSigDeleGator";

/** `DeleGatorCore` v1.3.0: the nonce at key 0 and the digest its signers sign. */
const deleGatorAbi = parseAbi([
  "function getNonce() view returns (uint256)",
  "function getPackedUserOperationTypedDataHash((address sender, uint256 nonce, bytes initCode, bytes callData, bytes32 accountGasLimits, uint256 preVerificationGas, bytes32 gasFees, bytes paymasterAndData, bytes signature) op) view returns (bytes32)",
]);

/**
 * Gas limits, set rather than estimated: there is no bundler to estimate them.
 * The values ran on 13579 for both DeleGators (step 4 stress test); unused gas
 * costs nothing, since the operation pays no fee.
 */
export const VERIFICATION_GAS = 300_000n;
export const PRE_VERIFICATION_GAS = 60_000n;
/** The EntryPoint's own work around the operation: the outer transaction's margin. */
export const HANDLE_OPS_OVERHEAD = 150_000n;
/** EntryPoint v0.7's `INNER_GAS_OVERHEAD`: what `innerHandleOp` requires on top of the call's limit. */
const INNER_GAS_OVERHEAD = 10_000n;

/** A transaction's intrinsic gas (EIP-2028): 21,000, then 4 per zero byte of its data and 16 per other byte. */
export function intrinsicGas(data: Hex): bigint {
  let gas = 21_000n;
  for (const byte of hexToBytes(data)) gas += byte === 0 ? 4n : 16n;
  return gas;
}

/**
 * The gas the EntryPoint must still hold when it calls `innerHandleOp` for the
 * operation's call to get its whole limit, rounded up: the call keeps back
 * 1/64 of what is left (EIP-150), then `innerHandleOp` aborts the whole
 * transaction (`AA95 out of gas`) unless 63/64 of what it got covers the limit
 * and its overhead. Both grow with the limit, a fixed margin does not.
 */
export function callReserve(callGasLimit: bigint): bigint {
  const kept = 63n * 63n;
  return ((callGasLimit + INNER_GAS_OVERHEAD) * 64n * 64n + kept - 1n) / kept;
}

/**
 * Arbitrum's NodeInterface: no contract lives at this address, the node itself
 * answers an `eth_call` to it.
 */
const NODE_INTERFACE: Address = "0x00000000000000000000000000000000000000C8";
const nodeInterfaceAbi = parseAbi([
  "function gasEstimateL1Component(address to, bool contractCreation, bytes data) payable returns (uint64 gasEstimateForL1, uint256 baseFee, uint256 l1BaseFeeEstimate)",
]);

/**
 * The gas the node takes out of a transaction's limit before it runs, to pay
 * for posting its data on the parent chain, as the node estimates it now, and
 * a tenth more, rounded up (ADR 0202). The interface does not pad its
 * estimate, and its documentation recommends a tenth before a transaction is
 * sent: the parent chain's price can move before the transaction is mined.
 * A limit the app sets must count it: nothing else does, where a wallet's own
 * estimate would. A node with no such interface answers nothing: its chain
 * posts no data, so 0. A node that fails is not read as 0: the limit could
 * then run short. The read names its sender: without one, a batching client
 * may fold it into a Multicall3 call, which reaches no node interface and
 * answers nothing.
 */
export async function postingGas(
  client: Pick<PublicClient, "call">,
  { from, to, data }: { from: Address; to: Address; data: Hex },
): Promise<bigint> {
  const answer = await client.call({
    account: from,
    to: NODE_INTERFACE,
    data: encodeFunctionData({
      abi: nodeInterfaceAbi,
      functionName: "gasEstimateL1Component",
      args: [to, false, data],
    }),
  });
  if (!answer.data || answer.data === "0x") return 0n;
  const [gas] = decodeFunctionResult({
    abi: nodeInterfaceAbi,
    functionName: "gasEstimateL1Component",
    data: answer.data,
  });
  return gas + (gas + 9n) / 10n;
}

/** Both 16-byte halves of a packed gas word: `(high << 128) | low`. */
const packed = (high: bigint, low: bigint): Hex =>
  toHex((high << 128n) | low, { size: 32 });

/** EntryPoint v0.7 `getNonce(sender, key)`: answers for a sender with no code yet. */
const entryPointNonceAbi = parseAbi([
  "function getNonce(address sender, uint192 key) view returns (uint256)",
]);

/**
 * The unsigned operation by which `sender` runs `callData`, at its nonce
 * (key 0), with zero fees and no paymaster. With no `initCode` (the default)
 * the account exists and gives its own nonce. With an `initCode` (factory
 * address then its calldata, EntryPoint v0.7) the EntryPoint deploys the
 * account first, so the nonce is read from the EntryPoint: the account has no
 * code to answer.
 */
export async function buildUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    sender,
    callData,
    callGasLimit,
    verificationGasLimit = VERIFICATION_GAS,
    initCode = "0x",
  }: {
    chainId: number;
    sender: Address;
    callData: Hex;
    callGasLimit: bigint;
    verificationGasLimit?: bigint;
    initCode?: Hex;
  },
): Promise<PackedUserOp> {
  votingEnvironment(chainId);
  const nonce =
    initCode === "0x"
      ? await client.readContract({
          address: sender,
          abi: deleGatorAbi,
          functionName: "getNonce",
        })
      : await client.readContract({
          address: FRAMEWORK.entryPoint,
          abi: entryPointNonceAbi,
          functionName: "getNonce",
          args: [sender, 0n],
        });
  return {
    sender,
    nonce,
    initCode,
    callData,
    accountGasLimits: packed(verificationGasLimit, callGasLimit),
    preVerificationGas: PRE_VERIFICATION_GAS,
    gasFees: packed(0n, 0n),
    paymasterAndData: "0x",
    signature: "0x",
  };
}

/**
 * A raw key signs the operation: the digest is read from the account itself
 * (`getPackedUserOperationTypedDataHash`), so the domain cannot drift, and
 * signed without a prefix, the 65-byte ECDSA (v 27 or 28) that both DeleGators
 * recover against their signers.
 */
export async function signUserOpWithKey(
  client: Pick<PublicClient, "readContract">,
  account: LocalAccount,
  op: PackedUserOp,
): Promise<PackedUserOp> {
  if (!account.sign) throw new Error("This account cannot sign a raw digest");
  const hash = await client.readContract({
    address: op.sender,
    abi: deleGatorAbi,
    functionName: "getPackedUserOperationTypedDataHash",
    args: [op],
  });
  return { ...op, signature: await account.sign({ hash }) };
}

/**
 * `DeleGatorCore.PACKED_USER_OP_TYPEHASH` (v1.3.0): the packed fields, the
 * EntryPoint in place of the signature.
 */
const packedUserOpTypes = {
  PackedUserOperation: [
    { name: "sender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "initCode", type: "bytes" },
    { name: "callData", type: "bytes" },
    { name: "accountGasLimits", type: "bytes32" },
    { name: "preVerificationGas", type: "uint256" },
    { name: "gasFees", type: "bytes32" },
    { name: "paymasterAndData", type: "bytes" },
    { name: "entryPoint", type: "address" },
  ],
} as const;

/**
 * A wallet signs the operation as EIP-712 typed data on the account's own
 * domain: `name` is the implementation's `NAME`, `version` its
 * `DOMAIN_VERSION` "1", the verifying contract the account (v1.3.0 source).
 */
export async function signUserOpWithWallet(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  op: PackedUserOp,
  { chainId, accountName }: { chainId: number; accountName: DeleGatorName },
): Promise<PackedUserOp> {
  const { signature: _unsigned, ...fields } = op;
  const signature = await wallet.signTypedData({
    account: wallet.account,
    domain: {
      name: accountName,
      version: "1",
      chainId,
      verifyingContract: op.sender,
    },
    types: packedUserOpTypes,
    primaryType: "PackedUserOperation",
    message: { ...fields, entryPoint: FRAMEWORK.entryPoint },
  });
  return { ...op, signature };
}

/** The 16-byte halves of `accountGasLimits`: verification, then call. */
function gasLimits(op: PackedUserOp): { verification: bigint; call: bigint } {
  const word = BigInt(op.accountGasLimits);
  return { verification: word >> 128n, call: word & ((1n << 128n) - 1n) };
}

/**
 * The `handleOps` transaction for a signed operation, `beneficiary` (the
 * submitter) receiving the fee, zero here. Its gas is given: an estimate
 * cannot see that the EntryPoint must forward the operation's full limits. It
 * covers the transaction's intrinsic gas, which its data's length drives, the
 * verification limit, the call's limit through both holdbacks
 * (`callReserve`), the pre-verification gas and the EntryPoint's own work.
 */
export function buildHandleOpsCall(
  op: PackedUserOp,
  beneficiary: Address,
): WalletCall & { data: Hex; gas: bigint } {
  if (op.signature === "0x")
    throw new Error("The user operation is not signed");
  const { verification, call } = gasLimits(op);
  const data = encodeFunctionData({
    abi: entryPoint07Abi,
    functionName: "handleOps",
    args: [[op], beneficiary],
  });
  return {
    to: FRAMEWORK.entryPoint,
    data,
    value: 0n,
    gas:
      intrinsicGas(data) +
      verification +
      callReserve(call) +
      op.preVerificationGas +
      HANDLE_OPS_OVERHEAD,
  };
}

/** The operation's hash as EntryPoint v0.7 computes and logs it (`UserOperationLib.hash`). */
export function userOpHash(chainId: number, op: PackedUserOp): Hex {
  const inner = keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "bytes32" },
      ],
      [
        op.sender,
        op.nonce,
        keccak256(op.initCode),
        keccak256(op.callData),
        op.accountGasLimits,
        op.preVerificationGas,
        op.gasFees,
        keccak256(op.paymasterAndData),
      ],
    ),
  );
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }],
      [inner, FRAMEWORK.entryPoint, BigInt(chainId)],
    ),
  );
}

/** Which operation a receipt is read for: by its hash, or by its sender and nonce. */
export type UserOpKey =
  | { userOpHash: Hex }
  | { sender: Address; nonce: bigint };

const failure = (reason: string): Preflight & { ok: false } => ({
  ok: false,
  reason,
  message: reason,
});

function isOperation(
  key: UserOpKey,
  args: { userOpHash: Hex; sender: Address; nonce: bigint },
): boolean {
  if ("userOpHash" in key) return args.userOpHash === key.userOpHash;
  return isAddressEqual(args.sender, key.sender) && args.nonce === key.nonce;
}

/**
 * Whether the operation landed, from the `handleOps` receipt. The outer
 * transaction succeeds even when the account's call reverts: the EntryPoint
 * reports it in `UserOperationEvent.success` and `UserOperationRevertReason`.
 */
export function userOpOutcome(logs: readonly Log[], key: UserOpKey): Preflight {
  let success: boolean | null = null;
  let revert: Hex | null = null;
  for (const log of logs) {
    if (!isAddressEqual(log.address, FRAMEWORK.entryPoint)) continue;
    let event;
    try {
      event = decodeEventLog({
        abi: entryPoint07Abi,
        data: log.data,
        topics: log.topics,
      });
    } catch {
      continue; // another EntryPoint event (Deposited, BeforeExecution): not an outcome
    }
    if (
      event.eventName === "UserOperationEvent" &&
      isOperation(key, event.args)
    )
      success = event.args.success;
    if (
      event.eventName === "UserOperationRevertReason" &&
      isOperation(key, event.args)
    )
      revert = event.args.revertReason;
  }
  if (success === null)
    return failure("No UserOperationEvent for this operation");
  if (success) return { ok: true };
  return revert && revert !== "0x"
    ? refusal(revert)
    : failure("The account’s call reverted");
}

/**
 * Whoever sends `handleOps` and pays its gas: the delegation account key, or a
 * wallet. `gas` is what the transaction needs to run; the sender adds what its
 * node takes for posting the data (`postingGas`).
 */
export type Submitter = {
  address: Address;
  send(call: WalletCall & { data: Hex; gas: bigint }): Promise<{
    hash: Hex;
    receipt: TransactionReceipt;
    /** Why a reverted transaction reverted, when the submitter could read it. */
    revert?: Hex | null;
  }>;
};

/**
 * The receipt of a transaction already sent. When it can't be read the error
 * names the hash: the transaction may still land, so sending again may do it twice.
 */
export function sentReceipt(
  reader: Pick<PublicClient, "waitForTransactionReceipt">,
  hash: Hex,
): Promise<TransactionReceipt> {
  return reader.waitForTransactionReceipt({ hash }).catch((cause: unknown) => {
    throw new Error(
      `Sent as ${hash}, but its result could not be read. Check it before you send again.`,
      { cause },
    );
  });
}

/**
 * A local key as submitter: it signs and sends the transaction itself, with
 * the gas of posting its data added to its limit, then waits for the receipt.
 */
export function keySubmitter(
  account: LocalAccount,
  chain: Chain,
  transport: Transport = http(),
  /** Called once it is sent: waiting for it can fail, and it can still land (ADR 0176). */
  onSubmitted?: (hash: Hex) => void,
): Submitter {
  const wallet = createWalletClient({ account, chain, transport });
  const reader = createPublicClient({ chain, transport });
  return {
    address: account.address,
    async send({ to, data, value, gas: runs }) {
      const gas =
        runs + (await postingGas(reader, { from: account.address, to, data }));
      const hash = await wallet.sendTransaction({ to, data, value, gas });
      onSubmitted?.(hash);
      const receipt = await sentReceipt(reader, hash);
      if (receipt.status === "success") return { hash, receipt };
      // a receipt carries no revert data: run the same call again at its block
      let revert: Hex | null = null;
      try {
        await reader.call({
          account: account.address,
          to,
          data,
          value,
          gas,
          blockNumber: receipt.blockNumber,
        });
      } catch (error) {
        revert = revertData(error);
      }
      return { hash, receipt, revert };
    },
  };
}

export type UserOpResult = (
  | { ok: true }
  | { ok: false; reason: string; message: string }
) & { hash: Hex };

/** The refusal of a reverted `handleOps`: its `FailedOp` when it was read. */
function refusedOperation(revert: Hex | null | undefined) {
  return revert && decodeRevert(revert).startsWith("FailedOp")
    ? refusal(revert)
    : failure("The EntryPoint refused the operation");
}

/**
 * Signs `op`, has `submitter` send it, and reads its outcome from the receipt.
 * `hash` is the `handleOps` transaction's.
 */
export async function runUserOp({
  chainId,
  op,
  sign,
  submitter,
}: {
  chainId: number;
  op: PackedUserOp;
  sign: (op: PackedUserOp) => Promise<PackedUserOp>;
  submitter: Submitter;
}): Promise<UserOpResult> {
  const signed = await sign(op);
  const { hash, receipt, revert } = await submitter.send(
    buildHandleOpsCall(signed, submitter.address),
  );
  // a FailedOp (signature, nonce, gas) reverts the whole transaction: no event to read
  if (receipt.status !== "success")
    return { ...refusedOperation(revert), hash };
  return {
    ...userOpOutcome(receipt.logs, { userOpHash: userOpHash(chainId, signed) }),
    hash,
  };
}

/** Whether `key` holds the native token to pay `gas` at current fees. */
export async function floatCovers(
  client: Pick<PublicClient, "estimateFeesPerGas" | "getBalance">,
  { key, gas }: { key: Address; gas: bigint },
): Promise<{ ok: true } | { ok: false; need: bigint; have: bigint }> {
  const [{ maxFeePerGas }, have] = await Promise.all([
    client.estimateFeesPerGas(),
    client.getBalance({ address: key }),
  ]);
  const need = gas * maxFeePerGas;
  return have >= need ? { ok: true } : { ok: false, need, have };
}

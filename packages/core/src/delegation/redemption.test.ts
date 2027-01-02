// @vitest-environment node
import { ExecutionMode } from "@metamask/smart-accounts-kit";
import {
  encodePermissionContexts,
  encodeSingleExecution,
} from "@metamask/smart-accounts-kit/utils";
import {
  BaseError,
  decodeFunctionData,
  encodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  ExecutionRevertedError,
  parseAbi,
  parseEther,
  type Address,
  type Hex,
  type Log,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { FRAMEWORK } from "./framework";
import { questVoteEnforcerErrorsAbi } from "./quest-vote-enforcer";
import { redeemThroughManager, simulateRedemption } from "./redemption";
import {
  BUDGET_SHORT_MESSAGE,
  CALL_GAS_SHORT_MESSAGE,
} from "./revert-messages";
import {
  intrinsicGas,
  userOpHash,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";
import type { RedeemCall } from "./vote";

const CHAIN_ID = 13579;
const DA: Address = "0x9FC89E5804E90d7441150485919A6001657fA9d4";
const KEY = privateKeyToAccount(generatePrivateKey());
const DIGEST: Hex = `0x${"ab".repeat(32)}`;
const LINK: Hex = `0x${"d1".repeat(32)}`;
const CALL: RedeemCall = {
  to: FRAMEWORK.delegationManager,
  value: 0n,
  data: "0x1234abcd",
  redeemer: DA,
  callGasLimit: 1_500_000n,
};

const delegateLinkDisabled = encodeErrorResult({
  abi: questVoteEnforcerErrorsAbi,
  errorName: "DelegateLinkDisabled",
  args: [LINK],
});
const disabledDelegation = encodeErrorResult({
  abi: parseAbi(["error CannotUseADisabledDelegation()"]),
  errorName: "CannotUseADisabledDelegation",
});

/** How a simulated call ends: a revert payload, `'empty'` for a revert with no data (as viem reports the node's `execution reverted` with data `0x`), or an error thrown as it is. */
type Failure = Hex | "empty" | Error;

function fail(failure: Failure): never {
  if (failure instanceof Error) throw failure;
  if (failure === "empty")
    throw new BaseError("call reverted", {
      cause: new ExecutionRevertedError({}),
    });
  throw new BaseError("call reverted", {
    cause: Object.assign(new Error("raw"), { data: failure }),
  });
}

/**
 * The chain at the network boundary: the simulated call as the DA makes it
 * (failing with `revert` when given), the same call under the operation's
 * call gas (failing with `underTheLimit` when given), the DA's reads and the
 * voting accounts' balances.
 */
function chain(
  revert?: Failure,
  balances: Record<Address, bigint> = {},
  underTheLimit?: Failure,
) {
  const call = vi.fn<
    (call: {
      account: Address;
      to: Address;
      data: Hex;
      value?: bigint;
      gas?: bigint;
    }) => Promise<{ data: Hex }>
  >(async ({ gas }) => {
    const failure = gas === undefined ? revert : underTheLimit;
    if (failure) fail(failure);
    return { data: "0x" as Hex };
  });
  const getBalance = vi.fn<(call: { address: Address }) => Promise<bigint>>(
    async ({ address }) => balances[address] ?? 0n,
  );
  const readContract = vi.fn<
    (call: { functionName: string }) => Promise<unknown>
  >(async ({ functionName }) => {
    if (functionName === "getNonce") return 3n;
    if (functionName === "getPackedUserOperationTypedDataHash") return DIGEST;
    throw new Error(`unexpected read ${functionName}`);
  });
  // the module reaches the chain through these reads only
  return {
    client: { call, readContract, getBalance } as unknown as Pick<
      PublicClient,
      "call" | "readContract" | "getBalance"
    >, // the mock implements only the three methods the service calls
    call,
    readContract,
    getBalance,
  };
}

/** A submitter whose transaction lands with the EntryPoint's events for the operation. */
function submitter(logs: (op: PackedUserOp) => Log[] = () => []) {
  const send = vi.fn<Submitter["send"]>(async ({ data }) => {
    const { args } = decodeFunctionData({ abi: entryPoint07Abi, data });
    if (args === undefined || !Array.isArray(args[0]))
      throw new Error("not handleOps");
    const [op] = args[0] as readonly PackedUserOp[]; // handleOps(ops, beneficiary)
    // a receipt carries more fields; the outcome reads status and logs
    const receipt = {
      status: "success",
      logs: logs(op),
    } as unknown as TransactionReceipt;
    return { hash: `0x${"77".repeat(32)}` as Hex, receipt };
  });
  const s: Submitter = { address: KEY.address, send };
  return { submitter: s, send };
}

function operationEvent(op: PackedUserOp, success: boolean): Log {
  const event = entryPoint07Abi.find(
    (item) => item.type === "event" && item.name === "UserOperationEvent",
  );
  if (!event || event.type !== "event") throw new Error("UserOperationEvent");
  const args = {
    userOpHash: userOpHash(CHAIN_ID, op),
    sender: op.sender,
    paymaster: "0x0000000000000000000000000000000000000000",
  } as const;
  const topics = encodeEventTopics({
    abi: [event],
    eventName: "UserOperationEvent",
    args,
  });
  const data = encodeAbiParameters(
    [
      { type: "uint256" },
      { type: "bool" },
      { type: "uint256" },
      { type: "uint256" },
    ],
    [op.nonce, success, 0n, 100_000n],
  );
  // a log carries more fields; the outcome reads address, topics and data
  return { address: FRAMEWORK.entryPoint, topics, data } as unknown as Log;
}

describe("simulateRedemption: the DelegationManager call as the DA makes it", () => {
  it("calls redeemDelegations on the DelegationManager with the DA as caller", async () => {
    const { client, call } = chain();
    expect(await simulateRedemption(client, CALL)).toEqual({ ok: true });
    expect(call).toHaveBeenCalledWith({
      account: DA,
      to: FRAMEWORK.delegationManager,
      data: CALL.data,
      value: 0n,
    });
  });

  it("surfaces DelegateLinkDisabled with the link hash and its cause (ADR 0039)", async () => {
    const { client } = chain(delegateLinkDisabled);
    expect(await simulateRedemption(client, CALL)).toEqual({
      ok: false,
      reason: `DelegateLinkDisabled(${LINK})`,
      message:
        "The delegate revoked the delegation account this delegation names: it must be signed again for the delegate’s new one.",
    });
  });

  it("surfaces CannotUseADisabledDelegation", async () => {
    const { client } = chain(disabledDelegation);
    expect(await simulateRedemption(client, CALL)).toEqual({
      ok: false,
      reason: "CannotUseADisabledDelegation",
      message: "This delegation was revoked.",
    });
  });
});

describe("simulateRedemption: the call again, under the gas the operation gives it (ADR 0190)", () => {
  it("runs it as the EntryPoint runs the operation’s call: from the EntryPoint, on the DA, with the call’s gas limit on top of its data’s intrinsic gas", async () => {
    const { client, call } = chain();
    expect(await simulateRedemption(client, CALL)).toEqual({ ok: true });
    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenLastCalledWith({
      account: FRAMEWORK.entryPoint,
      to: DA,
      data: CALL.data,
      gas: intrinsicGas(CALL.data) + CALL.callGasLimit,
    });
  });

  it.each([
    ["with no data", "empty" as const],
    // a nested signature check that runs out of gas reads as an invalid signature
    [
      "with another error’s data",
      encodeErrorResult({
        abi: parseAbi(["error InvalidERC1271Signature()"]),
        errorName: "InvalidERC1271Signature",
      }),
    ],
    // the two wordings read on 2026-12-29 from a call given too little gas
    [
      "at its first frame, in the words of 1155’s node",
      new BaseError("call failed", {
        cause: new Error("out of gas: out of gas"),
      }),
    ],
    [
      "at its first frame, in anvil’s words",
      new BaseError("call failed", { cause: new Error("EVM error OutOfGas") }),
    ],
    [
      "at its first frame, under a wrapper that does not repeat its cause",
      new Error("call failed", { cause: new Error("out of gas") }),
    ],
  ])(
    "refuses a vote that passes with no limit and runs out under the operation’s: it reverts %s",
    async (_how, underTheLimit) => {
      const { client } = chain(undefined, {}, underTheLimit);
      expect(await simulateRedemption(client, CALL)).toEqual({
        ok: false,
        reason: "call-gas-short",
        message: CALL_GAS_SHORT_MESSAGE,
      });
    },
  );

  it("keeps the node’s own message when the second call could not be read: the gas is not known to be short", async () => {
    const { client } = chain(undefined, {}, new Error("fetch failed"));
    expect(await simulateRedemption(client, CALL)).toEqual({
      ok: false,
      reason: "fetch failed",
      message: "fetch failed",
    });
  });

  it("does not run it for a call the chain already refuses: the first revert names the cause", async () => {
    const { client, call } = chain(disabledDelegation, {}, "empty");
    expect(await simulateRedemption(client, CALL)).toMatchObject({
      reason: "CannotUseADisabledDelegation",
    });
    expect(call).toHaveBeenCalledTimes(1);
  });
});

const VA_1: Address = "0x1111111111111111111111111111111111111111";
const VA_2: Address = "0x2222222222222222222222222222222222222222";
const redeemAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);

/** A redemption of one chain per root voting account, each execution sending `value` to the vault. */
function votesCall(voices: { root: Address; value: bigint }[]): RedeemCall {
  const link = (delegator: Address) => ({
    delegate: DA,
    delegator,
    authority: `0x${"ff".repeat(32)}` as Hex,
    caveats: [],
    salt: "0x01" as Hex,
    signature: "0x" as Hex,
  });
  const data = encodeFunctionData({
    abi: redeemAbi,
    functionName: "redeemDelegations",
    args: [
      encodePermissionContexts(voices.map((v) => [link(v.root)])),
      voices.map(() => ExecutionMode.SingleDefault),
      voices.map((v) =>
        encodeSingleExecution({
          target: FRAMEWORK.delegationManager,
          value: v.value,
          callData: "0x",
        }),
      ),
    ],
  });
  return { ...CALL, data };
}

describe("simulateRedemption: an empty revert of a vote above the owner’s budget (finding C7)", () => {
  it("names the budget when a root voting account holds less than its executions send", async () => {
    const call = votesCall([
      { root: VA_1, value: parseEther("0.2") },
      { root: VA_2, value: parseEther("0.2") },
      { root: VA_2, value: parseEther("0.2") },
    ]);
    // VA_2 covers each execution alone, not both
    const { client } = chain("empty", {
      [VA_1]: parseEther("1"),
      [VA_2]: parseEther("0.3"),
    });
    expect(await simulateRedemption(client, call)).toEqual({
      ok: false,
      reason: "budget-low",
      message: BUDGET_SHORT_MESSAGE,
      votingAccount: VA_2,
      need: parseEther("0.4"),
      have: parseEther("0.3"),
    });
  });

  it("keeps the unknown reason when every budget covers its executions", async () => {
    const call = votesCall([{ root: VA_1, value: parseEther("0.2") }]);
    const { client } = chain("empty", { [VA_1]: parseEther("1") });
    // the call's own message, as before: the budget is not the cause
    expect(await simulateRedemption(client, call)).toEqual({
      ok: false,
      reason: "call reverted",
      message: "call reverted",
    });
  });

  it("reads no balance on a revert that names its cause", async () => {
    const { client, getBalance } = chain(disabledDelegation);
    expect(
      await simulateRedemption(client, votesCall([{ root: VA_1, value: 1n }])),
    ).toMatchObject({ reason: "CannotUseADisabledDelegation" });
    expect(getBalance).not.toHaveBeenCalled();
  });
});

describe("redeemThroughManager: simulated, then a user operation the browser key signs and sends", () => {
  it("sends nothing when the simulation reverts, and returns the decoded reason", async () => {
    const { client, readContract } = chain(delegateLinkDisabled);
    const { submitter: s, send } = submitter();
    const result = await redeemThroughManager(client, {
      chainId: CHAIN_ID,
      call: CALL,
      key: KEY,
      submitter: s,
    });
    expect(result).toEqual({
      ok: false,
      reason: `DelegateLinkDisabled(${LINK})`,
      message: expect.any(String),
      hash: null,
    });
    expect(send).not.toHaveBeenCalled();
    expect(readContract).not.toHaveBeenCalled();
  });

  it("sends nothing when the vote runs out of gas under the operation’s call gas (ADR 0190)", async () => {
    const { client, readContract } = chain(undefined, {}, "empty");
    const { submitter: s, send } = submitter();
    const result = await redeemThroughManager(client, {
      chainId: CHAIN_ID,
      call: CALL,
      key: KEY,
      submitter: s,
    });
    expect(result).toEqual({
      ok: false,
      reason: "call-gas-short",
      message: CALL_GAS_SHORT_MESSAGE,
      hash: null,
    });
    expect(send).not.toHaveBeenCalled();
    expect(readContract).not.toHaveBeenCalled();
  });

  it("runs the redemption as the DA’s user operation: sender the DA, callData the redemption, call gas from the plan", async () => {
    const { client } = chain();
    const { submitter: s, send } = submitter((op) => [
      operationEvent(op, true),
    ]);
    const result = await redeemThroughManager(client, {
      chainId: CHAIN_ID,
      call: CALL,
      key: KEY,
      submitter: s,
    });
    expect(send).toHaveBeenCalledTimes(1);
    const [{ to, data }] = send.mock.calls[0];
    expect(to).toBe(FRAMEWORK.entryPoint);
    const { args } = decodeFunctionData({ abi: entryPoint07Abi, data });
    const [ops, beneficiary] = args as unknown as [
      readonly {
        sender: Address;
        nonce: bigint;
        callData: Hex;
        accountGasLimits: Hex;
        signature: Hex;
      }[],
      Address,
    ]; // handleOps(ops, beneficiary)
    expect(beneficiary).toBe(KEY.address);
    expect([ops[0].sender, ops[0].nonce, ops[0].callData]).toEqual([
      DA,
      3n,
      CALL.data,
    ]);
    expect(BigInt(ops[0].accountGasLimits) & ((1n << 128n) - 1n)).toBe(
      CALL.callGasLimit,
    );
    expect(ops[0].signature).toBe(await KEY.sign({ hash: DIGEST }));
    expect(result).toEqual({ ok: true, hash: `0x${"77".repeat(32)}` });
  });
});

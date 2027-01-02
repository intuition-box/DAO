// @vitest-environment node
import {
  concat,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  hashTypedData,
  isAddressEqual,
  keccak256,
  parseAbi,
  parseEther,
  parseTransaction,
  recoverAddress,
  sliceHex,
  toFunctionSelector,
  toHex,
  zeroAddress,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type Log,
  type PublicClient,
  type Transport,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import {
  entryPoint07Abi,
  getUserOperationHash,
} from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { intuitionTestnet } from "../intuition/network";
import { FRAMEWORK } from "./framework";
import {
  buildHandleOpsCall,
  buildUserOp,
  callReserve,
  floatCovers,
  HANDLE_OPS_OVERHEAD,
  intrinsicGas,
  keySubmitter,
  postingGas,
  runUserOp,
  signUserOpWithKey,
  signUserOpWithWallet,
  userOpHash,
  userOpOutcome,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";

const CHAIN_ID = 13579;
const SENDER: Address = "0x9FC89E5804E90d7441150485919A6001657fA9d4";
const SUBMITTER: Address = "0x1111111111111111111111111111111111111111";
const CALL_DATA: Hex = "0xdeadbeef";
const DIGEST: Hex = `0x${"ab".repeat(32)}`;

const managerErrors = parseAbi(["error CannotUseADisabledDelegation()"]);

/** The revert data of EntryPoint v0.7 refusing the first operation for `reason`. */
function failedOp(reason: string): Hex {
  return encodeErrorResult({
    abi: parseAbi(["error FailedOp(uint256 opIndex, string reason)"]),
    errorName: "FailedOp",
    args: [0n, reason],
  });
}

/** Arbitrum's NodeInterface, which the node itself answers: no contract lives there. */
const NODE_INTERFACE: Address = "0x00000000000000000000000000000000000000C8";
const nodeInterfaceAbi = parseAbi([
  "function gasEstimateL1Component(address to, bool contractCreation, bytes data) payable returns (uint64 gasEstimateForL1, uint256 baseFee, uint256 l1BaseFeeEstimate)",
]);

/** The node's answer for a transaction: the gas of posting its data, its base fee and the parent chain's (1155, 2026-12-30). */
const postingAnswer = (gas: bigint): Hex =>
  encodeAbiParameters(
    [{ type: "uint64" }, { type: "uint256" }, { type: "uint256" }],
    [gas, 10_000_000n, 4_869_931n],
  );

function readClient(values: { nonce?: bigint; digest?: Hex } = {}) {
  const readContract = vi.fn<
    (call: { functionName: string }) => Promise<unknown>
  >(async ({ functionName }) => {
    if (functionName === "getNonce") return values.nonce ?? 7n;
    if (functionName === "getPackedUserOperationTypedDataHash")
      return values.digest ?? DIGEST;
    throw new Error(`unexpected read ${functionName}`);
  });
  // the module reads only through readContract: the mock carries nothing else
  return {
    client: { readContract } as unknown as Pick<PublicClient, "readContract">,
    readContract,
  };
}

async function builtOp(
  overrides: {
    callGasLimit?: bigint;
    verificationGasLimit?: bigint;
    callData?: Hex;
  } = {},
) {
  const { client } = readClient();
  return buildUserOp(client, {
    chainId: CHAIN_ID,
    sender: SENDER,
    callData: overrides.callData ?? CALL_DATA,
    callGasLimit: overrides.callGasLimit ?? 500_000n,
    verificationGasLimit: overrides.verificationGasLimit,
  });
}

const signed = (op: PackedUserOp): PackedUserOp => ({
  ...op,
  signature: `0x${"11".repeat(65)}`,
});

/** EntryPoint v0.7 events as the chain logs them. */
function entryPointLog(
  eventName: "UserOperationEvent" | "UserOperationRevertReason",
  args: Record<string, unknown>,
): Log {
  const event = entryPoint07Abi.find(
    (item) => item.type === "event" && item.name === eventName,
  );
  if (!event || event.type !== "event") throw new Error(eventName);
  // the event is picked by name at run time: its args type cannot be narrowed statically
  const topics = encodeEventTopics({
    abi: [event],
    eventName,
    args,
  } as Parameters<typeof encodeEventTopics>[0]);
  const unindexed = event.inputs.filter((input) => !input.indexed);
  const data = encodeAbiParameters(
    unindexed,
    unindexed.map((input) => args[input.name ?? ""]),
  );
  // a log carries more fields; the outcome reads address, topics and data
  return { address: FRAMEWORK.entryPoint, topics, data } as unknown as Log;
}

const operationEvent = (hash: Hex, success: boolean, nonce = 7n) =>
  entryPointLog("UserOperationEvent", {
    userOpHash: hash,
    sender: SENDER,
    paymaster: zeroAddress,
    nonce,
    success,
    actualGasCost: 0n,
    actualGasUsed: 100_000n,
  });

const revertEvent = (hash: Hex, revertReason: Hex, nonce = 7n) =>
  entryPointLog("UserOperationRevertReason", {
    userOpHash: hash,
    sender: SENDER,
    nonce,
    revertReason,
  });

describe("buildUserOp", () => {
  it("asks no fee, reads the nonce from the account, packs the gas limits", async () => {
    const { client, readContract } = readClient({ nonce: 42n });
    const op = await buildUserOp(client, {
      chainId: CHAIN_ID,
      sender: SENDER,
      callData: CALL_DATA,
      callGasLimit: 500_000n,
    });

    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: SENDER, functionName: "getNonce" }),
    );
    expect(op.nonce).toBe(42n);
    expect(op.gasFees).toBe(toHex(0n, { size: 32 }));
    expect(op.initCode).toBe("0x");
    expect(op.paymasterAndData).toBe("0x");
    expect(op.signature).toBe("0x");
    expect(op.preVerificationGas).toBe(60_000n);
    expect(BigInt(sliceHex(op.accountGasLimits, 0, 16))).toBe(300_000n);
    expect(BigInt(sliceHex(op.accountGasLimits, 16, 32))).toBe(500_000n);
  });

  it("takes a verification gas limit", async () => {
    const op = await builtOp({ verificationGasLimit: 450_000n });
    expect(BigInt(sliceHex(op.accountGasLimits, 0, 16))).toBe(450_000n);
  });

  it("carries an initCode and reads the nonce of a sender not yet deployed from the EntryPoint", async () => {
    const { client, readContract } = readClient({ nonce: 0n });
    const initCode: Hex = `0x${"69aa".repeat(10)}c0ffee`;
    const op = await buildUserOp(client, {
      chainId: CHAIN_ID,
      sender: SENDER,
      callData: CALL_DATA,
      callGasLimit: 1n,
      initCode,
    });

    expect(op.initCode).toBe(initCode);
    expect(op.nonce).toBe(0n);
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: FRAMEWORK.entryPoint,
        functionName: "getNonce",
        args: [SENDER, 0n],
      }),
    );
    expect(readContract).not.toHaveBeenCalledWith(
      expect.objectContaining({ address: SENDER }),
    );
  });

  it("refuses a chain the framework is not verified on", async () => {
    const { client } = readClient();
    await expect(
      buildUserOp(client, {
        chainId: 1,
        sender: SENDER,
        callData: CALL_DATA,
        callGasLimit: 1n,
      }),
    ).rejects.toThrow(/not verified on chain 1/);
  });
});

describe("signUserOpWithKey", () => {
  it("signs the digest the account computes, with a raw signature that recovers to the key", async () => {
    const key = privateKeyToAccount(generatePrivateKey());
    const op = await builtOp();
    const { client, readContract } = readClient();

    const result = await signUserOpWithKey(client, key, op);

    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: SENDER,
        functionName: "getPackedUserOperationTypedDataHash",
        args: [op],
      }),
    );
    expect(result).toEqual({ ...op, signature: result.signature });
    expect(result.signature).toHaveLength(2 + 130);
    expect(["1b", "1c"]).toContain(result.signature.slice(-2));
    expect(
      await recoverAddress({ hash: DIGEST, signature: result.signature }),
    ).toBe(key.address);
  });
});

describe("signUserOpWithWallet", () => {
  /** DeleGatorCore v1.3.0 `PACKED_USER_OP_TYPEHASH`, copied from its source. */
  const PACKED_USER_OP_TYPE =
    "PackedUserOperation(address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,address entryPoint)";
  const DOMAIN_TYPE =
    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)";

  /** `getPackedUserOperationTypedDataHash` as DeleGatorCore computes it, field by field. */
  function onChainDigest(op: PackedUserOp, name: string): Hex {
    const domainSeparator = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "address" },
        ],
        [
          keccak256(toHex(DOMAIN_TYPE)),
          keccak256(toHex(name)),
          keccak256(toHex("1")),
          BigInt(CHAIN_ID),
          op.sender,
        ],
      ),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "address" },
          { type: "uint256" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "address" },
        ],
        [
          keccak256(toHex(PACKED_USER_OP_TYPE)),
          op.sender,
          op.nonce,
          keccak256(op.initCode),
          keccak256(op.callData),
          op.accountGasLimits,
          op.preVerificationGas,
          op.gasFees,
          keccak256(op.paymasterAndData),
          FRAMEWORK.entryPoint,
        ],
      ),
    );
    return keccak256(concat(["0x1901", domainSeparator, structHash]));
  }

  function walletMock() {
    // a hex literal built from a template: viem's Hex is a template-literal type
    const signTypedData = vi.fn<() => Promise<Hex>>(
      async () => `0x${"22".repeat(65)}` as Hex,
    );
    const account = privateKeyToAccount(generatePrivateKey());
    // the module calls only signTypedData and reads the account
    const wallet = { account, signTypedData } as unknown as WalletClient<
      Transport,
      Chain | undefined,
      Account
    >;
    return { wallet, signTypedData, account };
  }

  it.each(["HybridDeleGator", "MultiSigDeleGator"] as const)(
    "signs on the %s domain the digest its contract computes",
    async (accountName) => {
      const op = await builtOp();
      const { wallet, signTypedData, account } = walletMock();

      const result = await signUserOpWithWallet(wallet, op, {
        chainId: CHAIN_ID,
        accountName,
      });

      expect(result).toEqual({ ...op, signature: `0x${"22".repeat(65)}` });
      expect(signTypedData).toHaveBeenCalledTimes(1);
      // the mock is typed without parameters; the module passes viem's typed-data request
      const [request] = signTypedData.mock.calls[0] as unknown as [
        Parameters<typeof hashTypedData>[0] & { account: Account },
      ];
      expect(request.account).toBe(account);
      expect(request.domain).toEqual({
        name: accountName,
        version: "1",
        chainId: CHAIN_ID,
        verifyingContract: SENDER,
      });
      expect(request.primaryType).toBe("PackedUserOperation");
      expect(hashTypedData(request)).toBe(onChainDigest(op, accountName));
    },
  );
});

describe("buildHandleOpsCall", () => {
  it("sends the signed operation to the EntryPoint with the submitter as beneficiary", async () => {
    const op = signed(await builtOp({ callGasLimit: 500_000n }));
    const call = buildHandleOpsCall(op, SUBMITTER);

    expect(call.to).toBe(FRAMEWORK.entryPoint);
    expect(call.value).toBe(0n);
    const decoded = decodeFunctionData({
      abi: entryPoint07Abi,
      data: call.data,
    });
    expect(decoded.functionName).toBe("handleOps");
    expect(decoded.args).toEqual([[op], SUBMITTER]);
    // the data's intrinsic gas + verification 300k + the call's 500k through both holdbacks + pre-verification 60k + the EntryPoint's own 150k
    expect(call.gas).toBe(
      intrinsicGas(call.data) + 300_000n + 526_319n + 60_000n + 150_000n,
    );
  });

  it("keeps a many-voice call's whole limit through the EntryPoint's two 1/64 holdbacks, so it never aborts with AA95", async () => {
    // ten voices: 500,000 plus 1,000,000 per chain (ADR 0046), with long args
    const callGasLimit = 10_500_000n;
    const op = signed(
      await builtOp({ callGasLimit, callData: `0x${"ab".repeat(20_000)}` }),
    );
    const { gas, data } = buildHandleOpsCall(op, SUBMITTER);
    const beforeTheCall =
      gas - intrinsicGas(data) - 300_000n - 60_000n - HANDLE_OPS_OVERHEAD;
    // innerHandleOp gets 63/64 of what is left, and needs 63/64 of that to cover the limit and its 10,000
    expect(beforeTheCall * 63n * 63n).toBeGreaterThanOrEqual(
      (callGasLimit + 10_000n) * 64n * 64n,
    );
    expect(intrinsicGas(data)).toBeGreaterThan(21_000n + 16n * 20_000n);
  });

  it("counts 4 gas per zero byte of the data and 16 per other byte, on top of 21,000", () => {
    expect(intrinsicGas("0x")).toBe(21_000n);
    expect(intrinsicGas("0x00ff00")).toBe(21_000n + 4n + 16n + 4n);
  });

  it("reserves the call's limit and the EntryPoint's 10,000 through two 1/64 holdbacks, rounded up", () => {
    expect(callReserve(0n)).toBe(10_320n);
    expect(callReserve(500_000n)).toBe(526_319n);
  });

  it("refuses an unsigned operation", async () => {
    const unsigned = await builtOp();
    expect(() => buildHandleOpsCall(unsigned, SUBMITTER)).toThrow(/not signed/);
  });
});

describe("userOpHash", () => {
  it("is the hash EntryPoint v0.7 logs", async () => {
    const op = signed(await builtOp());
    const expected = getUserOperationHash({
      chainId: CHAIN_ID,
      entryPointAddress: FRAMEWORK.entryPoint,
      entryPointVersion: "0.7",
      userOperation: {
        sender: op.sender,
        nonce: op.nonce,
        callData: op.callData,
        callGasLimit: 500_000n,
        verificationGasLimit: 300_000n,
        preVerificationGas: 60_000n,
        maxFeePerGas: 0n,
        maxPriorityFeePerGas: 0n,
        signature: op.signature,
      },
    });
    expect(userOpHash(CHAIN_ID, op)).toBe(expected);
  });
});

describe("userOpOutcome", () => {
  const HASH: Hex = `0x${"cd".repeat(32)}`;
  const OTHER: Hex = `0x${"ef".repeat(32)}`;

  it("succeeds when the operation’s event says so", () => {
    expect(
      userOpOutcome([operationEvent(HASH, true)], { userOpHash: HASH }),
    ).toEqual({ ok: true });
  });

  it("surfaces the revert reason of a failed operation", () => {
    const reason = encodeErrorResult({
      abi: managerErrors,
      errorName: "CannotUseADisabledDelegation",
    });
    const outcome = userOpOutcome(
      [revertEvent(HASH, reason), operationEvent(HASH, false)],
      { userOpHash: HASH },
    );
    expect(outcome).toMatchObject({
      ok: false,
      reason: "CannotUseADisabledDelegation",
    });
  });

  it("fails without a reason when the call reverted silently", () => {
    expect(
      userOpOutcome([operationEvent(HASH, false)], { userOpHash: HASH }),
    ).toMatchObject({
      ok: false,
      reason: "The account’s call reverted",
    });
  });

  it("fails when no event names the operation", () => {
    expect(userOpOutcome([], { userOpHash: HASH })).toMatchObject({
      ok: false,
      reason: "No UserOperationEvent for this operation",
    });
    expect(
      userOpOutcome([operationEvent(OTHER, true)], { userOpHash: HASH }),
    ).toMatchObject({ ok: false });
  });

  it("matches by sender and nonce", () => {
    expect(
      userOpOutcome([operationEvent(OTHER, true, 7n)], {
        sender: SENDER,
        nonce: 7n,
      }),
    ).toEqual({ ok: true });
    expect(
      userOpOutcome([operationEvent(OTHER, true, 8n)], {
        sender: SENDER,
        nonce: 7n,
      }),
    ).toMatchObject({ ok: false });
  });

  it("ignores logs of other contracts", () => {
    const foreign = { ...operationEvent(HASH, true), address: SUBMITTER };
    expect(userOpOutcome([foreign], { userOpHash: HASH })).toMatchObject({
      ok: false,
    });
  });
});

describe("runUserOp", () => {
  const receipt = (status: "success" | "reverted", logs: Log[]) =>
    // the run reads status and logs from the receipt
    ({ status, logs }) as unknown as TransactionReceipt;

  it("signs, submits and reads the outcome of its operation", async () => {
    const op = await builtOp();
    const hash = userOpHash(CHAIN_ID, signed(op));
    // a fixed transaction hash, a hex literal
    const send = vi.fn<Submitter["send"]>(async () => ({
      hash: "0xfeed" as Hex,
      receipt: receipt("success", [operationEvent(hash, true)]),
    }));
    const submitter: Submitter = { address: SUBMITTER, send };

    const result = await runUserOp({
      chainId: CHAIN_ID,
      op,
      sign: async (unsigned) => signed(unsigned),
      submitter,
    });

    expect(result).toEqual({ ok: true, hash: "0xfeed" });
    expect(send).toHaveBeenCalledWith(
      buildHandleOpsCall(signed(op), SUBMITTER),
    );
  });

  it("reports the operation’s revert reason", async () => {
    const op = await builtOp();
    const hash = userOpHash(CHAIN_ID, signed(op));
    const reason = encodeErrorResult({
      abi: managerErrors,
      errorName: "CannotUseADisabledDelegation",
    });
    const submitter: Submitter = {
      address: SUBMITTER,
      send: async () => ({
        hash: "0xfeed",
        receipt: receipt("success", [
          revertEvent(hash, reason),
          operationEvent(hash, false),
        ]),
      }),
    };

    const result = await runUserOp({
      chainId: CHAIN_ID,
      op,
      sign: async (unsigned) => signed(unsigned),
      submitter,
    });

    expect(result).toMatchObject({
      ok: false,
      reason: "CannotUseADisabledDelegation",
      hash: "0xfeed",
    });
  });

  it("fails when the handleOps transaction itself reverted", async () => {
    const op = await builtOp();
    const submitter: Submitter = {
      address: SUBMITTER,
      send: async () => ({ hash: "0xfeed", receipt: receipt("reverted", []) }),
    };

    const result = await runUserOp({
      chainId: CHAIN_ID,
      op,
      sign: async (unsigned) => signed(unsigned),
      submitter,
    });

    expect(result).toMatchObject({
      ok: false,
      reason: "The EntryPoint refused the operation",
      hash: "0xfeed",
    });
  });

  it.each([
    [
      "a FailedOp by its AA code",
      failedOp("AA13 initCode failed or OOG"),
      "FailedOp(0, AA13 initCode failed or OOG)",
      "The account could not be deployed with this operation. Reload the page and retry.",
    ],
    [
      "an AA code with no message by its raw reason",
      failedOp("AA96 invalid aggregator"),
      "FailedOp(0, AA96 invalid aggregator)",
      "FailedOp(0, AA96 invalid aggregator)",
    ],
    [
      "a FailedOpWithRevert by its AA code",
      encodeErrorResult({
        abi: parseAbi([
          "error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)",
        ]),
        errorName: "FailedOpWithRevert",
        args: [0n, "AA23 reverted", "0xf645eedf"],
      }),
      "FailedOpWithRevert(0, AA23 reverted, 0xf645eedf)",
      "The account refused this operation while validating it.",
    ],
    [
      "a FailedOpWithRevert by the account’s own error",
      encodeErrorResult({
        abi: parseAbi([
          "error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)",
        ]),
        errorName: "FailedOpWithRevert",
        args: [
          0n,
          "AA23 reverted",
          encodeErrorResult({
            abi: parseAbi(["error NotASigner()"]),
            errorName: "NotASigner",
          }),
        ],
      }),
      `FailedOpWithRevert(0, AA23 reverted, ${toFunctionSelector("NotASigner()")})`,
      "This key is not a signer of the delegation account.",
    ],
    [
      "any other revert as a refusal",
      "0xdeadbeef",
      "The EntryPoint refused the operation",
      "The EntryPoint refused the operation",
    ],
  ] as const)(
    "reads from a reverted handleOps %s",
    async (_case, revert, reason, message) => {
      const op = await builtOp();
      const submitter: Submitter = {
        address: SUBMITTER,
        send: async () => ({
          hash: "0xfeed",
          receipt: receipt("reverted", []),
          revert,
        }),
      };

      const result = await runUserOp({
        chainId: CHAIN_ID,
        op,
        sign: async (unsigned) => signed(unsigned),
        submitter,
      });

      expect(result).toEqual({ ok: false, reason, message, hash: "0xfeed" });
    },
  );
});

describe("postingGas: what the node takes for posting a transaction's data (ADR 0202)", () => {
  const TX = {
    from: SUBMITTER,
    to: FRAMEWORK.entryPoint,
    data: "0x1234",
  } as const;

  function nodeThat(answer: () => Promise<{ data?: Hex }>) {
    const call =
      vi.fn<
        (asked: {
          account?: Address;
          to?: Address;
          data?: Hex;
        }) => Promise<{ data?: Hex }>
      >(answer);
    // the read reaches the node through call alone
    return { client: { call } as unknown as Pick<PublicClient, "call">, call };
  }

  it("asks the node's own interface for the transaction, from its sender", async () => {
    const { client, call } = nodeThat(async () => ({
      data: postingAnswer(9_625n),
    }));

    // 9,625 and a tenth, rounded up
    expect(await postingGas(client, TX)).toBe(10_588n);

    const [asked] = call.mock.calls[0];
    expect(asked.account).toBe(SUBMITTER);
    expect(asked.to).toBe(NODE_INTERFACE);
    expect(
      decodeFunctionData({ abi: nodeInterfaceAbi, data: asked.data ?? "0x" }),
    ).toEqual({
      functionName: "gasEstimateL1Component",
      args: [FRAMEWORK.entryPoint, false, "0x1234"],
    });
  });

  it.each([
    ["no data", {}],
    ["empty data", { data: "0x" as Hex }],
  ])(
    "is 0 where the node has no such interface: the call comes back with %s",
    async (_case, answer) => {
      const { client } = nodeThat(async () => answer);

      expect(await postingGas(client, TX)).toBe(0n);
    },
  );

  it.each([
    ["1", 1n, 2n],
    ["10", 10n, 11n],
    ["11", 11n, 13n],
    ["2,077", 2_077n, 2_285n],
  ])(
    "adds a tenth, rounded up, to an estimate of %s: the interface does not pad it",
    async (_estimate, estimate, padded) => {
      const { client } = nodeThat(async () => ({
        data: postingAnswer(estimate),
      }));

      expect(await postingGas(client, TX)).toBe(padded);
    },
  );

  it("is 0 where the node estimates nothing, as 13579's does", async () => {
    const { client } = nodeThat(async () => ({ data: postingAnswer(0n) }));

    expect(await postingGas(client, TX)).toBe(0n);
  });

  it("fails when the node fails: a limit sent without that gas could run short", async () => {
    const { client } = nodeThat(async () => {
      throw new Error("429 Too Many Requests");
    });

    await expect(postingGas(client, TX)).rejects.toThrow(
      "429 Too Many Requests",
    );
  });
});

describe("keySubmitter", () => {
  const TX: Hex = `0x${"aa".repeat(32)}`;
  const CALL = {
    to: FRAMEWORK.entryPoint,
    data: "0x1234",
    value: 0n,
    gas: 1_010_000n,
  } as const;

  /**
   * A node that mines what the key sends with `status`, answers an `eth_call`
   * of the transaction by `replay`, and one to its own interface by `posting`:
   * nothing by default, as a chain that posts no data.
   */
  function node(
    status: "0x1" | "0x0",
    replay?: () => Promise<Hex>,
    posting: () => Promise<Hex> = async () => "0x",
  ) {
    const key = privateKeyToAccount(generatePrivateKey());
    const sent: Hex[] = [];
    const request = vi.fn<
      (call: { method: string; params?: unknown[] }) => Promise<unknown>
    >(async ({ method, params }) => {
      switch (method) {
        case "eth_chainId":
          return toHex(intuitionTestnet.id);
        case "eth_getTransactionCount":
          return "0x3";
        case "eth_getBlockByNumber":
          return {
            baseFeePerGas: "0x1",
            number: "0x10",
            hash: `0x${"01".repeat(32)}`,
            transactions: [],
          };
        case "eth_maxPriorityFeePerGas":
          return "0x1";
        case "eth_sendRawTransaction":
          // eth_sendRawTransaction carries one param, the signed transaction
          sent.push((params as [Hex])[0]);
          return TX;
        case "eth_blockNumber":
          return "0x11";
        case "eth_getTransactionReceipt":
          return {
            transactionHash: TX,
            blockNumber: "0x11",
            blockHash: `0x${"02".repeat(32)}`,
            status,
            logs: [],
            from: key.address,
            to: FRAMEWORK.entryPoint,
            gasUsed: "0x1",
            cumulativeGasUsed: "0x1",
            effectiveGasPrice: "0x1",
            transactionIndex: "0x0",
            type: "0x2",
            logsBloom: `0x${"00".repeat(256)}`,
          };
        case "eth_call": {
          // eth_call carries the call first, then its block
          const [asked] = params as [{ to?: Address }];
          if (asked.to && isAddressEqual(asked.to, NODE_INTERFACE))
            return posting();
          if (replay) return replay();
          throw new Error(`unexpected ${method}`);
        }
        default:
          throw new Error(`unexpected ${method}`);
      }
    });
    const submitter = keySubmitter(key, intuitionTestnet, custom({ request }));
    return { key, sent, request, submitter };
  }

  /** The calls the node got that were not to its own interface. */
  const callsOfTheTransaction = (request: ReturnType<typeof node>["request"]) =>
    request.mock.calls.filter(([call]) => {
      if (call.method !== "eth_call") return false;
      const [asked] = call.params as [{ to?: Address }]; // the call, then its block
      return !asked.to || !isAddressEqual(asked.to, NODE_INTERFACE);
    });

  it("sends the call from the key and waits for its receipt", async () => {
    const { key, sent, request, submitter } = node("0x1");

    const result = await submitter.send(CALL);

    expect(submitter.address).toBe(key.address);
    expect(result.hash).toBe(TX);
    expect(result.receipt.status).toBe("success");
    expect(sent).toHaveLength(1);
    const tx = parseTransaction(sent[0]);
    expect(tx).toMatchObject({
      to: FRAMEWORK.entryPoint.toLowerCase(),
      data: "0x1234",
      gas: 1_010_000n,
      chainId: intuitionTestnet.id,
    });
    expect(callsOfTheTransaction(request)).toEqual([]);
  });

  it("adds what the node takes for posting the data to the gas it sends (ADR 0202)", async () => {
    const { key, sent, request, submitter } = node("0x1", undefined, async () =>
      postingAnswer(9_625n),
    );

    await submitter.send(CALL);

    expect(parseTransaction(sent[0]).gas).toBe(1_010_000n + 10_588n);
    const [asked] = request.mock.calls.find(
      ([call]) => call.method === "eth_call",
    )!;
    // the call, then its block
    const [call] = asked.params as [{ from: Address; to: Address; data: Hex }];
    expect(isAddressEqual(call.from, key.address)).toBe(true);
    expect(
      decodeFunctionData({ abi: nodeInterfaceAbi, data: call.data }),
    ).toEqual({
      functionName: "gasEstimateL1Component",
      args: [FRAMEWORK.entryPoint, false, "0x1234"],
    });
  });

  it("sends nothing when the node cannot say what posting takes", async () => {
    const { sent, submitter } = node("0x1", undefined, async () => {
      throw new Error("429 Too Many Requests");
    });

    await expect(submitter.send(CALL)).rejects.toThrow("429 Too Many Requests");
    expect(sent).toEqual([]);
  });

  it("reads why a reverted transaction reverted, by calling it again at its block", async () => {
    const data = failedOp("AA24 signature error");
    const { key, request, submitter } = node("0x0", async () => {
      // a node's answer to a reverting eth_call
      throw Object.assign(new Error("execution reverted"), { code: 3, data });
    });

    const result = await submitter.send(CALL);

    expect(result.revert).toBe(data);
    const [replayed] = callsOfTheTransaction(request);
    expect(replayed?.[0].params).toEqual([
      expect.objectContaining({
        from: key.address,
        to: FRAMEWORK.entryPoint,
        data: "0x1234",
        gas: toHex(1_010_000n),
      }),
      "0x11",
    ]);
  });

  it("calls a reverted transaction again under the gas it was sent with", async () => {
    const { request, submitter } = node(
      "0x0",
      async () => "0x",
      async () => postingAnswer(9_625n),
    );

    await submitter.send(CALL);

    const [replayed] = callsOfTheTransaction(request);
    expect(replayed?.[0].params).toEqual([
      // the gas it was sent with: the run's, then 9,625 and a tenth for posting
      expect.objectContaining({ gas: toHex(1_010_000n + 10_588n) }),
      "0x11",
    ]);
  });

  it.each([
    ["the call passes this time", async (): Promise<Hex> => "0x"],
    [
      "the node does not answer",
      async (): Promise<Hex> => {
        throw new Error("fetch failed");
      },
    ],
  ])("keeps the receipt when %s", async (_case, replay) => {
    const { submitter } = node("0x0", replay);

    const result = await submitter.send(CALL);

    expect(result).toMatchObject({ hash: TX, revert: null });
    expect(result.receipt.status).toBe("reverted");
  });

  it("says what it sent before it waits, so a wait that fails doesn’t lose it", async () => {
    vi.useFakeTimers();
    const TX: Hex = `0x${"aa".repeat(32)}`;
    // a node that takes a transaction, then answers nothing about it
    const answers: Record<string, unknown> = {
      eth_chainId: toHex(intuitionTestnet.id),
      eth_getTransactionCount: "0x3",
      eth_getBlockByNumber: { baseFeePerGas: "0x1", transactions: [] },
      eth_maxPriorityFeePerGas: "0x1",
      // asked before the send, for the gas of posting the data: none here
      eth_call: "0x",
      eth_sendRawTransaction: TX,
      eth_blockNumber: "0x11",
    };
    const request = async ({ method }: { method: string }) => {
      if (method in answers) return answers[method];
      throw new Error("429 Too Many Requests");
    };
    const onSubmitted = vi.fn<(hash: Hex) => void>();
    const submitter = keySubmitter(
      privateKeyToAccount(generatePrivateKey()),
      intuitionTestnet,
      custom({ request }),
      onSubmitted,
    );

    const failure = submitter
      .send({
        to: FRAMEWORK.entryPoint,
        data: "0x1234",
        value: 0n,
        gas: 1_010_000n,
      })
      .then(String, (error: Error) => `${error} ${String(error.cause)}`);
    await vi.advanceTimersByTimeAsync(60_000);
    const said = await failure;
    expect(said).toContain(TX);
    expect(said).toMatch(/429/);
    vi.useRealTimers();

    expect(onSubmitted.mock.calls).toEqual([[TX]]);
  });
});

describe("floatCovers", () => {
  const KEY: Address = "0x2222222222222222222222222222222222222222";
  function feeClient(balance: bigint) {
    const estimateFeesPerGas = vi.fn<
      () => Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }>
    >(async () => ({
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1n,
    }));
    const getBalance = vi.fn<() => Promise<bigint>>(async () => balance);
    // floatCovers reads only fees and the key's balance
    return {
      client: { estimateFeesPerGas, getBalance } as unknown as Pick<
        PublicClient,
        "estimateFeesPerGas" | "getBalance"
      >,
      getBalance,
    };
  }

  it("says what is missing when the key cannot pay the transaction", async () => {
    const { client, getBalance } = feeClient(parseEther("0.001"));
    const result = await floatCovers(client, { key: KEY, gas: 1_000_000n });
    expect(getBalance).toHaveBeenCalledWith({ address: KEY });
    expect(result).toEqual({
      ok: false,
      need: parseEther("0.002"),
      have: parseEther("0.001"),
    });
  });

  it("passes when the key holds enough", async () => {
    const { client } = feeClient(parseEther("0.002"));
    expect(await floatCovers(client, { key: KEY, gas: 1_000_000n })).toEqual({
      ok: true,
    });
  });
});

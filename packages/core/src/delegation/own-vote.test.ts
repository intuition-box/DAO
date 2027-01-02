// @vitest-environment node
import { ExecutionMode } from "@metamask/smart-accounts-kit";
import { decodePermissionContexts } from "@metamask/smart-accounts-kit/utils";
import {
  BaseError,
  createWalletClient,
  custom,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeErrorResult,
  hexToBigInt,
  hexToBytes,
  isAddressEqual,
  parseAbi,
  parseEther,
  sliceHex,
  verifyTypedData,
  type Address,
  type Hex,
  type Log,
  type TransactionReceipt,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { failedRead } from "../test/failed-read";
import type { ManagerLinkReader } from "./active-manager";
import {
  deriveDelegationAccount,
  type DelegationAccount,
} from "./delegation-account";
import { FRAMEWORK } from "./framework";
import { saveManagerKey, type KeyStorage } from "./manager-key-store";
import {
  buildManagerLink,
  managerLinkHash,
  signManagerLink,
} from "./manager-link";
import {
  castOwnVote,
  planOwnVote,
  type OwnVoteContext,
  type OwnVoteEntry,
  type OwnVoteInput,
  type OwnVotePlan,
} from "./own-vote";
import {
  ARGS_ABI,
  type DomainPath,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import type { SignedDelegation } from "./signing";
import {
  callReserve,
  HANDLE_OPS_OVERHEAD,
  userOpHash,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";
import { deriveVotingAccount } from "./voting-account";

const CHAIN = 13579;
/** `packages/core/deployments/13579.json`: the enforcer with the delegate link (ADR 0039) and the collection. */
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6",
  enforcer: "0xEF4bf8cD70729BD1121011D25b58830fD52328C6",
  daoId: null,
  collectionId:
    "0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659",
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};

// Throwaway keys, used only to sign offline in this test.
const OWNER_KEY = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const OWNER = OWNER_KEY.address;
const BROWSER_KEY = {
  privateKey:
    "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as Hex,
};
const BROWSER = privateKeyToAccount(BROWSER_KEY.privateKey).address;

const QUEST: Hex = `0x${"90".repeat(32)}`;
const ENTRY_A: Hex = `0x${"a0".repeat(32)}`;
const ENTRY_B: Hex = `0x${"b1".repeat(32)}`;
/** `(entry, best of, quest)` and its counter-triple, per entry. */
const TRIPLE: Record<Hex, Hex> = {
  [ENTRY_A]: `0x${"a1".repeat(32)}`,
  [ENTRY_B]: `0x${"b2".repeat(32)}`,
};
const COUNTER: Record<Hex, Hex> = {
  [TRIPLE[ENTRY_A]]: `0x${"a2".repeat(32)}`,
  [TRIPLE[ENTRY_B]]: `0x${"b3".repeat(32)}`,
};
const ENTRY_OF: Record<Hex, Hex> = {
  [TRIPLE[ENTRY_A]]: ENTRY_A,
  [COUNTER[TRIPLE[ENTRY_A]]]: ENTRY_A,
  [TRIPLE[ENTRY_B]]: ENTRY_B,
  [COUNTER[TRIPLE[ENTRY_B]]]: ENTRY_B,
};
const entryOf = (termId: Hex) => ENTRY_OF[termId];

const CURVE = 1n;
const MIN_DEPOSIT = parseEther("0.001");
const DIGEST: Hex = `0x${"ab".repeat(32)}`;
const TX: Hex = `0x${"77".repeat(32)}`;

const ENTRIES: OwnVoteEntry[] = [
  { termId: TRIPLE[ENTRY_A], side: "for", amount: parseEther("0.3") },
  {
    termId: COUNTER[TRIPLE[ENTRY_B]],
    side: "against",
    amount: parseEther("0.2"),
  },
];

const walletClient = createWalletClient({
  account: OWNER_KEY,
  transport: custom({
    request: async () => {
      throw new Error("signing is local: no request reaches the network");
    },
  }),
});

async function managerLink(
  manager: DelegationAccount,
  salt: Hex = "0x01",
): Promise<SignedDelegation> {
  const unsigned = await buildManagerLink({
    config: CONFIG,
    wallet: OWNER,
    capPerQuest: parseEther("1"),
    manager,
    salt,
  });
  return signManagerLink(walletClient, unsigned, CONFIG);
}

function memoryStorage(): KeyStorage {
  const map = new Map<string, string>();
  return {
    get: async (id) => map.get(id) ?? null,
    set: async (id, value) => void map.set(id, value),
    delete: async (id) => void map.delete(id),
  };
}

type World = {
  links?: SignedDelegation[];
  disabled?: Hex[];
  signers?: Address[];
  deployed?: boolean;
  budget?: bigint;
  float?: bigint;
  /** Terms the owner holds shares on. */
  held?: Hex[];
  revert?: Hex;
  keyKept?: boolean;
  /** What the node estimates for posting a transaction's data; unset: its chain posts none. */
  posting?: bigint;
};

/** Arbitrum's NodeInterface, which the node itself answers. */
const NODE_INTERFACE: Address = "0x00000000000000000000000000000000000000C8";
const nodeInterfaceAbi = parseAbi([
  "function gasEstimateL1Component(address to, bool contractCreation, bytes data) payable returns (uint64 gasEstimateForL1, uint256 baseFee, uint256 l1BaseFeeEstimate)",
]);

/** The chain at the network boundary, as the planner and the cast read it. */
async function world(w: World = {}) {
  const dm = await deriveDelegationAccount(CHAIN, OWNER, 1);
  const va = await deriveVotingAccount(CHAIN, OWNER);
  const links = w.links ?? [await managerLink(dm)];
  const storage = memoryStorage();
  if (w.keyKept ?? true)
    await saveManagerKey(
      CHAIN,
      OWNER,
      { address: BROWSER, privateKey: BROWSER_KEY.privateKey },
      storage,
    );
  const readContract = vi.fn<
    (call: {
      functionName: string;
      args?: readonly unknown[];
    }) => Promise<unknown>
  >(async ({ functionName, args }) => {
    switch (functionName) {
      case "getBondingCurveConfig":
        return {
          registry: FRAMEWORK.delegationManager,
          defaultCurveId: CURVE,
        };
      case "getGeneralConfig":
        return { minDeposit: MIN_DEPOSIT, feeDenominator: 10_000n };
      case "calculateTripleId":
        return TRIPLE[args?.[0] as Hex]; // (entry, best of, quest): the entry is the first argument
      case "getCounterIdFromTripleId":
        return COUNTER[args?.[0] as Hex]; // the triple is the only argument
      case "getShares":
        return (w.held ?? []).includes(args?.[1] as Hex) ? 5n : 0n; // (owner, term, curve)
      case "previewDeposit":
        return [(args?.[2] as bigint) * 2n, args?.[2] as bigint]; // (term, curve, assets): two shares per wei
      case "disabledDelegations":
        return (w.disabled ?? []).includes(args?.[0] as Hex); // the hash is the only argument
      case "isSigner":
        return (w.signers ?? [OWNER, BROWSER]).includes(args?.[0] as Address); // the address is the only argument
      case "getNonce":
        return 3n;
      case "getPackedUserOperationTypedDataHash":
        return DIGEST;
      default:
        throw new Error(`unexpected read ${functionName}`);
    }
  });
  const getBalance = vi.fn<(call: { address: Address }) => Promise<bigint>>(
    async ({ address }) => {
      if (address === va.address) return w.budget ?? parseEther("1");
      if (address === BROWSER) return w.float ?? parseEther("1");
      throw new Error(`unexpected balance ${address}`);
    },
  );
  const getCode = vi.fn<() => Promise<Hex | undefined>>(async () =>
    (w.deployed ?? true) ? ("0x6080" as Hex) : undefined,
  );
  const estimateFeesPerGas = vi.fn<
    () => Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }>
  >(async () => ({
    maxFeePerGas: 10n,
    maxPriorityFeePerGas: 1n,
  }));
  const call = vi.fn<
    (call: {
      account: Address;
      to: Address;
      data: Hex;
      value: bigint;
    }) => Promise<{ data: Hex }>
  >(async (asked) => {
    if (isAddressEqual(asked.to, NODE_INTERFACE))
      return {
        data:
          w.posting === undefined
            ? ("0x" as Hex)
            : encodeAbiParameters(
                [{ type: "uint64" }, { type: "uint256" }, { type: "uint256" }],
                [w.posting, 10_000_000n, 4_869_931n],
              ),
      };
    if (w.revert)
      throw new BaseError("call reverted", {
        cause: Object.assign(new Error("raw"), { data: w.revert }),
      });
    return { data: "0x" as Hex };
  });
  // the planner and the cast reach the chain through these reads only
  const client = {
    readContract,
    getBalance,
    getCode,
    estimateFeesPerGas,
    call,
    verifyTypedData,
  } as unknown as OwnVoteContext["client"] & Parameters<typeof castOwnVote>[0];
  const ctx: OwnVoteContext = {
    config: CONFIG,
    client,
    links: {
      managerLinksOf: vi.fn<ManagerLinkReader["managerLinksOf"]>(
        async () => links,
      ),
    },
    storage,
  };
  return { ctx, client, dm, va, links, readContract, call };
}

/** The path up to the DAO the caller read (`readVotePath`): every link's args carry it (ADR 0154). */
const VOTE_PATH: DomainPath = {
  path: [CONFIG.collectionId, `0x${"da".repeat(32)}`],
  hopAdmins: [
    "0x7777777777777777777777777777777777777777",
    "0x7777777777777777777777777777777777777777",
  ],
};

const plan = (
  ctx: OwnVoteContext,
  entries: OwnVoteEntry[] = ENTRIES,
  over: Partial<OwnVoteInput> = {},
) =>
  planOwnVote(ctx, {
    wallet: OWNER,
    questId: QUEST,
    entryOf,
    slippageBps: 100n,
    entries,
    votePath: VOTE_PATH,
    ...over,
  });

const LINES = [
  {
    termId: TRIPLE[ENTRY_A],
    assets: parseEther("0.3"),
    minShares: (parseEther("0.6") * 9_900n) / 10_000n,
  },
  {
    termId: COUNTER[TRIPLE[ENTRY_B]],
    assets: parseEther("0.2"),
    minShares: (parseEther("0.4") * 9_900n) / 10_000n,
  },
];

const redeemAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);

describe("planOwnVote: the DA casts the owner’s vote", () => {
  it("redeems the manager link alone, from the DA, depositing for the wallet", async () => {
    const { ctx, dm, links } = await world();
    const result = await plan(ctx);
    if (result.kind !== "manager")
      throw new Error(`expected a delegation account plan, got ${result.kind}`);
    expect(result.call.to).toBe(FRAMEWORK.delegationManager);
    expect(result.call.redeemer).toBe(dm.address);
    expect(result.key.address).toBe(BROWSER);
    expect(result.deposits).toEqual(LINES);
    expect(result.total).toBe(parseEther("0.5"));

    const { args } = decodeFunctionData({
      abi: redeemAbi,
      data: result.call.data,
    });
    const [contexts, modes, executions] = args;
    const [chain] = decodePermissionContexts([...contexts]);
    expect(contexts).toHaveLength(1);
    expect(chain).toHaveLength(1);
    expect(managerLinkHash(chain[0])).toBe(managerLinkHash(links[0]));
    expect(modes).toEqual([ExecutionMode.SingleDefault]);
    // the own vote gives the entries, the path up to the DAO and no schedule witness (ADRs 0033, 0154)
    const [voteArgs] = decodeAbiParameters(ARGS_ABI, chain[0].caveats[0].args);
    expect(voteArgs.sessionId).toBe(QUEST);
    expect([voteArgs.path, voteArgs.hopAdmins]).toEqual([
      VOTE_PATH.path,
      VOTE_PATH.hopAdmins,
    ]);
    expect(voteArgs.entryIds).toEqual([ENTRY_A, ENTRY_B]);
    expect([voteArgs.startsOn.timestamp, voteArgs.endsOn.timestamp]).toEqual([
      "0x",
      "0x",
    ]);

    const execution = executions[0];
    expect(sliceHex(execution, 0, 20).toLowerCase()).toBe(
      CONFIG.multivault.toLowerCase(),
    );
    expect(hexToBigInt(sliceHex(execution, 20, 52))).toBe(parseEther("0.5"));
    const deposit = decodeFunctionData({
      abi: multivaultV2Abi,
      data: sliceHex(execution, 52),
    });
    expect(deposit.functionName).toBe("depositBatch");
    expect(deposit.args).toEqual([
      OWNER,
      LINES.map((l) => l.termId),
      [CURVE, CURVE],
      LINES.map((l) => l.assets),
      LINES.map((l) => l.minShares),
    ]);
  });
});

describe("planOwnVote: the wallet votes, and the plan says why", () => {
  it("no-manager-link: the wallet has never signed one", async () => {
    const { ctx } = await world({ links: [] });
    expect(await plan(ctx)).toMatchObject({
      kind: "wallet",
      reason: "no-manager-link",
      deposits: LINES,
    });
  });

  it("link-disabled: its only manager link was revoked", async () => {
    const dm = await deriveDelegationAccount(CHAIN, OWNER, 1);
    const link = await managerLink(dm);
    const { ctx } = await world({
      links: [link],
      disabled: [managerLinkHash(link)],
    });
    expect(await plan(ctx)).toMatchObject({
      kind: "wallet",
      reason: "link-disabled",
    });
  });

  it("ambiguous-manager-link: two live links, no DA picked", async () => {
    const dm = await deriveDelegationAccount(CHAIN, OWNER, 1);
    const { ctx } = await world({
      links: [await managerLink(dm, "0x01"), await managerLink(dm, "0x02")],
    });
    expect(await plan(ctx)).toMatchObject({
      kind: "wallet",
      reason: "ambiguous-manager-link",
    });
  });

  it("no-key: this browser keeps no key for the wallet", async () => {
    const { ctx } = await world({ keyKept: false });
    expect(await plan(ctx)).toMatchObject({ kind: "wallet", reason: "no-key" });
  });

  it("key-not-signer: the kept key was removed from the DA", async () => {
    const { ctx } = await world({ signers: [OWNER] });
    expect(await plan(ctx)).toMatchObject({
      kind: "wallet",
      reason: "key-not-signer",
    });
  });

  it("key-not-signer: the DA is not deployed", async () => {
    const { ctx } = await world({ deployed: false });
    expect(await plan(ctx)).toMatchObject({
      kind: "wallet",
      reason: "key-not-signer",
    });
  });

  it("budget-low: the voting account holds less than the vote", async () => {
    const { ctx } = await world({ budget: parseEther("0.4") });
    expect(await plan(ctx)).toMatchObject({
      kind: "wallet",
      reason: "budget-low",
      need: parseEther("0.5"),
      have: parseEther("0.4"),
    });
  });

  it("float-low: the key cannot pay the user operation’s gas", async () => {
    const { ctx } = await world({ float: 1n });
    const result = await plan(ctx);
    expect(result).toMatchObject({
      kind: "wallet",
      reason: "float-low",
      have: 1n,
    });
    // handleOps gas at 10 wei: verification 300k, the call's 1.5M through both holdbacks, pre-verification 60k, overhead 150k, and the data's intrinsic gas
    const need =
      result.kind === "wallet" && result.reason === "float-low"
        ? result.need
        : 0n;
    expect(need % 10n).toBe(0n);
    const intrinsic =
      need / 10n -
      (300_000n + callReserve(1_500_000n) + 60_000n + HANDLE_OPS_OVERHEAD);
    expect(intrinsic).toBeGreaterThan(21_000n);
    expect(intrinsic).toBeLessThan(200_000n);
  });

  it("float-low counts the gas of the transaction the key sends, its signature included", async () => {
    // the vote as the key sends it, signed
    const funded = await world();
    const { submitter: s, send } = submitter();
    await castOwnVote(funded.client, {
      chainId: CHAIN,
      plan: managerPlan(await plan(funded.ctx)),
      submitter: s,
    });
    const [{ data, gas: sent }] = send.mock.calls[0];
    const { args } = decodeFunctionData({ abi: entryPoint07Abi, data });
    const [op] = args[0] as readonly PackedUserOp[]; // handleOps(ops, beneficiary)
    const zeroBytes = hexToBytes(op.signature).filter((b) => b === 0).length;

    // the same vote from a key that holds 1 wei: what the float check asks for, at 10 wei
    const { ctx } = await world({ float: 1n });
    const result = await plan(ctx);
    const counted =
      result.kind === "wallet" && result.reason === "float-low"
        ? result.need / 10n
        : 0n;
    // never less than the transaction carries: a zero byte of its signature costs 12 gas less
    expect(counted - sent).toBe(12n * BigInt(zeroBytes));
  });

  it("float-low counts what the node takes for posting the transaction's data (ADR 0202)", async () => {
    // the same vote from a key that holds 1 wei, at 10 wei, on a chain that posts its data and on one that does not
    const counted = async (posting?: bigint) => {
      const { ctx, call } = await world({ float: 1n, posting });
      const result = await plan(ctx);
      return {
        gas:
          result.kind === "wallet" && result.reason === "float-low"
            ? result.need / 10n
            : 0n,
        call,
      };
    };
    const posts = await counted(9_625n);
    const postsNothing = await counted();

    // 9,625 and a tenth, rounded up
    expect(posts.gas - postsNothing.gas).toBe(10_588n);
    // the node is asked about the key's own transaction: handleOps on the EntryPoint
    const asked = posts.call.mock.calls
      .map(([c]) => c)
      .find((c) => isAddressEqual(c.to, NODE_INTERFACE));
    expect(asked?.account).toBe(BROWSER);
    const { args } = decodeFunctionData({
      abi: nodeInterfaceAbi,
      data: asked?.data ?? "0x",
    });
    expect(args.slice(0, 2)).toEqual([FRAMEWORK.entryPoint, false]);
    expect(
      decodeFunctionData({ abi: entryPoint07Abi, data: args[2] }).functionName,
    ).toBe("handleOps");
  });
});

describe("planOwnVote: lines no path can cast", () => {
  it("blocked: the wallet holds the other side of an entry", async () => {
    const { ctx } = await world({ held: [COUNTER[TRIPLE[ENTRY_A]]] });
    expect(await plan(ctx)).toEqual({
      kind: "blocked",
      blocked: [
        {
          termId: TRIPLE[ENTRY_A],
          reason: "holds-other-side",
          stake: {
            owner: OWNER,
            termId: TRIPLE[ENTRY_A],
            entryId: ENTRY_A,
            holds: "against",
          },
        },
      ],
    });
  });

  it("blocked: a line under the vault’s minimum deposit", async () => {
    const { ctx } = await world();
    const entries: OwnVoteEntry[] = [
      { termId: TRIPLE[ENTRY_A], side: "for", amount: MIN_DEPOSIT - 1n },
    ];
    expect(await plan(ctx, entries)).toEqual({
      kind: "blocked",
      blocked: [
        {
          termId: TRIPLE[ENTRY_A],
          reason: "below-minimum",
          minDeposit: MIN_DEPOSIT,
        },
      ],
    });
  });

  it("throws on a side that is not its term’s", async () => {
    const { ctx } = await world();
    await expect(
      plan(ctx, [
        { termId: TRIPLE[ENTRY_A], side: "against", amount: parseEther("0.1") },
      ]),
    ).rejects.toThrow(/for side/);
  });
});

/** The read of an enforcer that has no tree: the getter is not there, so the call reverts. */
const noTree = () => failedRead({ reverts: "0x" });

/** A node's internal error on that read. viem gives it the error of a revert. */
const nodeFails = () =>
  failedRead({ error: { code: -32603, message: "Internal error" } });

describe("planOwnVote: the path up to the DAO is read only when the key casts (ADR 0191)", () => {
  /** A path the planner reads itself, with the reads it made. */
  const unread = () => vi.fn<() => Promise<DomainPath>>(async () => VOTE_PATH);

  it("reads it once for a vote the key casts, and gives it to the link", async () => {
    const { ctx } = await world();
    const votePath = unread();
    const result = managerPlan(await plan(ctx, ENTRIES, { votePath }));
    expect(votePath).toHaveBeenCalledTimes(1);
    const { args } = decodeFunctionData({
      abi: redeemAbi,
      data: result.call.data,
    });
    const [chain] = decodePermissionContexts([...args[0]]);
    const [voteArgs] = decodeAbiParameters(ARGS_ABI, chain[0].caveats[0].args);
    expect([voteArgs.path, voteArgs.hopAdmins]).toEqual([
      VOTE_PATH.path,
      VOTE_PATH.hopAdmins,
    ]);
  });

  it.each<[string, World, string]>([
    [
      "the wallet never signed a manager link",
      { links: [] },
      "no-manager-link",
    ],
    ["this browser keeps no key", { keyKept: false }, "no-key"],
    ["the kept key no longer signs", { signers: [OWNER] }, "key-not-signer"],
    [
      "the voting account holds less than the vote",
      { budget: parseEther("0.4") },
      "budget-low",
    ],
  ])("does not read it when %s", async (_, w, reason) => {
    const { ctx } = await world(w);
    const votePath = unread();
    expect(await plan(ctx, ENTRIES, { votePath })).toMatchObject({
      kind: "wallet",
      reason,
    });
    expect(votePath).not.toHaveBeenCalled();
  });

  it("does not read it for a line the vault would refuse", async () => {
    const { ctx } = await world({ held: [COUNTER[TRIPLE[ENTRY_A]]] });
    const votePath = unread();
    expect((await plan(ctx, ENTRIES, { votePath })).kind).toBe("blocked");
    expect(votePath).not.toHaveBeenCalled();
  });

  it("no-vote-path: the enforcer cannot give it, so the wallet votes the same lines", async () => {
    const { ctx } = await world();
    const votePath = async () => {
      throw await noTree();
    };
    expect(await plan(ctx, ENTRIES, { votePath })).toEqual({
      kind: "wallet",
      reason: "no-vote-path",
      curveId: CURVE,
      deposits: LINES,
      total: parseEther("0.5"),
    });
  });

  it("keeps a node's own failure, which says nothing of the enforcer", async () => {
    const { ctx } = await world();
    const failure = await nodeFails();
    const votePath = async () => {
      throw failure;
    };
    await expect(plan(ctx, ENTRIES, { votePath })).rejects.toBe(failure);
  });
});

describe("planOwnVote: a side the wallet withdraws whole before the vote (ADR 0191)", () => {
  const AGAINST_A = COUNTER[TRIPLE[ENTRY_A]];
  const FOR_B = TRIPLE[ENTRY_B];

  it("does not block the line that takes its place", async () => {
    const { ctx } = await world({ held: [AGAINST_A] });
    expect(
      await plan(ctx, ENTRIES, { withdrawnFirst: [AGAINST_A] }),
    ).toMatchObject({ kind: "manager", deposits: LINES });
  });

  it("is told by its term id, whatever its case", async () => {
    const { ctx } = await world({ held: [AGAINST_A] });
    const upper: Hex = `0x${AGAINST_A.slice(2).toUpperCase()}`;
    expect((await plan(ctx, ENTRIES, { withdrawnFirst: [upper] })).kind).toBe(
      "manager",
    );
  });

  it("leaves blocked a line whose other side stays held", async () => {
    const { ctx } = await world({ held: [AGAINST_A, FOR_B] });
    expect(await plan(ctx, ENTRIES, { withdrawnFirst: [AGAINST_A] })).toEqual({
      kind: "blocked",
      blocked: [
        {
          termId: COUNTER[FOR_B],
          reason: "holds-other-side",
          stake: {
            owner: OWNER,
            termId: COUNTER[FOR_B],
            entryId: ENTRY_B,
            holds: "for",
          },
        },
      ],
    });
  });
});

/** `UserOperationEvent(success)` for the operation `handleOps` carries. */
function landed(data: Hex): Log[] {
  const { args } = decodeFunctionData({ abi: entryPoint07Abi, data });
  const [op] = args[0] as readonly PackedUserOp[]; // handleOps(ops, beneficiary)
  const topics = encodeEventTopics({
    abi: entryPoint07Abi,
    eventName: "UserOperationEvent",
    args: {
      userOpHash: userOpHash(CHAIN, op),
      sender: op.sender,
      paymaster: "0x0000000000000000000000000000000000000000",
    },
  });
  const logData = encodeAbiParameters(
    [
      { type: "uint256" },
      { type: "bool" },
      { type: "uint256" },
      { type: "uint256" },
    ],
    [op.nonce, true, 0n, 100_000n],
  );
  // a log carries more fields; the outcome reads address, topics and data
  return [
    { address: FRAMEWORK.entryPoint, topics, data: logData } as unknown as Log,
  ];
}

function submitter() {
  const send = vi.fn<Submitter["send"]>(async ({ data }) => {
    // a receipt carries more fields; the outcome reads status and logs
    const receipt = {
      status: "success",
      logs: landed(data),
    } as unknown as TransactionReceipt;
    return { hash: TX, receipt };
  });
  const s: Submitter = { address: BROWSER, send };
  return { submitter: s, send };
}

const managerPlan = (p: OwnVotePlan) => {
  if (p.kind !== "manager")
    throw new Error(`expected a delegation account plan, got ${p.kind}`);
  return p;
};

describe("castOwnVote", () => {
  it("simulates from the DA, then sends the DA’s user operation through the key", async () => {
    const { ctx, client, call, dm } = await world();
    const p = managerPlan(await plan(ctx));
    const { submitter: s, send } = submitter();
    const result = await castOwnVote(client, {
      chainId: CHAIN,
      plan: p,
      submitter: s,
    });
    expect(call).toHaveBeenCalledWith({
      account: dm.address,
      to: FRAMEWORK.delegationManager,
      data: p.call.data,
      value: 0n,
    });
    expect(send).toHaveBeenCalledTimes(1);
    const [{ to, data }] = send.mock.calls[0];
    expect(to).toBe(FRAMEWORK.entryPoint);
    const { args } = decodeFunctionData({ abi: entryPoint07Abi, data });
    const [op] = args[0] as readonly PackedUserOp[]; // handleOps(ops, beneficiary)
    expect([op.sender, op.callData, op.signature]).toEqual([
      dm.address,
      p.call.data,
      await p.key.sign?.({ hash: DIGEST }),
    ]);
    expect(result).toEqual({ ok: true, hash: TX });
  });

  it("returns the decoded reason and sends nothing when the simulation reverts", async () => {
    const revert = encodeErrorResult({
      abi: parseAbi(["error CannotUseADisabledDelegation()"]),
      errorName: "CannotUseADisabledDelegation",
    });
    const { ctx } = await world();
    const p = managerPlan(await plan(ctx));
    const { client: refusing } = await world({ revert });
    const { submitter: s, send } = submitter();
    const result = await castOwnVote(refusing, {
      chainId: CHAIN,
      plan: p,
      submitter: s,
    });
    expect(result).toEqual({
      ok: false,
      reason: "CannotUseADisabledDelegation",
      message: "This delegation was revoked.",
      hash: null,
    });
    expect(send).not.toHaveBeenCalled();
  });
});

// @vitest-environment node
import {
  ExecutionMode,
  ROOT_AUTHORITY,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import {
  decodePermissionContexts,
  getDelegationHashOffchain,
} from "@metamask/smart-accounts-kit/utils";
import {
  BaseError,
  getAddress,
  pad,
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionData,
  zeroAddress,
  zeroHash,
  parseAbi,
  parseEther,
  sliceHex,
  hexToBigInt,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { olderTerms } from "../test/older-terms";
import { maxDepthFor } from "./delegation-domain";
import { buildDelegation, buildRelay, expiryCaveat } from "./delegations";
import { FRAMEWORK } from "./framework";
import { frameworkCaveats } from "./manager-link";
import {
  encodeQuestVoteArgs,
  encodeTreeTerms,
  questVoteEnforcerErrorsAbi,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import type { SignedDelegation } from "./signing";
import {
  buildVotesCall,
  chainCap,
  isManagerLink,
  isOwnVote,
  percentOf,
  preflightCall,
} from "./vote";

const MULTIVAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const WALLET: Address = "0x1111111111111111111111111111111111111111";
const T1: Hex = `0x${"a1".repeat(32)}`;
const T2: Hex = `0x${"b2".repeat(32)}`;
const T3: Hex = `0x${"c3".repeat(32)}`;

const managerAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);

/** ERC-7579 single execution: target (20) | value (32) | calldata. */
const decodeSingle = (execution: Hex) => ({
  target: sliceHex(execution, 0, 20),
  value: hexToBigInt(sliceHex(execution, 20, 52)),
  callData: sliceHex(execution, 52),
});

const decodeVote = (data: Hex) => {
  const { functionName, args } = decodeFunctionData({ abi: managerAbi, data });
  expect(functionName).toBe("redeemDelegations");
  const [contexts, modes, executions] = args;
  return {
    chains: decodePermissionContexts([...contexts]),
    modes,
    executions: executions.map(decodeSingle),
  };
};

const revertingClient = (data: Hex) =>
  ({
    call: async () => {
      throw new BaseError("call reverted", {
        cause: Object.assign(new Error("raw"), { data }),
      });
    },
  }) as unknown as PublicClient; // only `call` is reached

describe("preflightCall", () => {
  const call = {
    to: FRAMEWORK.delegationManager,
    data: "0x1234" as Hex,
    value: 0n,
  };

  it("passes when the simulation succeeds", async () => {
    const client = {
      call: async () => ({ data: "0x" }),
    } as unknown as PublicClient; // only `call` is reached
    expect(await preflightCall(client, WALLET, call)).toEqual({ ok: true });
  });

  it("surfaces the enforcer revert reason", async () => {
    const reason = "TimestampEnforcer:expired-delegation";
    const data = encodeErrorResult({
      abi: parseAbi(["error Error(string)"]),
      errorName: "Error",
      args: [reason],
    });
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason,
      message: "This delegation has expired.",
    });
  });

  it("names a framework custom error", async () => {
    const data = encodeErrorResult({
      abi: parseAbi(["error CannotUseADisabledDelegation()"]),
      errorName: "CannotUseADisabledDelegation",
    });
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason: "CannotUseADisabledDelegation",
      message: "This delegation was revoked.",
    });
  });

  it("names a QuestVoteEnforcer error with its arguments: a delegation already used on the quest (ADR 0004)", async () => {
    const quest: Hex = `0x${"0a".repeat(32)}`;
    const hash: Hex = `0x${"d1".repeat(32)}`;
    const data = encodeErrorResult({
      abi: questVoteEnforcerErrorsAbi,
      errorName: "DelegationAlreadyUsed",
      args: [hash, quest],
    });
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason: `DelegationAlreadyUsed(${hash}, ${quest})`,
      message: "This delegation was already used on this quest.",
    });
  });

  it("keeps the reason as the message when the revert speaks for itself", async () => {
    const data = encodeErrorResult({
      abi: parseAbi(["error Error(string)"]),
      errorName: "Error",
      args: ["out of gas"],
    });
    expect(await preflightCall(revertingClient(data), WALLET, call)).toEqual({
      ok: false,
      reason: "out of gas",
      message: "out of gas",
    });
  });
});

describe("buildVotesCall: one chain per voice the delegate carries (ADRs 0005, 0012, 0013)", () => {
  // Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
  const CONFIG: QuestVoteEnforcerConfig = {
    chainId: 13579,
    multivault: MULTIVAULT,
    enforcer: "0x5555555555555555555555555555555555555555",
    daoId: null,
    collectionId: `0x${"c0".repeat(32)}`,
    bestOfId: `0x${"b0".repeat(32)}`,
    startsOnId: `0x${"51".repeat(32)}`,
    endsOnId: `0x${"e0".repeat(32)}`,
  };
  const QUEST: Hex = `0x${"0a".repeat(32)}`;
  const ENTRY: Record<Hex, Hex> = {
    [T1]: `0x${"e1".repeat(32)}`,
    [T2]: `0x${"e2".repeat(32)}`,
    [T3]: `0x${"e3".repeat(32)}`,
  };
  const ADMIN: Address = "0x9999999999999999999999999999999999999999";
  const startsOn = { timestamp: "1796688000", admin: ADMIN };
  const endsOn = { timestamp: "1797292799", admin: ADMIN };
  const votePath = {
    path: [CONFIG.collectionId, `0x${"da".repeat(32)}` as const],
    hopAdmins: [ADMIN, ADMIN],
  };
  const quest = {
    config: CONFIG,
    questId: QUEST,
    entryOf: (termId: Hex) => ENTRY[termId],
    startsOn,
    endsOn,
    votePath,
  };

  const A = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  const B = getAddress("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
  const D = getAddress("0xdddddddddddddddddddddddddddddddddddddddd");
  const VA_A: Address = "0xa0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0";
  const VA_D: Address = "0xd0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0";
  const DM_A: Address = "0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
  const DM_B: Address = "0xb1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1";
  const DM_C: Address = "0xc1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1";
  const DM_D: Address = "0xd1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1";

  const signed = (d: Delegation, n: string): SignedDelegation => ({
    ...d,
    signature: `0x${n.repeat(65)}`,
    hash: getDelegationHashOffchain(d),
  });
  const managerLink = (owner: Address, va: Address, manager: Address) =>
    signed(
      {
        delegate: manager,
        delegator: va,
        authority: ROOT_AUTHORITY,
        caveats: [
          {
            enforcer: CONFIG.enforcer,
            terms: encodeTreeTerms({
              wallet: owner,
              domainId: CONFIG.collectionId,
              capPerQuest: parseEther("100"),
              manager,
              delegateLink: zeroHash,
              maxDepth: maxDepthFor(CONFIG, CONFIG.collectionId),
              snapshotRoot: zeroHash,
            }),
            args: "0x",
          },
        ],
        salt: "0x01",
        signature: "0x",
      },
      "01",
    );
  const linkA = managerLink(A, VA_A, DM_A);
  const linkD = managerLink(D, VA_D, DM_D);
  // A's voice delegated to C (cap 1), D's voice relayed by B to C (cap 0.5)
  const aToC = signed(
    buildDelegation({
      config: CONFIG,
      managerLink: linkA,
      delegateManager: DM_C,
      delegateLink: null,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther("1"),
      expiresAt: 1_900_000_000n,
    }),
    "02",
  );
  const dToB = signed(
    buildDelegation({
      config: CONFIG,
      managerLink: linkD,
      delegateManager: DM_B,
      delegateLink: null,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther("2"),
    }),
    "03",
  );
  const bToC = signed(
    buildRelay({
      config: CONFIG,
      parent: dToB,
      carrierManager: DM_B,
      nextManager: DM_C,
      delegateLink: null,
      domainId: QUEST,
      capPerQuest: parseEther("0.5"),
    }),
    "04",
  );

  const plan = {
    multivault: MULTIVAULT,
    curveId: 1n,
    quest,
    voices: [
      {
        chain: [aToC],
        wallet: A,
        deposits: [{ termId: T3, assets: parseEther("0.2"), minShares: 2n }],
      },
      {
        chain: [bToC, dToB],
        wallet: D,
        deposits: [
          { termId: T2, assets: parseEther("0.1"), minShares: 3n },
          { termId: T1, assets: parseEther("0.4"), minShares: 4n },
        ],
      },
    ],
  };

  const delegatedArgs = (termIds: Hex[]) =>
    encodeQuestVoteArgs({
      questId: QUEST,
      entryIds: termIds.map((t) => ENTRY[t]),
      startsOn,
      endsOn,
      votePath,
    });

  it("sends every voice in one redeemDelegations, each chain leaf to root", () => {
    const call = buildVotesCall(plan);
    expect(call.to).toBe(FRAMEWORK.delegationManager);
    expect(call.value).toBe(0n);
    const { chains, modes } = decodeVote(call.data);
    expect(chains.map((chain) => chain.map((link) => link.signature))).toEqual([
      [aToC.signature],
      [bToC.signature, dToB.signature],
    ]);
    expect(modes).toEqual(chains.map(() => ExecutionMode.SingleDefault));
  });

  it("credits each execution to its chain’s root wallet, one deposit per carried voice", () => {
    const { executions } = decodeVote(buildVotesCall(plan).data);
    const calls = executions.map((e) => ({
      value: e.value,
      ...decodeFunctionData({ abi: multivaultV2Abi, data: e.callData }),
    }));
    expect(calls.map((c) => [c.functionName, c.args?.[0]])).toEqual([
      ["depositBatch", A],
      ["depositBatch", D],
    ]);
    expect(calls.map((c) => c.value)).toEqual([
      parseEther("0.2"),
      parseEther("0.5"),
    ]);
    expect(calls[1].args).toEqual([
      D,
      [T2, T1],
      [1n, 1n],
      [parseEther("0.1"), parseEther("0.4")],
      [3n, 4n],
    ]);
  });

  it("hands QuestVoteEnforcer on every link the quest, the entries, the schedule witnesses and the path up to the DAO (ADRs 0008, 0154)", () => {
    const { chains } = decodeVote(buildVotesCall(plan).data);
    const expected = [delegatedArgs([T3]), delegatedArgs([T2, T1])];
    chains.forEach((chain, i) => {
      for (const link of chain) {
        for (const caveat of link.caveats) {
          const isEnforcer =
            caveat.enforcer.toLowerCase() === CONFIG.enforcer.toLowerCase();
          expect(caveat.args).toBe(isEnforcer ? expected[i] : "0x");
        }
      }
    });
  });

  it("leaves the signed delegations untouched: args are not part of the hash", () => {
    const { chains } = decodeVote(buildVotesCall(plan).data);
    expect(getDelegationHashOffchain(chains[1][0])).toBe(bToC.hash);
    expect(getDelegationHashOffchain(chains[1][1])).toBe(dToB.hash);
    expect(dToB.caveats[0].args).toBe("0x");
  });

  it("skips a voice with nothing to move and refuses a plan with nothing at all", () => {
    const { chains } = decodeVote(
      buildVotesCall({
        ...plan,
        voices: [plan.voices[0], { ...plan.voices[1], deposits: [] }],
      }).data,
    );
    expect(chains).toHaveLength(1);
    expect(() =>
      buildVotesCall({
        ...plan,
        voices: [{ ...plan.voices[0], deposits: [] }],
      }),
    ).toThrow(/Nothing to vote/);
  });

  it("refuses a carried vote above the lowest cap of its chain", () => {
    const at = (assets: bigint) => [
      { ...plan.voices[1], deposits: [{ termId: T3, assets, minShares: 0n }] },
    ];
    expect(() =>
      buildVotesCall({ ...plan, voices: at(parseEther("0.5")) }),
    ).not.toThrow();
    expect(() =>
      buildVotesCall({ ...plan, voices: at(parseEther("0.5") + 1n) }),
    ).toThrow(/cap/);
  });

  it("refuses two chains sharing a delegation: its use flag would refuse the second (ADR 0004)", () => {
    expect(() =>
      buildVotesCall({ ...plan, voices: [plan.voices[0], plan.voices[0]] }),
    ).toThrow(/once/);
  });

  it("refuses more than MAX_TERMS_PER_CALL term ids in one execution", () => {
    const many = Array.from({ length: 33 }, (_, i) => ({
      termId: T3,
      assets: BigInt(i + 1),
      minShares: 0n,
    }));
    expect(() =>
      buildVotesCall({
        ...plan,
        voices: [{ ...plan.voices[0], deposits: many }],
      }),
    ).toThrow(/32/);
  });

  it("refuses a term id whose entry is unknown", () => {
    const T4: Hex = `0x${"d4".repeat(32)}`;
    const voices = [
      {
        ...plan.voices[0],
        deposits: [{ termId: T4, assets: 1n, minShares: 1n }],
      },
    ];
    expect(() => buildVotesCall({ ...plan, voices })).toThrow(/entry/);
  });

  it("refuses a voice credited to a wallet its terms do not name: the enforcer would revert", () => {
    expect(() =>
      buildVotesCall({ ...plan, voices: [{ ...plan.voices[0], wallet: D }] }),
    ).toThrow(/wallet/);
  });

  it("refuses a caveat it cannot give args to", () => {
    const odd = {
      ...aToC,
      caveats: [
        ...aToC.caveats,
        { enforcer: B, terms: "0x" as Hex, args: "0x" as Hex },
      ],
    };
    expect(() =>
      buildVotesCall({
        ...plan,
        voices: [{ ...plan.voices[0], chain: [odd] }],
      }),
    ).toThrow(/args/);
  });

  it("refuses chains redeemed by different wallets: one sender redeems them all", () => {
    const voices = [plan.voices[0], { ...plan.voices[1], chain: [dToB] }];
    expect(() => buildVotesCall({ ...plan, voices })).toThrow(/redeem/);
  });
});

describe('buildVotesCall: the delegation account redeems (spec/plan/delegation-account.md "Chains", ADRs 0033, 0039)', () => {
  // Placeholders, never real ids.
  const CONFIG: QuestVoteEnforcerConfig = {
    chainId: 13579,
    multivault: MULTIVAULT,
    enforcer: "0x5555555555555555555555555555555555555555",
    daoId: null,
    collectionId: `0x${"c0".repeat(32)}`,
    bestOfId: `0x${"b0".repeat(32)}`,
    startsOnId: `0x${"51".repeat(32)}`,
    endsOnId: `0x${"e0".repeat(32)}`,
  };
  const QUEST: Hex = `0x${"0a".repeat(32)}`;
  const ENTRY: Record<Hex, Hex> = {
    [T1]: `0x${"e1".repeat(32)}`,
    [T2]: `0x${"e2".repeat(32)}`,
  };
  const ADMIN: Address = "0x9999999999999999999999999999999999999999";
  const startsOn = { timestamp: "1796688000", admin: ADMIN };
  const endsOn = { timestamp: "1797292799", admin: ADMIN };
  const votePath = {
    path: [CONFIG.collectionId, `0x${"da".repeat(32)}` as const],
    hopAdmins: [ADMIN, ADMIN],
  };
  const quest = {
    config: CONFIG,
    questId: QUEST,
    entryOf: (termId: Hex) => ENTRY[termId],
    startsOn,
    endsOn,
    votePath,
  };
  const ROOT: Hex = `0x${"ff".repeat(32)}`;

  const at = (n: string): Address => getAddress(`0x${n.repeat(20)}`);
  // A owns the voice; B carries and relays; C redeems. Each has a voting account and a DA.
  const [A, VA_A, DM_A, DM_B, C, VA_C, DM_C] = [
    "aa",
    "a1",
    "a2",
    "b2",
    "cc",
    "c1",
    "c2",
  ].map(at);

  const link = (
    delegator: Address,
    delegate: Address,
    authority: Hex,
    terms: Hex,
    n: string,
  ): Delegation => ({
    delegator,
    delegate,
    authority,
    caveats: [{ enforcer: CONFIG.enforcer, terms, args: "0x" }],
    salt: pad(`0x${n}`),
    signature: `0x${n.repeat(65)}`,
  });
  /** The manager link: QuestVoteEnforcer, then the framework's three (ADR 0130). */
  const managerLink = (
    wallet: Address,
    va: Address,
    dm: Address,
    cap: bigint,
    n: string,
  ): Delegation => {
    const root = link(
      va,
      dm,
      ROOT,
      encodeTreeTerms({
        wallet,
        domainId: CONFIG.collectionId,
        capPerQuest: cap,
        manager: dm,
        delegateLink: zeroHash,
        maxDepth: maxDepthFor(CONFIG, CONFIG.collectionId),
        snapshotRoot: zeroHash,
      }),
      n,
    );
    return {
      ...root,
      caveats: [...root.caveats, ...frameworkCaveats(CONFIG, wallet)],
    };
  };
  const linked = (
    from: Delegation,
    delegator: Address,
    delegate: Address,
    domainId: Hex,
    cap: bigint,
    delegateLink: Hex,
    n: string,
  ) =>
    link(
      delegator,
      delegate,
      getDelegationHashOffchain(from),
      encodeTreeTerms({
        wallet: A,
        domainId,
        capPerQuest: cap,
        manager: zeroAddress,
        delegateLink,
        maxDepth: maxDepthFor(CONFIG, domainId),
        snapshotRoot: zeroHash,
      }),
      n,
    );

  const mlA = managerLink(A, VA_A, DM_A, parseEther("2"), "11");
  const mlC = managerLink(C, VA_C, DM_C, parseEther("2"), "12");
  const aToC = linked(
    mlA,
    DM_A,
    DM_C,
    CONFIG.collectionId,
    parseEther("1"),
    getDelegationHashOffchain(mlC),
    "13",
  );
  const aToC2 = linked(
    mlA,
    DM_A,
    DM_C,
    QUEST,
    parseEther("1"),
    getDelegationHashOffchain(mlC),
    "14",
  );
  const aToB = linked(
    mlA,
    DM_A,
    DM_B,
    CONFIG.collectionId,
    parseEther("1"),
    zeroHash,
    "15",
  );
  const bToC = linked(
    aToB,
    DM_B,
    DM_C,
    QUEST,
    parseEther("0.5"),
    getDelegationHashOffchain(mlC),
    "16",
  );

  const deposits = (assets: bigint) => [{ termId: T1, assets, minShares: 1n }];
  const plan = (
    voices: {
      chain: Delegation[];
      wallet: Address;
      deposits: ReturnType<typeof deposits>;
    }[],
  ) => ({
    multivault: MULTIVAULT,
    curveId: 1n,
    quest,
    voices,
  });
  const args = (termIds: Hex[]) =>
    encodeQuestVoteArgs({
      questId: QUEST,
      entryIds: termIds.map((t) => ENTRY[t]),
      startsOn,
      endsOn,
      votePath,
    });

  it("own vote: the manager link alone, redeemed by the DA it names, crediting the wallet", () => {
    const call = buildVotesCall(
      plan([
        { chain: [mlA], wallet: A, deposits: deposits(parseEther("0.1")) },
      ]),
    );
    expect(call.redeemer).toBe(DM_A);
    expect([call.to, call.value]).toEqual([FRAMEWORK.delegationManager, 0n]);
    const { chains, executions } = decodeVote(call.data);
    expect(
      chains.map((chain) => chain.map((l) => getDelegationHashOffchain(l))),
    ).toEqual([[getDelegationHashOffchain(mlA)]]);
    expect(chains[0][0].caveats[0].args).toBe(args([T1]));
    const vault = decodeFunctionData({
      abi: multivaultV2Abi,
      data: executions[0].callData,
    });
    expect([
      executions[0].target.toLowerCase(),
      vault.functionName,
      vault.args?.[0],
    ]).toEqual([MULTIVAULT.toLowerCase(), "depositBatch", A]);
  });

  it("own vote is not a delegated one: no cap, not even the manager link’s (ADR 0033)", () => {
    expect(isOwnVote([mlA], DM_A, CONFIG)).toBe(true);
    expect(() =>
      buildVotesCall(
        plan([
          { chain: [mlA], wallet: A, deposits: deposits(parseEther("5")) },
        ]),
      ),
    ).not.toThrow();
  });

  it("reads a manager link and a delegation by their 224-byte terms (ADR 0159)", () => {
    expect(isManagerLink(mlA, CONFIG)).toBe(true);
    expect(isManagerLink(aToC, CONFIG)).toBe(false);
    expect(isOwnVote([aToC, mlA], DM_C, CONFIG)).toBe(false);
  });

  it("reads no shorter layout, as the enforcer: 128 bytes naming the DA are no manager link, and 160 bytes carry no cap (ADR 0196)", () => {
    const fields = {
      wallet: A,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther("2"),
    };
    const olderLink = {
      ...mlA,
      caveats: [
        {
          ...mlA.caveats[0],
          terms: olderTerms(128, { ...fields, manager: DM_A }),
        },
        ...mlA.caveats.slice(1),
      ],
    };
    const olderDelegation = link(
      DM_A,
      DM_C,
      getDelegationHashOffchain(mlA),
      olderTerms(160, {
        ...fields,
        delegateLink: getDelegationHashOffchain(mlC),
      }),
      "17",
    );
    expect(isManagerLink(olderLink, CONFIG)).toBe(false);
    expect(isOwnVote([olderLink], DM_A, CONFIG)).toBe(false);
    expect(chainCap([olderDelegation, mlA], CONFIG)).toBe(0n);
  });

  it("a chain through a delegation is delegated, even when it ends on the owner’s manager link", () => {
    expect(isOwnVote([aToC, mlA], DM_C, CONFIG)).toBe(false);
    expect(isOwnVote([mlA], DM_C, CONFIG)).toBe(false);
    expect(isOwnVote([aToC], DM_C, CONFIG)).toBe(false);
  });

  it("delegated vote: [delegation, managerLink], redeemed by the delegate’s DA, args on both links", () => {
    const call = buildVotesCall(
      plan([
        {
          chain: [aToC, mlA],
          wallet: A,
          deposits: deposits(parseEther("0.1")),
        },
      ]),
    );
    expect(call.redeemer).toBe(DM_C);
    const { chains } = decodeVote(call.data);
    expect(chains[0].map((l) => getDelegationHashOffchain(l))).toEqual(
      [aToC, mlA].map((l) => getDelegationHashOffchain(l)),
    );
    expect(chains[0].map((l) => l.caveats[0].args)).toEqual([
      args([T1]),
      args([T1]),
    ]);
  });

  it("hands the redeemer’s args to QuestVoteEnforcer alone: the manager link’s three framework caveats and an expiry get none (ADR 0130)", () => {
    const expiring = {
      ...aToC,
      caveats: [...aToC.caveats, expiryCaveat(1_900_000_000n)],
    };
    const call = buildVotesCall(
      plan([
        { chain: [mlA], wallet: A, deposits: deposits(parseEther("0.1")) },
      ]),
    );
    const carried = buildVotesCall(
      plan([
        {
          chain: [expiring, mlA],
          wallet: A,
          deposits: deposits(parseEther("0.1")),
        },
      ]),
    );
    const argsOf = (chain: Delegation[]) =>
      chain.map((l) => l.caveats.map((c) => [getAddress(c.enforcer), c.args]));
    const root = [
      [CONFIG.enforcer, args([T1])],
      [FRAMEWORK.enforcers.allowedTargets, "0x"],
      [FRAMEWORK.enforcers.allowedMethods, "0x"],
      [FRAMEWORK.enforcers.allowedCalldata, "0x"],
    ];
    expect(argsOf(decodeVote(call.data).chains[0])).toEqual([root]);
    expect(argsOf(decodeVote(carried.data).chains[0])).toEqual([
      [
        [CONFIG.enforcer, args([T1])],
        [FRAMEWORK.enforcers.timestamp, "0x"],
      ],
      root,
    ]);
  });

  it("leaves the manager link’s hash as signed: its four caveats travel in their order", () => {
    const { chains } = decodeVote(
      buildVotesCall(
        plan([{ chain: [aToC, mlA], wallet: A, deposits: deposits(1n) }]),
      ).data,
    );
    expect(getDelegationHashOffchain(chains[0][1])).toBe(
      getDelegationHashOffchain(mlA),
    );
  });

  it("relayed vote: [relay, delegation, managerLink], leaf to root", () => {
    const call = buildVotesCall(
      plan([
        {
          chain: [bToC, aToB, mlA],
          wallet: A,
          deposits: deposits(parseEther("0.1")),
        },
      ]),
    );
    expect(call.redeemer).toBe(DM_C);
    const { chains } = decodeVote(call.data);
    expect(chains[0].map((l) => getAddress(l.delegator))).toEqual([
      DM_B,
      DM_A,
      VA_A,
    ]);
  });

  it("reads the caps of a delegation and of the manager link: the lowest binds a delegated vote", () => {
    expect(chainCap([aToC, mlA], CONFIG)).toBe(parseEther("1"));
    expect(chainCap([bToC, aToB, mlA], CONFIG)).toBe(parseEther("0.5"));
    expect(() =>
      buildVotesCall(
        plan([
          {
            chain: [aToC, mlA],
            wallet: A,
            deposits: deposits(parseEther("1") + 1n),
          },
        ]),
      ),
    ).toThrow(/cap/);
  });

  it("two delegations of one owner share its manager link in one call: the manager link has no use flag", () => {
    const call = buildVotesCall(
      plan([
        {
          chain: [aToC, mlA],
          wallet: A,
          deposits: deposits(parseEther("0.1")),
        },
        {
          chain: [aToC2, mlA],
          wallet: A,
          deposits: deposits(parseEther("0.1")),
        },
      ]),
    );
    expect(decodeVote(call.data).chains).toHaveLength(2);
    expect(() =>
      buildVotesCall(
        plan([
          {
            chain: [aToC, mlA],
            wallet: A,
            deposits: deposits(parseEther("0.1")),
          },
          {
            chain: [aToC, mlA],
            wallet: A,
            deposits: deposits(parseEther("0.1")),
          },
        ]),
      ),
    ).toThrow(/once/);
  });

  it("refuses chains whose leaves name different DAs", () => {
    expect(() =>
      buildVotesCall(
        plan([
          { chain: [aToC, mlA], wallet: A, deposits: deposits(1n) },
          { chain: [mlA], wallet: A, deposits: deposits(1n) },
        ]),
      ),
    ).toThrow(/same account/);
  });

  it("its data is the DA’s user-operation callData too: DeleGatorCore.redeemDelegations has the same selector", () => {
    const call = buildVotesCall(
      plan([{ chain: [aToC, mlA], wallet: A, deposits: deposits(1n) }]),
    );
    const core = parseAbi([
      "function redeemDelegations(bytes[] _permissionContexts, bytes32[] _modes, bytes[] _executionCallDatas)",
    ]);
    const decoded = decodeFunctionData({ abi: core, data: call.data });
    expect(
      encodeFunctionData({
        abi: core,
        functionName: "redeemDelegations",
        args: decoded.args,
      }),
    ).toBe(call.data);
  });

  it("sizes the user operation’s call gas by the chains it redeems", () => {
    const one = buildVotesCall(
      plan([{ chain: [mlA], wallet: A, deposits: deposits(1n) }]),
    );
    const two = buildVotesCall(
      plan([
        { chain: [aToC, mlA], wallet: A, deposits: deposits(1n) },
        { chain: [aToC2, mlA], wallet: A, deposits: deposits(1n) },
      ]),
    );
    expect([one.callGasLimit, two.callGasLimit]).toEqual([
      1_500_000n,
      2_500_000n,
    ]);
  });

  describe("the call gas of a voice grows with its links and its entries (ADRs 0190, 0200)", () => {
    // every term stands for its own entry: the gas counts entries, whatever they are
    const term = (n: number): Hex => pad(toHex(n + 1));
    const entries = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        termId: term(i),
        assets: 1n,
        minShares: 1n,
      }));
    const votes = (
      voices: { chain: Delegation[]; deposits: ReturnType<typeof entries> }[],
    ) =>
      buildVotesCall({
        ...plan([]),
        quest: { ...quest, entryOf: (termId: Hex) => termId },
        voices: voices.map((voice) => ({ ...voice, wallet: A })),
      });
    // A's voice relayed from one delegation account to the next, down to C's: six links with the manager link
    const [DM_D, DM_E, DM_F] = ["d2", "e2", "f2"].map(at);
    const hop = (from: Delegation, delegate: Address, n: string) =>
      linked(
        from,
        from.delegate,
        delegate,
        CONFIG.collectionId,
        parseEther("1"),
        zeroHash,
        n,
      );
    const bToD = hop(aToB, DM_D, "21");
    const dToE = hop(bToD, DM_E, "22");
    const eToF = hop(dToE, DM_F, "23");
    const fToC = hop(eToF, DM_C, "24");
    const sixLinks = [fToC, eToF, dToE, bToD, aToB, mlA];

    it("110,000 more for each entry past the first: a relayed voice on 7 entries used 1,544,766 gas on v3, above the 1,500,000 it had", () => {
      expect(
        votes([{ chain: [bToC, aToB, mlA], deposits: entries(7) }])
          .callGasLimit,
      ).toBe(2_160_000n);
    });

    it("200,000 more for each link past the third: six links on one entry needed more than 1,500,000 on v3", () => {
      expect(
        votes([{ chain: sixLinks, deposits: entries(1) }]).callGasLimit,
      ).toBe(2_100_000n);
    });

    it("5,000 more for each link past the third on each entry past the first: every link checks every entry (ADR 0200)", () => {
      // six links on 7 entries: three links past the third, six entries past the first
      expect(
        votes([{ chain: sixLinks, deposits: entries(7) }]).callGasLimit,
      ).toBe(500_000n + 1_000_000n + 600_000n + 660_000n + 3n * 6n * 5_000n);
    });

    it("nothing more for a voice of three links or fewer on one entry", () => {
      expect(
        [[mlA], [aToC, mlA], [bToC, aToB, mlA]].map(
          (chain) => votes([{ chain, deposits: entries(1) }]).callGasLimit,
        ),
      ).toEqual([1_500_000n, 1_500_000n, 1_500_000n]);
    });

    it("each voice of the call counts its own links and its own entries", () => {
      expect(
        votes([
          { chain: [aToC, mlA], deposits: entries(7) },
          { chain: sixLinks, deposits: entries(2) },
        ]).callGasLimit,
      ).toBe(
        500_000n + (1_000_000n + 660_000n) + (1_000_000n + 710_000n + 15_000n),
      );
    });

    it("a voice that deposits nothing adds no gas: it is left out of the call", () => {
      expect(
        votes([
          { chain: [aToC, mlA], deposits: entries(3) },
          { chain: sixLinks, deposits: [] },
        ]).callGasLimit,
      ).toBe(500_000n + 1_000_000n + 220_000n);
    });
  });
});

describe("percentOf", () => {
  it("gives a part of a whole in percent, one decimal", () => {
    expect(percentOf(66_000000000000000n, 500_000000000000000n)).toBe("13.2 %");
    expect(percentOf(1n, 3n)).toBe("33.3 %");
    expect(percentOf(5n, 5n)).toBe("100 %");
  });

  it("is 0 % of an empty whole rather than a division by zero", () => {
    expect(percentOf(0n, 0n)).toBe("0 %");
  });
});

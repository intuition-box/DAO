import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { FRAMEWORK } from "@intuition-box/core/delegation/framework";
import { ARGS_ABI } from "@intuition-box/core/delegation/quest-vote-enforcer";
import { deriveVotingAccount } from "@intuition-box/core/delegation/voting-account";
import { INTUITION } from "@intuition-box/core/intuition/network";
import type { ScheduleTriple } from "@intuition-box/core/quests/schedule";
import {
  CHAIN,
  DELEGATE,
  net,
  OTHER,
  OWNER,
  publishDelegation,
  resetNet,
  tripleOf,
} from "@intuition-box/core/test/fake-network";
import { decodePermissionContexts } from "@metamask/smart-accounts-kit/utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  decodeAbiParameters,
  decodeFunctionData,
  encodeErrorResult,
  isAddressEqual,
  keccak256,
  parseAbi,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useDelegateVote } from "./use-delegate-vote";

vi.mock(
  "wagmi",
  async () => (await import("@/test/delegation-harness")).wagmiMock,
);
vi.mock(
  "@intuition-box/core/delegation/rpc-client",
  async () => (await import("@/test/delegation-harness")).rpcClientMock,
);
vi.mock(
  "wagmi/actions",
  async () => (await import("@/test/delegation-harness")).wagmiActionsMock,
);
vi.mock(
  "@/intuition/multivault",
  async () => (await import("@/test/delegation-harness")).multivaultMock,
);
vi.mock(
  "@intuition-box/core/intuition/graphql",
  async () => (await import("@/test/delegation-harness")).graphqlMock,
);
vi.mock("@intuition-box/core/delegation/manager-key-store", async (actual) =>
  (await import("@/test/delegation-harness")).keyStoreMock(actual),
);
vi.mock(
  "@/intuition/indexer",
  async () => (await import("@/test/delegation-harness")).indexerMock,
);
// QUEST_ADMINS is read from the build env: the listed admin of these tests
vi.mock("@/lib/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/constants")>()),
  QUEST_ADMINS: ["0x9999999999999999999999999999999999999999"],
}));

const ADMIN: Address = "0x9999999999999999999999999999999999999999";
const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
if (deployment.kind !== "deployed")
  throw new Error("the testnet manifest ships with the app");
const config = deployment.config;
// the path's links are tried with the admins the manifest names, here its first (ADR 0192)
const [PATH_ADMIN] = deployment.admins;

const DAY = 86_400n;
const NOW = 1_800_000_000n;
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const ENTRY: Hex = `0x${"e1".repeat(32)}`;
const T1 = tripleOf(ENTRY, config.bestOfId, QUEST);
const K1 = keccak256(T1);

/** The quest's schedule as the indexer reports it: timestamp atoms the admin holds shares on. */
const schedule = (start: bigint, end: bigint): ScheduleTriple[] => [
  {
    creator_id: ADMIN,
    predicate: { label: "starts_on" },
    object: { label: String(start), data: String(start) },
    positions: [{ account_id: ADMIN, shares: "1" }],
  },
  {
    creator_id: ADMIN,
    predicate: { label: "ends_on" },
    object: { label: String(end), data: String(end) },
    positions: [{ account_id: ADMIN, shares: "1" }],
  },
];
const OPEN = schedule(NOW - 4n * DAY, NOW + 3n * DAY);

/** The vault and the enforcer around one entry: the delegate holds `own` shares FOR it, each worth 0.1. */
function quest({ own }: { own: bigint }) {
  net.block = NOW;
  net.reads = {
    getBondingCurveConfig: () => ({ registry: ADMIN, defaultCurveId: 1n }),
    isAdmin: ({ args }) => args?.[0] === ADMIN || args?.[0] === PATH_ADMIN,
    getShares: ({ args }) => {
      const [account, term] = args as [Address, Hex]; // getShares(account, term, curve)
      // the setting's admin holds the schedule; both hold the path's links
      if (account === ADMIN || account === PATH_ADMIN) return 1n;
      if (account === DELEGATE.address && term === T1) return own;
      return 0n;
    },
    convertToAssets: ({ args }) => (args?.[2] as bigint) * 10n ** 17n, // shares
    triple: ({ args }) =>
      args?.[0] === T1
        ? [ENTRY, config.bestOfId, QUEST]
        : [
            `0x${"00".repeat(32)}`,
            `0x${"00".repeat(32)}`,
            `0x${"00".repeat(32)}`,
          ],
    getCounterIdFromTripleId: () => K1,
    isUsed: () => false,
    getVaultFees: () => ({ entryFee: 0n, exitFee: 0n, protocolFee: 0n }),
    getGeneralConfig: () => ({
      feeDenominator: 10_000n,
      minDeposit: parseEther("0.001"),
    }),
    previewDeposit: ({ args }) => [args?.[2], args?.[2]],
  };
}

const render = (meta: ScheduleTriple[], positionsKey = "1") =>
  renderHook(
    () =>
      useDelegateVote({ questId: QUEST, meta, terms: [T1, K1], positionsKey }),
    { wrapper: wrapper() },
  );

beforeEach(async () => {
  resetNet(DELEGATE.address);
  net.signer = DELEGATE;
  net.balances[(await deriveVotingAccount(CHAIN, OWNER.address)).address] =
    parseEther("10");
});

describe("useDelegateVote: the delegate’s carried voices on a quest (spec/plan/delegate-phase.md)", () => {
  it("repeats the delegate’s split for each voice, scaled to its cap, and lists an empty budget as not cast", async () => {
    quest({ own: 5n });
    await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("0.3"),
    });
    await publishDelegation(config, OTHER, DELEGATE.address);
    const { result } = render(OPEN);
    await waitFor(() => expect(result.current.data).toBeDefined());
    const data = result.current.data;
    if (data?.kind !== "open")
      throw new Error(
        `not open: ${JSON.stringify(result.current.error?.message ?? data)}`,
      );
    expect(data.hasSplit).toBe(true);
    const byOwner = Object.fromEntries(
      data.voices.map((v) => [v.owner, v.outcome]),
    );
    expect(byOwner[OWNER.address]).toMatchObject({
      kind: "cast",
      scaled: true,
      deposits: [{ termId: T1, assets: parseEther("0.3") }],
    });
    expect(byOwner[OTHER.address]).toEqual({
      kind: "skipped",
      reason: "empty-balance",
    });

    // this browser's key runs the DA's redemption, paying its gas: no wallet popup
    net.balances[net.members[DELEGATE.address].key.address] = parseEther("1");
    await act(() => result.current.cast());
    expect(net.sent.map((s) => s.to)).toEqual([FRAMEWORK.entryPoint]);
    expect(net.senders).toEqual(["key"]);
    expect(result.current.lastCast?.casts).toEqual([
      { owner: OWNER.address, amount: parseEther("0.3") },
    ]);
  });

  it("gives the enforcer the path the app reads on it, on every link of the voice: up to the DAO, each hop a listed admin the manifest names (ADRs 0154, 0192)", async () => {
    quest({ own: 5n });
    await publishDelegation(config, OWNER, DELEGATE.address);
    const { result } = render(OPEN);
    await waitFor(() => expect(result.current.data?.kind).toBe("open"));
    const data = result.current.data;
    if (data?.kind !== "open" || !data.plan.call)
      throw new Error("no voice to cast");
    const redeem = decodeFunctionData({
      abi: parseAbi([
        "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
      ]),
      data: data.plan.call.data,
    });
    const [chain] = decodePermissionContexts([...redeem.args[0]]);
    const paths = chain.map((link) => {
      const caveat = link.caveats.find((c) =>
        isAddressEqual(c.enforcer, config.enforcer),
      );
      if (!caveat) throw new Error("a link carries no QuestVoteEnforcer");
      const [args] = decodeAbiParameters(ARGS_ABI, caveat.args);
      return { path: args.path, hopAdmins: args.hopAdmins };
    });
    // the setting's admin holds each link too: the hops name the manifest's (ADR 0192)
    expect(paths).toEqual(
      chain.map(() => ({
        path: [config.collectionId, config.daoId],
        hopAdmins: [PATH_ADMIN, PATH_ADMIN],
      })),
    );
  });

  it("sends nothing when the browser key cannot pay the cast’s gas, and says so", async () => {
    quest({ own: 5n });
    await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("0.3"),
    });
    const { result } = render(OPEN);
    await waitFor(() => expect(result.current.data?.kind).toBe("open"));
    await expect(result.current.cast()).rejects.toThrow(
      /^Browser key low on gas: it holds 0, the cast needs/,
    );
    expect(net.sent).toEqual([]);
  });

  it("shows a voice whose line would fall under the vault’s minimum deposit as not cast, with the minimum, and casts the others", async () => {
    quest({ own: 5n });
    await publishDelegation(config, OWNER, DELEGATE.address, {
      cap: parseEther("0.0005"),
    });
    await publishDelegation(config, OTHER, DELEGATE.address);
    net.balances[(await deriveVotingAccount(CHAIN, OTHER.address)).address] =
      parseEther("10");
    const { result } = render(OPEN);
    await waitFor(() => expect(result.current.data).toBeDefined());
    const data = result.current.data;
    if (data?.kind !== "open")
      throw new Error(
        `not open: ${JSON.stringify(result.current.error?.message ?? data)}`,
      );
    const byOwner = Object.fromEntries(
      data.voices.map((v) => [v.owner, v.outcome]),
    );
    expect(byOwner[OWNER.address]).toEqual({
      kind: "skipped",
      reason: "below-minimum",
      minDeposit: parseEther("0.001"),
    });
    expect(byOwner[OTHER.address]).toMatchObject({
      kind: "cast",
      deposits: [{ termId: T1, assets: parseEther("0.5") }],
    });
  });

  it("shows a voice whose owner withdrew the voting account’s approval as not cast (ADR 0069)", async () => {
    quest({ own: 5n });
    await publishDelegation(config, OWNER, DELEGATE.address);
    // the vault refuses every deposit from the owner's voting account
    const data = encodeErrorResult({
      abi: parseAbi(["error MultiVault_SenderNotApproved()"]),
      errorName: "MultiVault_SenderNotApproved",
    });
    net.callError = Object.assign(new Error("execution reverted"), { data });
    const { result } = render(OPEN);
    await waitFor(() => expect(result.current.data).toBeDefined());
    const state = result.current.data;
    if (state?.kind !== "open")
      throw new Error(
        `not open: ${JSON.stringify(result.current.error?.message ?? state)}`,
      );
    expect(state.voices.map((v) => v.outcome)).toEqual([
      { kind: "skipped", reason: "not-approved" },
    ]);
  });

  it("asks the delegate to vote first when it has no split: every voice no-split, nothing to send", async () => {
    quest({ own: 0n });
    await publishDelegation(config, OWNER, DELEGATE.address);
    const { result } = render(OPEN);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toMatchObject({
      kind: "open",
      hasSplit: false,
      voices: [{ outcome: { kind: "skipped", reason: "no-split" } }],
    });
    await expect(result.current.cast()).rejects.toThrow(
      "No voice to cast right now.",
    );
  });

  it("hides a revoked voice and one whose domain does not hold the quest", async () => {
    quest({ own: 5n });
    const revoked = await publishDelegation(config, OWNER, DELEGATE.address);
    net.disabled.add(revoked.hash.toLowerCase());
    await publishDelegation(config, OTHER, DELEGATE.address, {
      domainId: `0x${"0b".repeat(32)}`,
    });
    // that domain is neither the collection nor the quest: outside it (ADR 0031)
    const { result } = render(OPEN);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({ kind: "none" });
  });

  it("outside the window, says when delegates vote", async () => {
    quest({ own: 5n });
    await publishDelegation(config, OWNER, DELEGATE.address);
    const { result } = render(schedule(NOW - DAY, NOW + 6n * DAY));
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({
      kind: "closed",
      status: "not-open",
      opensAt: NOW + 2n * DAY,
    });
  });

  it("carries nothing without a published delegation", async () => {
    quest({ own: 5n });
    const { result } = render(OPEN);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({ kind: "none" });
  });
});

import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { winnersOf } from "@intuition-box/core/quests/score-standings";
import {
  CHAIN,
  DELEGATE,
  net,
  OTHER,
  OWNER,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useQuestOutcome } from "./use-quest-outcome";

vi.mock(
  "wagmi",
  async () => (await import("@/test/delegation-harness")).wagmiMock,
);
vi.mock(
  "wagmi/actions",
  async () => (await import("@/test/delegation-harness")).wagmiActionsMock,
);
vi.mock(
  "@intuition-box/core/delegation/rpc-client",
  async () => (await import("@/test/delegation-harness")).rpcClientMock,
);
vi.mock(
  "@intuition-box/core/intuition/graphql",
  async () => (await import("@/test/delegation-harness")).graphqlMock,
);
vi.mock(
  "@/intuition/multivault",
  async () => (await import("@/test/delegation-harness")).multivaultMock,
);

const ADMIN = vi.hoisted(() => "0x868fE5943fc9F1f515b72601951eFA20B693Daf0");
vi.mock("@/lib/constants", async (original) => ({
  ...(await original<object>()),
  questAdmins: () => [ADMIN.toLowerCase()],
}));

/** Whether the network has the contract that lets delegates vote. */
const enforcer = vi.hoisted(() => ({ isThere: true }));
vi.mock(
  "@intuition-box/core/delegation/deployments",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@intuition-box/core/delegation/deployments")
      >();
    return {
      ...original,
      loadQuestVoteEnforcer: (chainId: number, multivault: Address) =>
        enforcer.isThere
          ? original.loadQuestVoteEnforcer(chainId, multivault)
          : { kind: "not-deployed", chainId },
    };
  },
);

/** The votes as they are now, which the page falls back to. */
vi.mock("./standings", () => ({
  useQuestStandings: (questId?: string) => ({
    standings: questId ? [{ label: "Moved since", split: 1 }] : [],
    triples: [],
    members: [],
    memberVoters: 0,
    isLoading: false,
    error: null,
  }),
}));

const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
const BASE = deployment.kind === "deployed" ? deployment.deployBlock : 0n;

// ten seconds from one block to the next; the quest ends five seconds after its last one
const LAST_BLOCK = BASE + 300n;
const T0 = 1_000_000;
const END = new Date((T0 + 5) * 1000 + 999);

const entry = (name: string, n: number) => ({
  term_id: id(n),
  counter_term_id: id(n + 1),
  subject: { term_id: id(n + 2), label: name },
});
const FIRST = entry("Fix the menu", 10);
const SECOND = entry("Write the guide", 20);
const holds = (account: string, term: Hex, trust: bigint) => {
  net.holdings[`${account}:${term}`.toLowerCase()] = trust * 10n ** 18n;
};

beforeEach(() => {
  resetNet(OWNER.address);
  enforcer.isThere = true;
  net.blockTime = (n) => BigInt(T0) + (n - LAST_BLOCK) * 10n;
  net.latest = LAST_BLOCK + 1000n;
  // two members, whom an admin backs
  net.claims = [
    { term_id: id(901), subject: { data: OWNER.address } },
    { term_id: id(902), subject: { data: OTHER.address } },
  ];
  holds(ADMIN, id(901), 1n);
  holds(ADMIN, id(902), 1n);
  net.questEntries = { [id(1)]: [FIRST, SECOND] };
  // one of them is for the first entry, the other for both alike
  holds(OWNER.address, FIRST.term_id, 1n);
  holds(OTHER.address, FIRST.term_id, 5n);
  holds(OTHER.address, SECOND.term_id, 5n);
  // no member: it doesn't count, whatever it stakes
  holds(DELEGATE.address, SECOND.term_id, 100n);
});
afterEach(() => {
  vi.useRealTimers();
});

const render = (end = END) =>
  renderHook(() => useQuestOutcome({ questId: id(1), end }), {
    wrapper: wrapper(),
  });
const winners = ({ standings }: ReturnType<typeof useQuestOutcome>) =>
  winnersOf(standings).map(({ label, split }) => [label, split]);

describe("useQuestOutcome: a finished quest's vote is the one at its close (ADR 0076)", () => {
  it.each([
    ["with QuestVoteEnforcer", true],
    ["without it, as mainnet when its first quest ended", false],
  ])("names the winners on a network %s", async (_, isThere) => {
    enforcer.isThere = isThere;
    const { result } = render();
    await waitFor(() => expect(winners(result.current)).toHaveLength(2));
    expect(winners(result.current)).toEqual([
      ["Fix the menu", 0.75],
      ["Write the guide", 0.25],
    ]);
    expect(result.current).toMatchObject({
      source: "snapshot",
      block: LAST_BLOCK,
      memberCount: 2,
      memberVoters: 2,
    });
    // every balance is read at the quest's last block, none as it is now
    expect(new Set(net.multicalls.map((m) => m.blockNumber))).toEqual(
      new Set([LAST_BLOCK]),
    );
  });

  it("waits for the chain to get past the end of a quest that just closed", async () => {
    vi.useFakeTimers();
    net.latest = LAST_BLOCK;
    const { result } = render();
    // long enough for a visitor whose clock is ahead
    await act(() => vi.advanceTimersByTimeAsync(12_000));
    expect(result.current).toMatchObject({
      source: "snapshot",
      isLoading: true,
    });
    net.latest = LAST_BLOCK + 1n;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(winners(result.current)).toHaveLength(2);
    expect(result.current.block).toBe(LAST_BLOCK);
  });

  it("falls back to the votes as they are now when the close can't be read, and says why", async () => {
    vi.useFakeTimers();
    net.questEntries = { [id(1)]: [{}] };
    const { result } = render();
    // after one more try, a second later
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(winners(result.current)).toEqual([["Moved since", 1]]);
    expect(result.current).toMatchObject({ source: "live", ended: true });
    expect(result.current.snapshotError).toBeInstanceOf(Error);
  });

  it("shows the close as soon as it can be read, and what stands in for it until then", async () => {
    vi.useFakeTimers();
    net.questEntries = { [id(1)]: [{}] };
    const loading: boolean[] = [];
    const { result } = renderHook(
      () => {
        const outcome = useQuestOutcome({ questId: id(1), end: END });
        loading.push(outcome.isLoading);
        return outcome;
      },
      { wrapper: wrapper() },
    );
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(result.current.source).toBe("live");
    // asked again in vain: the votes as they are now don't come and go meanwhile
    loading.length = 0;
    await act(() => vi.advanceTimersByTimeAsync(23_000));
    expect(loading).not.toContain(true);
    net.questEntries = { [id(1)]: [FIRST, SECOND] };
    await act(() => vi.advanceTimersByTimeAsync(40_000));
    expect(result.current).toMatchObject({
      source: "snapshot",
      block: LAST_BLOCK,
    });
    expect(winners(result.current)).toHaveLength(2);
  });

  it("counts the votes as they are now while the quest runs", async () => {
    const { result } = render(new Date(Date.now() + 86_400_000));
    expect(winners(result.current)).toEqual([["Moved since", 1]]);
    expect(result.current).toMatchObject({ source: "live", ended: false });
    expect(net.multicalls).toHaveLength(0);
  });
});

import type { ItemKind } from "@intuition-box/core/dao/activity";
import { deriveDelegationAccount } from "@intuition-box/core/delegation/delegation-account";
import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { deriveManagers } from "@intuition-box/core/delegation/manager-attribution";
import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  CHAIN,
  DELEGATE,
  net,
  redeemedDelegationLog,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Hex } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { isStake, useActivityFeed } from "./use-activity-feed";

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

/** A quest admin, the only one. */
const ADMIN = vi.hoisted(() => "0x868fE5943fc9F1f515b72601951eFA20B693Daf0");
vi.mock("@/lib/constants", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  QUEST_ADMINS: [ADMIN.toLowerCase()],
}));

type Variables = { where: Record<string, unknown>; limit: number };
/** The indexer's subscriptions: the document and the variables each one was opened with. */
const opened = vi.hoisted(
  () => [] as Array<{ query: string; variables: Variables }>,
);
/** What the indexer answers, by the document's name. */
const indexer = vi.hoisted(() => ({
  // typing the empty arrays: each test fills them with indexer-shaped rows
  signals: [] as unknown[],
  triples: [] as unknown[],
  /** the claims behind every item, for the feeds that ask by them */
  claims: [] as unknown[],
  /** the same rows over HTTP, unless a test holds them back */
  overHttp: null as null | { signals: unknown[]; triples: unknown[] },
  /** set to answer the socket later, by `push` */
  isSocketHeld: false,
  push: [] as Array<() => void>,
}));
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  gqlRequest: async (query: string) => {
    if (query.includes("ItemClaims")) {
      if (indexer.claims.length === 1 && indexer.claims[0] === "down")
        throw new Error("502 Bad Gateway");
      return { triples: indexer.claims };
    }
    if (!indexer.overHttp) return new Promise(() => {}); // never answers
    return query.includes("ActivitySignals")
      ? { signals: indexer.overHttp.signals }
      : { triples: indexer.overHttp.triples };
  },
  gqlSubscribe: (
    query: string,
    variables: Variables,
    sink: { next: (d: unknown) => void },
  ) => {
    opened.push({ query, variables });
    const answer = () =>
      sink.next(
        query.includes("ActivitySignals")
          ? { signals: indexer.signals }
          : { triples: indexer.triples },
      );
    if (indexer.isSocketHeld) indexer.push.push(answer);
    else answer();
    return () => {};
  },
}));

const WALLET = "0x0478c3b20204ab3ab93241dff3a04fa178ae0f74";
const CHECKSUMMED = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
if (deployment.kind !== "deployed")
  throw new Error("the testnet manifest ships with the app");
/** The enforcer's deployment block in `deployments/13579.json`. */
const DEPLOY_BLOCK = deployment.deployBlock;
const REDEEMED: Hex =
  "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";

beforeEach(() => {
  resetNet(undefined);
  opened.length = 0;
  Object.assign(indexer, {
    signals: [],
    triples: [],
    claims: [],
    overHttp: null,
    isSocketHeld: false,
    push: [],
  });
});

const subsOf = (name: string) => () =>
  opened.filter((s) => s.query.includes(name)).map((s) => s.variables);
/** The variables of the subscriptions to the stakes, and to the claims made. */
const signalSubs = subsOf("ActivitySignals");
const tripleSubs = subsOf("ActivityTriples");

describe('useActivityFeed: the account filter of the profile’s history (spec/plan/profile.md "Decided" 7)', () => {
  it("keeps the wallet’s votes, the deposits cast for it included (ADR 0020), and its submissions, by its checksummed address", async () => {
    renderHook(() => useActivityFeed({ account: WALLET }), {
      wrapper: wrapper(),
    });
    // the quests, and the rest of what members decide
    await waitFor(() => expect(opened).toHaveLength(4));
    for (const signals of signalSubs())
      expect(signals.where).toMatchObject({
        _or: [
          { account_id: { _eq: CHECKSUMMED } },
          { deposit: { receiver_id: { _eq: CHECKSUMMED } } },
        ],
      });
    for (const triples of tripleSubs())
      expect(triples.where).toMatchObject({
        creator_id: { _eq: CHECKSUMMED },
      });
  });

  it("reads everyone without an account, as before, and no log", async () => {
    renderHook(() => useActivityFeed({}), { wrapper: wrapper() });
    await waitFor(() => expect(opened).toHaveLength(4));
    for (const signals of signalSubs())
      expect(signals.where).not.toHaveProperty("_or");
    for (const triples of tripleSubs())
      expect(triples.where).not.toHaveProperty("creator_id");
    expect(net.logQueries).toEqual([]);
  });
});

describe("useActivityFeed: a delegate’s History lists the votes it cast for others (ADR 0023)", () => {
  it("clears the previous wallet’s rows while the next wallet’s transactions load", async () => {
    indexer.signals = [signal("d-1")];
    const { result, rerender } = renderHook(
      ({ account }) => useActivityFeed({ account }),
      {
        wrapper: wrapper(),
        initialProps: { account: WALLET },
      },
    );
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    net.logsError = new Error("429 Too Many Requests"); // the next wallet's read stays pending through its retry
    rerender({ account: OWNER });
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.events).toEqual([]);
  });

  it("reads the transactions the wallet redeemed from the deployment block, then subscribes once with their deposits", async () => {
    // one transaction redeeming two chains: two logs, one hash
    net.redeemedLogs = [
      { transactionHash: REDEEMED },
      { transactionHash: REDEEMED },
    ];
    const { result } = renderHook(() => useActivityFeed({ account: WALLET }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(opened).toHaveLength(4));
    // the History's "Cast for others" chip reads them too (ADR 0024)
    expect(result.current.redeemedTxs).toEqual([REDEEMED]);
    expect(net.logQueries).toHaveLength(1);
    const expectedManagers = (await deriveManagers(CHAIN, [CHECKSUMMED])).map(
      (m) => m.manager,
    );
    expect(net.logQueries[0]).toMatchObject({
      args: { redeemer: expectedManagers },
      fromBlock: DEPLOY_BLOCK,
    });
    expect(signalSubs()).toHaveLength(2);
    expect(signalSubs()[0].where).toMatchObject({
      _or: [
        { account_id: { _eq: CHECKSUMMED } },
        { deposit: { receiver_id: { _eq: CHECKSUMMED } } },
        { deposit: { transaction_hash: { _in: [REDEEMED] } } },
      ],
    });
  });

  it("still shows the wallet’s own activity when the log read fails", async () => {
    net.logsError = new Error("429 Too Many Requests");
    const { result } = renderHook(() => useActivityFeed({ account: WALLET }), {
      wrapper: wrapper(),
    });
    // the failed read is retried once (DELEGATION_QUERY) before the History gives up on it
    await waitFor(() => expect(opened).toHaveLength(4), { timeout: 4000 });
    expect(net.logQueries.length).toBeGreaterThan(0);
    expect(signalSubs()[0].where).toMatchObject({
      _or: [
        { account_id: { _eq: CHECKSUMMED } },
        { deposit: { receiver_id: { _eq: CHECKSUMMED } } },
      ],
    });
    expect((signalSubs()[0].where._or as unknown[]).length).toBe(2); // the filter is an array of branches
    await waitFor(() => expect(result.current.loading).toBe(false));
  });
});

const VOTING_ACCOUNT = "0x2c2fD7d0292f0f51138621dF21C2B0ED02743197";
const OWNER = "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88";
const TX = "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";

/** Indexer rows shaped like tx 0x0bc4…c5189 on 13579: a deposit the owner's voting account paid for the owner. */
const signal = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  created_at: "2026-12-06T10:00:00Z",
  transaction_hash: TX,
  delta: "1000",
  deposit_id: id,
  redemption_id: null,
  account: { id: VOTING_ACCOUNT, label: "0x2c2f...3197", image: null },
  deposit: {
    sender_id: VOTING_ACCOUNT,
    receiver_id: OWNER,
    receiver: { id: OWNER, label: "alice", image: "a.png" },
  },
  term: {
    type: "Triple",
    triple: {
      term_id: "t",
      subject: { term_id: "s", label: "Entry", data: null },
      predicate: { label: "best of" },
      object: { term_id: "q", label: "Quest" },
    },
  },
  ...over,
});

describe("useActivityFeed: a delegated vote reads as the owner’s (ADR 0020)", () => {
  it("shows the owner wallet as the account and flags the vote delegated; an own vote is not flagged", async () => {
    indexer.signals = [
      signal("d-1"),
      signal("o-1", {
        transaction_hash: "0x" + "11".repeat(32),
        account: { id: OWNER, label: "alice", image: "a.png" },
        deposit: {
          sender_id: OWNER,
          receiver_id: OWNER,
          receiver: { id: OWNER, label: "alice", image: "a.png" },
        },
      }),
    ];
    const { result } = renderHook(() => useActivityFeed({}), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.events).toHaveLength(2));
    const [delegated, own] = [...result.current.events].sort((a) =>
      a.id === "d-1" ? -1 : 1,
    );
    expect(delegated).toMatchObject({
      kind: "voted",
      account: { id: OWNER, label: "alice" },
      delegated: true,
      txHash: TX,
    });
    expect(own).toMatchObject({ account: { id: OWNER }, delegated: false });
  });
});

/** A claim that something is a value of the DAO, as the indexer returns it. */
const value = (name: string) => ({
  term_id: `claim-${name}`,
  subject: { term_id: `atom-${name}`, label: name, data: null },
  predicate: { label: "is value of" },
  object: { term_id: "dao", label: "intuition.box" },
});
/** A stake on one, by its owner. */
const stakeOn = (name: string, over: Record<string, unknown> = {}) =>
  signal(`stake-${name}`, {
    transaction_hash: `0x${name}`,
    account: { id: OWNER, label: "alice", image: null },
    deposit: null,
    term: { type: "Triple", triple: value(name) },
    ...over,
  });
const created = (name: string) => ({
  ...value(name),
  created_at: "2026-12-06T09:00:00Z",
  transaction_hash: `0xcreate-${name}`,
  creator: { id: OWNER, label: "alice", image: null },
});
/** The claims whose stakes a subscription asks for. */
const claimsOf = ({ where }: Variables) =>
  (where.term as { triple: { term_id: { _in: string[] } } }).triple.term_id._in; // as `daoActivity` writes it

interface Kinds {
  kinds?: readonly ItemKind[];
}
const VALUES: Kinds = { kinds: ["value"] };
const QUESTS: Kinds = { kinds: ["quest", "entry"] };

describe("useActivityFeed: everything members decide (ADR 0170)", () => {
  it("asks for the stakes by the claims there are, then by the ones made since", async () => {
    indexer.claims = [
      {
        ...value("one"),
        counter_term_id: "claim-one-against",
        created_at: "2026-12-23T09:00:00Z",
        creator_id: ADMIN,
      },
    ];
    indexer.triples = [created("one")];
    const { result } = renderHook(() => useActivityFeed(VALUES), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    expect(signalSubs().map(claimsOf)).toEqual([["claim-one"]]);

    // the socket brings a value proposed since: its stakes are asked for too
    indexer.isSocketHeld = true;
    indexer.triples = [created("two"), created("one")];
    const again = renderHook(() => useActivityFeed(VALUES), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(indexer.push).toHaveLength(2));
    act(() => indexer.push.splice(0).forEach((push) => push()));
    await waitFor(() =>
      expect([...claimsOf(signalSubs().at(-1)!)].sort()).toEqual([
        "claim-one",
        "claim-two",
      ]),
    );
    expect(again.result.current.events).toHaveLength(2);
  });

  it("shows what a request answers before the socket does, which then takes over", async () => {
    indexer.isSocketHeld = true;
    indexer.overHttp = { signals: [stakeOn("one")], triples: [] };
    const { result } = renderHook(() => useActivityFeed({ claimId: "c" }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    expect(result.current.status).toBe("connecting");
    expect(result.current.freshIds.size).toBe(0);

    indexer.signals = [stakeOn("two"), stakeOn("one")];
    act(() => indexer.push.splice(0).forEach((push) => push()));
    expect(result.current.events.map((e) => e.id)).toEqual([
      "stake-two",
      "stake-one",
    ]);
    expect(result.current.status).toBe("live");
    // what came in after the first answer stands out
    expect([...result.current.freshIds]).toEqual(["stake-two"]);
  });

  it("shows the kinds just picked from what is there, then in full, and none of it as new", async () => {
    indexer.signals = [stakeOn("one"), signal("d-1")];
    const { result, rerender } = renderHook(
      ({ kinds }: Kinds) => useActivityFeed({ kinds }),
      // the first render asks for every kind
      { wrapper: wrapper(), initialProps: {} },
    );
    await waitFor(() => expect(result.current.events).toHaveLength(2));

    indexer.isSocketHeld = true;
    rerender(VALUES);
    expect(result.current.events.map((e) => e.id)).toEqual(["stake-one"]);
    expect(result.current.status).toBe("connecting");
    expect(result.current.loading).toBe(false);

    indexer.signals = [stakeOn("one"), stakeOn("two")];
    await waitFor(() => expect(indexer.push).toHaveLength(2));
    act(() => indexer.push.splice(0).forEach((push) => push()));
    await waitFor(() => expect(result.current.events).toHaveLength(2));
    expect(result.current.status).toBe("live");
    expect(result.current.freshIds.size).toBe(0);
  });

  it("waits, rather than say there is nothing, when none of the kinds just picked is there", async () => {
    indexer.signals = [signal("d-1")];
    const { result, rerender } = renderHook(
      ({ kinds }: Kinds) => useActivityFeed({ kinds }),
      { wrapper: wrapper(), initialProps: QUESTS },
    );
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    indexer.isSocketHeld = true;
    rerender(VALUES);
    expect(result.current.events).toEqual([]);
    expect(result.current.loading).toBe(true);
  });

  it("adds what was done about someone's membership to what they did, each once", async () => {
    indexer.signals = [stakeOn("one")];
    const { result } = renderHook(
      () => useActivityFeed({ account: OWNER, claimId: "claim-member" }),
      { wrapper: wrapper() },
    );
    // the quests, the rest, and their membership's claim, which answer with the same stake
    await waitFor(() => expect(signalSubs()).toHaveLength(3));
    expect(signalSubs().at(-1)?.where).toMatchObject({
      term: { triple: { term_id: { _eq: "claim-member" } } },
    });
    await waitFor(() => expect(result.current.events).toHaveLength(1));
  });

  it("says it is unavailable when the claims can't be read", async () => {
    indexer.claims = ["down"];
    const { result } = renderHook(() => useActivityFeed({}), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.loading).toBe(false);
    expect(opened).toEqual([]);
  });

  it("leaves out a claim members decide nothing on", async () => {
    const other = {
      ...value("one"),
      object: { term_id: "x", label: "Another DAO" },
    };
    indexer.signals = [
      stakeOn("one", { term: { type: "Triple", triple: other } }),
    ];
    const { result } = renderHook(() => useActivityFeed({}), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.events).toEqual([]);
  });
});

/** A stake on one of the dates of a quest, as an admin's: `(quest, starts_on, 1796515200)`. */
const dateStake = (
  predicate: "starts_on" | "ends_on",
  time: string,
  over: Record<string, unknown> = {},
) =>
  signal(`${predicate}-${time}`, {
    transaction_hash: "0xschedule",
    account: { id: ADMIN, label: "admin", image: null },
    deposit: null,
    term: { type: "Triple", triple: dateClaim(predicate, time) },
    ...over,
  });
const dateClaim = (predicate: string, time: string) => ({
  term_id: `claim-${predicate}-${time}`,
  subject: { term_id: "0xquest", label: "Ship a video", data: null },
  predicate: { label: predicate },
  object: { term_id: `atom-${time}`, label: "json object", data: time },
});
/** December 6 to 13, 2026, as the enforcer reads them. */
const START = "1796515200";
const END = "1797206399";

describe("useActivityFeed: who scheduled a quest (ADR 0172)", () => {
  const read = async () => {
    const { result } = renderHook(() => useActivityFeed({}), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    return result.current.events;
  };

  it("reads an admin's stakes on its two dates as one event, about the quest", async () => {
    indexer.signals = [
      dateStake("ends_on", END),
      dateStake("starts_on", START),
    ];
    const [event, ...others] = await read();
    expect(others).toEqual([]);
    expect(event).toMatchObject({
      kind: "scheduled",
      item: { kind: "quest", id: "0xquest", label: "Ship a video" },
      account: { id: ADMIN },
      dates: {
        start: new Date("2026-12-06T00:00:00Z"),
        end: new Date("2026-12-13T23:59:59Z"),
      },
      // the minimum a stake takes says nothing of the quest
      amount: 0n,
      quest: null,
    });
    expect(isStake(event)).toBe(false);
  });

  it("reads the dates an admin takes back as another event", async () => {
    const out = { deposit_id: null, redemption_id: "r" };
    indexer.signals = [
      dateStake("starts_on", START, { ...out, transaction_hash: "0xback" }),
      dateStake("ends_on", END, { ...out, transaction_hash: "0xback" }),
      dateStake("starts_on", START),
      dateStake("ends_on", END),
    ].map((row, i) => ({ ...row, id: `s-${i}` }));
    expect((await read()).map((e) => e.kind)).toEqual([
      "unscheduled",
      "scheduled",
    ]);
  });

  it("leaves out a date anyone else holds, one held AGAINST, one no one can read, and the claim of one", async () => {
    indexer.signals = [
      dateStake("starts_on", START, {
        account: { id: OWNER, label: "alice", image: null },
      }),
      dateStake("ends_on", END, {
        term: { type: "CounterTriple", triple: dateClaim("ends_on", END) },
      }),
      dateStake("starts_on", "2026-11-30"),
    ];
    indexer.triples = [
      {
        ...dateClaim("starts_on", START),
        created_at: "2026-12-05T09:00:00Z",
        transaction_hash: "0xclaim",
        creator: { id: ADMIN, label: "admin", image: null },
      },
    ];
    expect(await read()).toEqual([]);
  });

  it("leaves the dates out of a quest's participation, which asks for its entries alone", async () => {
    renderHook(() => useActivityFeed({ questId: "0xquest" }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(opened).toHaveLength(2));
    expect(JSON.stringify(signalSubs())).not.toContain("starts_on");
    opened.length = 0;
    renderHook(
      () => useActivityFeed({ questId: "0xquest", isWholeQuest: true }),
      {
        wrapper: wrapper(),
      },
    );
    await waitFor(() => expect(opened).toHaveLength(2));
    expect(JSON.stringify(signalSubs())).toContain("starts_on");
  });

  it("treats a voting-account deposit redeemed by the owner’s own DA as an own vote, and credits a delegate’s DA to its wallet (ADR 0047)", async () => {
    const ownerDa = (await deriveDelegationAccount(CHAIN, OWNER, 1)).address;
    const delegateDa = (
      await deriveDelegationAccount(CHAIN, DELEGATE.address, 2)
    ).address;
    const ownDaTx: Hex = `0x${"22".repeat(32)}`;
    net.txLogs[ownDaTx] = [redeemedDelegationLog(VOTING_ACCOUNT, ownerDa)];
    net.txLogs[TX] = [redeemedDelegationLog(VOTING_ACCOUNT, delegateDa)];
    indexer.signals = [
      signal("own-da", { transaction_hash: ownDaTx }),
      signal("del-da", { transaction_hash: TX }),
    ];
    const { result } = renderHook(
      () => useActivityFeed({ candidates: [DELEGATE.address] }),
      { wrapper: wrapper() },
    );
    await waitFor(() =>
      expect(result.current.castBy).toEqual({ [TX]: DELEGATE.address }),
    );
    const byId = Object.fromEntries(
      result.current.events.map((e) => [e.id, e]),
    );
    expect(byId["own-da"]).toMatchObject({
      account: { id: OWNER },
      delegated: false,
    });
    expect(byId["del-da"]).toMatchObject({
      account: { id: OWNER },
      delegated: true,
    });
  });
});

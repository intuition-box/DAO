import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { beforeEach, describe, expect, it } from "vitest";

import type { GraphqlRequest } from "../quests/schedule";
import { redeemedLog } from "../test/redeemed-log";
import type { ItemKind, KnownClaim } from "./activity";
import { readInbox } from "./inbox-reads";

// a wallet and its delegation account, a delegate and theirs, as deployed on 13579 (ADR 0036)
const ME: Address = "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74";
const MY_ACCOUNT: Address = "0x9FC89E5804E90d7441150485919A6001657fA9d4";
const DELEGATE: Address = "0x0b1754E829c428aA90b29a6aAf1f5E1E444Cd827";
const DELEGATE_ACCOUNT: Address = "0x46235a2Fe2c8c3E4414aDBDe0d5Cf161c624f76f";
const address = (byte: string) => getAddress(`0x${byte.repeat(20)}`);
const MY_VOTING_ACCOUNT = address("1a");
const ADMIN = address("ad");
const MAX = address("2b");
const STRANGER = address("5e");
const NOW = new Date("2026-12-25T12:00:00Z");
const at = (day: number) => `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`;

const claim = (
  kind: ItemKind,
  id: string,
  over: Partial<KnownClaim> = {},
): KnownClaim => ({
  kind,
  id,
  counterId: `${id}-against`,
  creator: MAX,
  at: new Date(at(1)),
  subject: { id: `${id}-atom`, label: id, data: null },
  objectId: kind === "entry" ? "quest" : "dao",
  ...over,
});
const CLAIMS = [
  claim("value", "mine", { creator: ME }),
  claim("value", "theirs"),
  claim("entry", "entry"),
  claim("member", "membership", {
    subject: { id: "me-atom", label: "", data: ME },
  }),
  // the delegate, a member, so their name can be told
  claim("member", "delegate", {
    subject: { id: "delegate-atom", label: "", data: DELEGATE },
  }),
];

type Row = Record<string, unknown> & { term_id: string };
/** What the indexer holds, by the query that asks for it. */
let rows: Record<string, Row[]>;
/** Every question it was asked. */
let asked: Array<{ name: string; variables: Record<string, unknown> }>;
/** The delegation's logs of each transaction; none, and its receipt can't be read. */
let logs: Record<string, ReturnType<typeof redeemedLog>[]>;

beforeEach(() => {
  rows = {};
  asked = [];
  logs = {};
});

const gql: GraphqlRequest = async (query, variables) => {
  const name = /query (\w+)/.exec(query)?.[1] ?? "";
  asked.push({ name, variables });
  const { terms, offset, limit } = variables as {
    terms: string[];
    offset: number;
    limit: number;
  };
  return {
    rows: (rows[name] ?? [])
      .filter((row) => terms.includes(row.term_id))
      .slice(offset, offset + limit),
  };
};
const client = {
  getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
    if (!logs[hash]) throw new Error("the node is busy");
    return { transactionHash: hash, logs: logs[hash] };
  },
} as unknown as Pick<PublicClient, "getTransactionReceipt">; // only getTransactionReceipt is reached

const read = (
  over: Partial<Parameters<typeof readInbox>[1]> = {},
  wallet = ME,
) =>
  readInbox(wallet, {
    gql,
    chain: { id: 13579, client },
    curveId: "1",
    admins: [ADMIN],
    claims: CLAIMS,
    now: NOW,
    ...over,
  });
const questionsOf = (name: string) =>
  asked.filter((question) => question.name === name);

describe("readInbox: the stakes", () => {
  it("knows the claims the visitor holds a stake on, and the side", async () => {
    rows.InboxHeld = [
      { term_id: "entry-against", created_at: at(9) },
      { term_id: "theirs", created_at: at(8) },
    ];
    expect((await read()).held).toEqual([
      { claimId: "entry", side: "against", since: new Date(at(9)) },
      { claimId: "theirs", side: "for", since: new Date(at(8)) },
    ]);
  });

  it("knows what others staked on what the visitor proposed, and on their membership alone", async () => {
    const stake = (id: string, term_id: string, over = {}) => ({
      id,
      term_id,
      created_at: at(10),
      account_id: MAX,
      redemption_id: null,
      deposit: { receiver_id: MAX },
      ...over,
    });
    rows.InboxStakes = [
      stake("1", "mine"),
      stake("2", "mine-against", { redemption_id: "r", deposit: null }),
      // cast by a delegate: it is its owner's
      stake("3", "membership", {
        account_id: address("3c"),
        deposit: { receiver_id: STRANGER },
      }),
      // the visitor's own, paid by their voting account
      stake("4", "mine", {
        account_id: MY_VOTING_ACCOUNT,
        deposit: { receiver_id: ME },
      }),
      stake("5", "theirs"),
    ];
    const by = (claimId: string, who: string, over = {}) => ({
      claimId,
      by: who,
      side: "for",
      at: new Date(at(10)),
      isWithdrawal: false,
      ...over,
    });
    expect((await read()).stakes).toEqual([
      by("mine", MAX),
      by("mine", MAX, { side: "against", isWithdrawal: true }),
      by("membership", STRANGER),
    ]);
  });

  it("knows which memberships an admin backs, not the ones they stand against", async () => {
    rows.InboxApprovals = [
      { term_id: "membership", created_at: at(5), account_id: ADMIN },
      { term_id: "delegate-against", created_at: at(6), account_id: ADMIN },
    ];
    expect((await read()).approvals).toEqual([
      { claimId: "membership", by: ADMIN, at: new Date(at(5)) },
    ]);
  });

  it("asks by the claims' IDs, for a month, and for nothing there is no claim for", async () => {
    await read();
    const since = "2026-11-25T12:00:00.000Z";
    expect(questionsOf("InboxStakes")[0].variables).toMatchObject({
      me: ME,
      since,
      curveId: "1",
      terms: ["mine", "mine-against", "membership", "membership-against"],
    });
    expect(questionsOf("InboxCasts")[0].variables).toMatchObject({
      since,
      terms: ["entry", "entry-against"],
    });
    asked = [];
    expect(await read({ claims: [] })).toEqual({
      held: [],
      stakes: [],
      approvals: [],
      casts: [],
    });
    expect(asked).toEqual([]);
  });

  it("reads past the rows the indexer returns at once, and takes an address in any case", async () => {
    const many = Array.from({ length: 101 }, (_, i) => claim("value", `v${i}`));
    rows.InboxHeld = many.map(({ id }) => ({ term_id: id, created_at: at(8) }));
    const wallet = ME.toLowerCase() as Address;
    const { held } = await read({ claims: many }, wallet);
    expect(held).toHaveLength(101);
    expect(questionsOf("InboxHeld")[0].variables.me).toBe(ME);
  });

  it("orders approvals by account_id when created_at and term_id tie across pages", async () => {
    const approvals = Array.from({ length: 101 }, (_, i) => ({
      term_id: "membership",
      created_at: at(5),
      account_id: getAddress(`0x${(i + 1).toString(16).padStart(40, "0")}`),
    }));
    rows.InboxApprovals = approvals;
    let approvalQuery = "";
    const orderedGql: GraphqlRequest = async (query, variables) => {
      if (/query InboxApprovals\b/.test(query)) approvalQuery = query;
      return gql(query, variables);
    };
    const result = await read({ gql: orderedGql });
    expect(approvalQuery).toMatch(
      /order_by:\s*\[\s*\{\s*created_at:\s*asc\s*\}\s*,\s*\{\s*term_id:\s*asc\s*\}\s*,\s*\{\s*account_id:\s*asc\s*\}\s*\]/,
    );
    expect(result.approvals).toHaveLength(101);
  });
});

describe("readInbox: the votes a delegate cast", () => {
  const TX: Hex = `0x${"c1".repeat(32)}`;
  const paid = (over = {}) => ({
    id: "deposit",
    term_id: "entry",
    created_at: at(11),
    transaction_hash: TX,
    sender_id: MY_VOTING_ACCOUNT,
    receiver_id: ME,
    ...over,
  });
  const cast = (delegate: Address | null) => [
    { questId: "quest", delegate, at: new Date(at(11)) },
  ];

  it("names the delegate whose account redeemed the visitor's delegation", async () => {
    rows.InboxCasts = [paid()];
    logs[TX] = [redeemedLog(MY_VOTING_ACCOUNT, DELEGATE_ACCOUNT)];
    expect((await read()).casts).toEqual(cast(DELEGATE));
  });

  it("says a delegate did when nobody here is known to own the account", async () => {
    rows.InboxCasts = [paid()];
    logs[TX] = [redeemedLog(MY_VOTING_ACCOUNT, STRANGER)];
    expect((await read()).casts).toEqual(cast(null));
  });

  it("never takes for a delegate's the visitor's own vote, a gift, or one it can't read", async () => {
    // signed by the visitor's browser key, through their own delegation account
    rows.InboxCasts = [paid()];
    logs[TX] = [redeemedLog(MY_VOTING_ACCOUNT, MY_ACCOUNT)];
    expect((await read()).casts).toEqual([]);
    // paid by an account that delegated nothing
    logs[TX] = [];
    expect((await read()).casts).toEqual([]);
    delete logs[TX];
    expect((await read()).casts).toEqual([]);
  });

  it("asks for none on a network where delegates don't vote", async () => {
    rows.InboxCasts = [paid()];
    expect((await read({ chain: null })).casts).toEqual([]);
    expect(questionsOf("InboxCasts")).toEqual([]);
  });
});

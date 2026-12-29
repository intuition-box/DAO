import { MemoryRouter } from "react-router";

import { deriveDelegationAccount } from "@intuition-box/core/delegation/delegation-account";
import {
  CHAIN,
  net,
  redeemedDelegationLog,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PageRef } from "@/dao/page-ref";
import type { EndedQuest } from "@/quests/use-quests";
import { wrapper } from "@/test/delegation-harness";

import { ActivityPage } from "./activity-page";
import { HistoryTab } from "./history-tab";
import { LatestActivity, type LatestActivityProps } from "./latest-activity";

/** The activity's lines wherever they are read: the page, the History, and an item's own page. */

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
vi.mock("@/lib/use-auth", () => ({ useAuth: () => ({ user: null }) }));
// each page is tested where it lives
vi.mock("@/dao/page-of", () => ({
  PageOf: ({ kind, id }: PageRef) => (
    <p>
      The page of the {kind} {id}
    </p>
  ),
}));

/** An approver of members, among the quest admins. */
const ADMIN = vi.hoisted(() => "0x868fE5943fc9F1f515b72601951eFA20B693Daf0");
vi.mock("@/lib/constants", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  questAdmins: () => [ADMIN.toLowerCase()],
}));

/** What is known of a quest's vote at its close. */
const close = vi.hoisted(() => ({
  now: { closed: null, isLoading: false } as object,
}));
vi.mock("@/quests/use-quest-outcome", () => ({
  useQuestAtClose: () => close.now,
}));

/** The quests that ended. */
const ended = vi.hoisted(() => ({
  // typing the empty array: a test puts a quest in it
  now: [] as EndedQuest[],
}));
vi.mock("@/quests/use-quests", async (original) => ({
  ...(await original<object>()),
  useEndedQuests: () => ended.now,
}));

/** What the indexer sends to each subscription. */
const rows = vi.hoisted(() => ({
  // typing the empty arrays: each test fills them with indexer-shaped rows
  signals: [] as unknown[],
  triples: [] as unknown[],
  /** Sends every subscription what there is now, as the indexer does on a change. */
  send: [] as Array<() => void>,
}));
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [DELEGATE], isLoading: false }),
}));
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  // every other read finds nothing: the claims, the members, the names
  gqlRequest: async () => ({ signals: [], triples: [], accounts: [] }),
  toLiveSubscriptions: () => [],
  gqlSubscribe: (
    query: string,
    _variables: unknown,
    sink: { next: (d: unknown) => void },
  ) => {
    const send = () =>
      sink.next(
        query.includes("ActivitySignals")
          ? { signals: rows.signals }
          : { triples: rows.triples },
      );
    rows.send.push(send);
    send();
    return () => {};
  },
}));

/** Tx 0x0bc4…5189 on 13579: delegate 0xE596…1AA1 cast five votes for each of two owners on one quest. */
const DELEGATE = "0xE596096F4176b682E300d73963e7B04B383C1AA1";
const TX = "0x0bc44698cfc2a62f8192e70b2ead6960f86946e130daaa64f217d598c3de5189";
const OWNER_A = {
  id: "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88",
  label: "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88",
  image: null,
};
const OWNER_B = {
  id: "0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551",
  label: "wieedze.eth",
  image: null,
};
const VOTING_A = "0x2c2fD7d0292f0f51138621dF21C2B0ED02743197";
const VOTING_B = "0x1111111111111111111111111111111111111111";

const delegatedRow = (i: number) => {
  const [owner, voting] =
    i % 2 === 0 ? [OWNER_A, VOTING_A] : [OWNER_B, VOTING_B];
  return {
    id: `d-${i}`,
    created_at: "2026-12-06T10:00:00Z",
    transaction_hash: TX,
    delta: "1000000000000000000",
    deposit_id: `d-${i}`,
    redemption_id: null,
    account: { id: voting, label: voting, image: null },
    deposit: { sender_id: voting, receiver_id: owner.id, receiver: owner },
    term: {
      type: i < 8 ? "Triple" : "CounterTriple",
      triple: {
        term_id: `t-${i}`,
        subject: { term_id: `s-${i}`, label: `Entry ${i}`, data: null },
        predicate: { label: "best of" },
        object: { term_id: "0xquest", label: "Give actionable feedback" },
      },
    },
  };
};

/** An own vote of OWNER_B, not delegated. */
const ownRow = {
  ...delegatedRow(1),
  id: "own-1",
  created_at: "2026-12-06T11:00:00Z",
  transaction_hash: `0x${"11".repeat(32)}`,
  account: OWNER_B,
  deposit: {
    sender_id: OWNER_B.id,
    receiver_id: OWNER_B.id,
    receiver: OWNER_B,
  },
};

beforeEach(async () => {
  resetNet(undefined);
  const delegateDa = (await deriveDelegationAccount(CHAIN, DELEGATE, 1))
    .address;
  net.txLogs[TX] = [
    redeemedDelegationLog(VOTING_A, delegateDa),
    redeemedDelegationLog(VOTING_B, delegateDa),
  ];
  rows.signals = [
    ownRow,
    ...Array.from({ length: 10 }, (_, i) => delegatedRow(i)),
  ];
  rows.triples = [];
  rows.send = [];
  ended.now = [];
});

const open = (page: React.ReactElement, at = "/") => {
  const Wrapper = wrapper();
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Wrapper>{page}</Wrapper>
    </MemoryRouter>,
  );
};
const renderPage = (query = "") => open(<ActivityPage />, `/activity${query}`);
const renderHistory = (account: string) =>
  open(<HistoryTab account={account} />, "/profile?tab=history");
/** On the page of an item, or of someone. */
const renderOn = (item: LatestActivityProps) =>
  open(<LatestActivity {...item} />);

const chip = (name: string) => screen.getByRole("button", { name });
/** The line a count is on, "2 voices". */
const lineOf = async (count: string | RegExp) => {
  const line = (await screen.findByRole("button", { name: count })).closest(
    "li",
  );
  if (!line) throw new Error("a line is a list item");
  return line;
};
/** Every line, whatever it is under, without the detail of the ones that open. */
const listed = () =>
  [...document.querySelectorAll("[data-view-item]")].map((li) =>
    (li.querySelector("p")?.textContent ?? "").trim(),
  );
/** The bars, as "Today 2". */
const bars = (level: number) =>
  screen
    .queryAllByRole("heading", { level })
    .filter((heading) => heading.querySelector("button"))
    .map((heading) =>
      [...heading.querySelectorAll("button > span")]
        .map((part) => part.textContent)
        .filter(Boolean)
        .join(" "),
    );

describe("History: one block per delegated cast (ADR 0024)", () => {
  it("shows the ten votes of one transaction as one block naming the delegate, the voices and the owners", async () => {
    renderHistory(OWNER_B.id);
    const line = await lineOf("2 voices");
    await waitFor(() =>
      expect(within(line).getByText("0xE596…1AA1")).toBeTruthy(),
    );
    // one block and the own vote: no line per delegated signal
    expect(listed()).toEqual([
      "You voted FOR Entry 1 in Give actionable feedback",
      "0xE596…1AA1 cast 2 voices in Give actionable feedback for 0xCd62…ae88 and you",
    ]);
    expect(line.textContent).toContain("10 tTRUST");
  });

  it("opens the detail per owner and entry from a keyboard-reachable disclosure", async () => {
    renderHistory(OWNER_B.id);
    const line = await lineOf("2 voices");
    const toggle = within(line).getByRole("button", { name: "2 voices" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(line).queryByRole("list")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const lines = within(within(line).getByRole("list")).getAllByRole(
      "listitem",
    );
    expect(lines).toHaveLength(10);
    expect(lines[0].textContent).toMatch(
      /0xCd62…ae88\s*FOR\s*Entry 0\s*1 tTRUST/,
    );
    expect(lines[9].textContent).toMatch(
      /wieedze\.eth\s*AGAINST\s*Entry 9\s*1 tTRUST/,
    );
  });
});

describe("History: the role chips (ADR 0024)", () => {
  it("defaults to All and filters the one list by role", async () => {
    renderHistory(OWNER_B.id);
    await lineOf("2 voices");
    expect(chip("All").getAttribute("aria-pressed")).toBe("true");
    // the tab has a title of its own, so its bars are a level lower
    expect(bars(3)).toHaveLength(1);
    expect(bars(2)).toEqual([]);

    fireEvent.click(chip("My own"));
    expect(chip("My own").getAttribute("aria-pressed")).toBe("true");
    expect(chip("All").getAttribute("aria-pressed")).toBe("false");
    expect(listed()).toHaveLength(1);
    expect(listed()[0]).toMatch(/^You voted FOR Entry 1/);

    fireEvent.click(chip("Cast for me"));
    expect(listed()).toHaveLength(1);
    expect(listed()[0]).toContain("cast 2 voices");

    fireEvent.click(chip("Cast for others"));
    expect(screen.getByText("No votes cast for others yet")).toBeTruthy();
  });

  it("lists under Cast for others the casts the profile sent as a delegate", async () => {
    net.redeemedLogs = [{ transactionHash: TX }];
    renderHistory(DELEGATE);
    await lineOf("2 voices");
    fireEvent.click(chip("Cast for others"));
    expect(listed()[0]).toMatch(/^You cast 2 voices/);
    fireEvent.click(chip("Cast for me"));
    expect(screen.getByText("No votes cast for you yet")).toBeTruthy();
  });
});

describe("History: the empty states of All and My own (ADR 0024)", () => {
  it("says what All and My own would hold when the wallet has no activity", async () => {
    rows.signals = [];
    renderHistory(OWNER_B.id);
    expect(await screen.findByText("No activity yet")).toBeTruthy();
    expect(
      screen.getByText(/^What you propose, back and vote on/),
    ).toBeTruthy();
    fireEvent.click(chip("My own"));
    expect(screen.getByText("Nothing of your own yet")).toBeTruthy();
  });
});

describe("the activity on someone else's page (ADR 0143)", () => {
  it("speaks of them, with none of the visitor's own filters", async () => {
    rows.signals = [];
    renderOn({ account: OWNER_B.id });
    expect(await screen.findByText(/^Nothing yet\. What they/)).toBeTruthy();
    expect(
      screen.queryByRole("group", { name: "Filter the History" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "My own" })).toBeNull();
  });
});

describe("one block per delegated cast, without the History's chips (ADR 0025)", () => {
  it("shows the global feed the cast as one block in its quest, beside the own vote", async () => {
    renderPage();
    const line = await lineOf("2 voices");
    await waitFor(() =>
      expect(within(line).getByText("0xE596…1AA1")).toBeTruthy(),
    );
    expect(listed()).toEqual([
      "wieedze.eth voted FOR Entry 1 in Give actionable feedback",
      "0xE596…1AA1 cast 2 voices in Give actionable feedback for 0xCd62…ae88 and wieedze.eth",
    ]);
    expect(line.textContent).toContain("10 tTRUST");
    expect(
      screen.queryByRole("group", { name: "Filter the History" }),
    ).toBeNull();
  });

  it("drops the quest from the block in a quest's feed, as its other lines do", async () => {
    renderOn({ questId: "0xquest" });
    const line = await lineOf("2 voices");
    await waitFor(() =>
      expect(within(line).getByText("0xE596…1AA1")).toBeTruthy(),
    );
    expect(listed()).toEqual([
      "wieedze.eth voted FOR Entry 1",
      "0xE596…1AA1 cast 2 voices for 0xCd62…ae88 and wieedze.eth",
    ]);
  });

  it('reads "A delegate" when the transaction receipt cannot be read', async () => {
    net.txLogs = {};
    renderPage();
    await lineOf("2 voices");
    expect(listed()[1]).toMatch(/^A delegate cast 2 voices/);
    expect(screen.queryByText("0xE596…1AA1")).toBeNull();
  });
});

/** Claims behind each kind of item, by the labels the graph gives them. */
const CLAIMS = {
  quest: {
    predicate: "best of",
    object: { term_id: "0xlist", label: "Intuition.box Quest" },
  },
  value: {
    predicate: "is value of",
    object: { term_id: "0xdao", label: "intuition.box" },
  },
  budgetLine: {
    predicate: "is budget line of",
    object: { term_id: "0xdao", label: "intuition.box" },
  },
  member: {
    predicate: "is member of",
    object: { term_id: "0xdao", label: "intuition.box" },
  },
} as const;

const claim = (kind: keyof typeof CLAIMS, label: string, data?: string) => ({
  term_id: `claim:${label}`,
  subject: { term_id: `atom:${label}`, label, data: data ?? null },
  predicate: { label: CLAIMS[kind].predicate },
  object: CLAIMS[kind].object,
});
const NOMINEE = "0x25d5C9DbC1E12163B973261A08739927E4F72BA8";
const ZET = claim("member", "zet.box", NOMINEE);

let made = 0;
const account = (id: string, label = id) => ({ id, label, image: null });
/** One stake, a deposit unless it withdraws, in a transaction of its own unless told. */
const stake = (
  of: ReturnType<typeof claim>,
  over: {
    by?: ReturnType<typeof account>;
    against?: boolean;
    withdraws?: boolean;
    tx?: string;
    at?: string;
    payer?: string;
  } = {},
) => {
  const by = over.by ?? OWNER_B;
  made += 1;
  return {
    id: `stake-${made}`,
    created_at: over.at ?? "2026-12-06T10:00:00Z",
    transaction_hash: over.tx ?? `0xstake${made}`,
    delta: "1000000000000000000",
    deposit_id: over.withdraws ? null : `stake-${made}`,
    redemption_id: over.withdraws ? `stake-${made}` : null,
    account: over.payer ? account(over.payer) : by,
    deposit: over.withdraws
      ? null
      : { sender_id: over.payer ?? by.id, receiver_id: by.id, receiver: by },
    term: { type: over.against ? "CounterTriple" : "Triple", triple: of },
  };
};
const creation = (
  of: ReturnType<typeof claim>,
  by = OWNER_B,
  tx = "0xmade",
) => ({
  ...of,
  created_at: "2026-12-06T09:00:00Z",
  transaction_hash: tx,
  creator: by,
});

const firstLine = async (count: number) => {
  await waitFor(() => expect(listed()).toHaveLength(count));
  return listed();
};

describe("what a line says of each thing members decide (ADR 0170)", () => {
  const quest = claim("quest", "Ship a video");
  const value = claim("value", "Open books");
  const line = claim("budgetLine", "Translations");

  it("names it and leads to its page, anywhere but there", async () => {
    rows.signals = [
      stake(quest),
      stake(value, { against: true }),
      stake(line, { withdraws: true }),
      stake(ZET),
    ];
    rows.triples = [quest, value, line, ZET].map((c, i) =>
      creation(c, OWNER_B, `0xmade${i}`),
    );
    renderPage();
    expect(await firstLine(8)).toEqual([
      "wieedze.eth staked FOR the quest Ship a video",
      "wieedze.eth staked AGAINST the value Open books",
      "wieedze.eth withdrew a stake FOR the budget line Translations",
      "wieedze.eth staked FOR zet.box as a member",
      "wieedze.eth proposed the quest Ship a video",
      "wieedze.eth proposed the value Open books",
      "wieedze.eth proposed the budget line Translations",
      "wieedze.eth nominated zet.box as a member",
    ]);
    const hrefOf = (name: string) =>
      screen.getAllByRole("link", { name })[0].getAttribute("href");
    expect(hrefOf("Ship a video")).toBe("/quests/atom:Ship a video");
    expect(hrefOf("Open books")).toBe("/values/atom:Open books");
    expect(hrefOf("Translations")).toBe("/budget/atom:Translations");
    expect(hrefOf("zet.box")).toBe(`/members/${NOMINEE}`);
    expect(hrefOf("wieedze.eth")).toBe(`/members/${OWNER_B.id}`);
  });

  it.each([
    ["this value", "proposed", value],
    ["this budget line", "proposed", line],
    ["them as a member", "nominated", ZET],
  ])("says “%s” on its own page", async (here, verb, item) => {
    rows.signals = [
      stake(item),
      stake(item, { by: OWNER_A, withdraws: true, against: true }),
    ];
    rows.triples = [creation(item)];
    renderOn({ claimId: item.term_id });
    expect(await firstLine(3)).toEqual([
      `wieedze.eth staked FOR ${here}`,
      `0xCd62…ae88 withdrew a stake AGAINST ${here}`,
      `wieedze.eth ${verb} ${here}`,
    ]);
  });

  it("tells a stake that moved to the other side as one line", async () => {
    rows.signals = [
      stake(value, { against: true, at: "2026-12-06T10:01:00Z" }),
      stake(value, { withdraws: true }),
    ];
    renderOn({ claimId: value.term_id });
    expect(await firstLine(1)).toEqual([
      "wieedze.eth switched from FOR to AGAINST this value",
    ]);
  });

  it("says what an admin's stake FOR a membership does: it approves them", async () => {
    const admin = account(ADMIN);
    const other = claim("member", "wolf.trust", OWNER_A.id);
    rows.signals = [
      stake(ZET, { by: admin }),
      stake(ZET, { by: admin, against: true }),
      // what they staked as they nominated someone
      stake(other, { by: admin, tx: "0xboth", at: "2026-12-06T09:00:00Z" }),
    ];
    rows.triples = [creation(other, admin, "0xboth")];
    renderPage();
    expect(await firstLine(3)).toEqual([
      "0x868f…Daf0 approved zet.box as a member",
      "0x868f…Daf0 staked AGAINST zet.box as a member",
      "0x868f…Daf0 nominated and approved wolf.trust as a member",
    ]);
  });

  it("says when someone speaks for themselves, and when the visitor does", async () => {
    const themselves = claim("member", "wieedze.eth", OWNER_B.id);
    rows.signals = [stake(themselves), stake(themselves, { by: OWNER_A })];
    const everyone = renderPage();
    expect(await firstLine(2)).toEqual([
      "wieedze.eth staked FOR themselves as a member",
      "0xCd62…ae88 staked FOR wieedze.eth as a member",
    ]);
    everyone.unmount();
    renderHistory(OWNER_B.id);
    expect(await firstLine(2)).toEqual([
      "You staked FOR yourself as a member",
      "0xCd62…ae88 staked FOR you as a member",
    ]);
  });

  it("gives a stake someone else paid for to its holder: no one votes for others on a value", async () => {
    rows.signals = [stake(value, { payer: VOTING_A })];
    renderPage();
    expect(await firstLine(1)).toEqual([
      "wieedze.eth staked FOR the value Open books",
    ]);
  });
});

describe("one line per action (ADR 0170)", () => {
  const values = ["Open books", "Open door", "Members decide"].map((label) =>
    claim("value", label),
  );

  it("says how many things one transaction did, and opens onto them", async () => {
    rows.signals = values.map((v, i) =>
      stake(v, { tx: "0xvote", against: i === 2 }),
    );
    rows.triples = values.map((v) => creation(v));
    renderPage();
    expect(await firstLine(2)).toEqual([
      "wieedze.eth staked on 3 values",
      "wieedze.eth proposed 3 values",
    ]);
    const [vote] = screen.getAllByRole("button", { name: "3 values" });
    const line = vote.closest("li");
    if (!line) throw new Error("a line is a list item");
    expect(line.textContent).toContain("3 tTRUST");
    fireEvent.click(vote);
    expect(
      within(within(line).getByRole("list"))
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "FOR Open books1 tTRUST",
      "FOR Open door1 tTRUST",
      "AGAINST Members decide1 tTRUST",
    ]);
  });

  it("says the side when it is the same for all", async () => {
    const people = ["a", "b"].map((label, i) =>
      claim("member", label, i === 0 ? OWNER_A.id : NOMINEE),
    );
    rows.signals = [
      ...values.map((v) => stake(v, { tx: "0xfor" })),
      ...values.map((v) => stake(v, { tx: "0xout", withdraws: true })),
      ...people.map((p) => stake(p, { tx: "0xpeople", against: true })),
    ];
    renderPage();
    expect(await firstLine(3)).toEqual([
      "wieedze.eth staked FOR 3 values",
      "wieedze.eth withdrew stakes FOR 3 values",
      "wieedze.eth staked AGAINST 2 people as members",
    ]);
  });
});

describe("when a line was", () => {
  it("puts every line under its day, but on an item's page says how long ago", async () => {
    const value = claim("value", "Open books");
    const now = Date.now();
    const hoursAgo = (hours: number) =>
      new Date(now - hours * 3_600_000).toISOString();
    rows.signals = [
      stake(value, { at: hoursAgo(0) }),
      stake(value, { at: hoursAgo(24 * 40), by: OWNER_A }),
    ];
    const page = renderPage();
    await firstLine(2);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Activity",
    );
    const days = bars(2);
    expect(days[0]).toBe("Today 1");
    expect(days).toHaveLength(2);
    expect(screen.queryByText("just now")).toBeNull();
    page.unmount();

    renderOn({ claimId: value.term_id });
    await firstLine(2);
    expect(screen.getByText("just now")).toBeTruthy();
    expect(bars(2)).toEqual([]);
  });
});

describe("the activity in the app's view (ADR 0180)", () => {
  const value = claim("value", "Open books");
  const quest = claim("quest", "Ship a video");
  const values = [value, claim("value", "Open door")];
  const search = (words: string) =>
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: words },
    });
  const press = (key: string) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key });
  const peek = () => screen.queryByRole("complementary");

  beforeEach(() => {
    rows.signals = [
      stake(value, { at: "2026-12-07T10:00:00Z", by: OWNER_A }),
      ...values.map((v) =>
        stake(v, { at: "2026-12-06T10:00:00Z", tx: "0xboth" }),
      ),
      stake(quest, { at: "2026-12-05T10:00:00Z", by: OWNER_A }),
    ];
  });

  it("finds a line by who, what or an address, and says when nothing matches", async () => {
    renderPage();
    await firstLine(3);
    search("wieedze");
    expect(listed()).toEqual(["wieedze.eth staked FOR 2 values"]);
    // in what a line holds, too
    search("door");
    expect(listed()).toEqual(["wieedze.eth staked FOR 2 values"]);
    search(`${OWNER_A.id} video`);
    expect(listed()).toEqual(["0xCd62…ae88 staked FOR the quest Ship a video"]);

    search("nobody");
    expect(listed()).toEqual([]);
    expect(screen.getByText("Nothing matches")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the filters" }));
    expect(listed()).toHaveLength(3);
  });

  it("puts the lines under who did them, and says how long ago each was", async () => {
    renderPage("?group=person");
    expect(await firstLine(3)).toEqual([
      "0xCd62…ae88 staked FOR the value Open books",
      "0xCd62…ae88 staked FOR the quest Ship a video",
      "wieedze.eth staked FOR 2 values",
    ]);
    expect(bars(2)).toEqual(["0xCd62…ae88 2", "wieedze.eth 1"]);
    // no bar of a day says which
    expect(screen.getAllByText(/ago$|Dec/).length).toBeGreaterThan(0);
  });

  it("folds a day away, by its bar", async () => {
    renderPage();
    await firstLine(3);
    fireEvent.click(
      within(screen.getAllByRole("heading", { level: 2 })[0]).getByRole(
        "button",
      ),
    );
    await waitFor(() => expect(listed()).toHaveLength(2));
  });

  it("moves with J, and peeks with Space at what a line is about", async () => {
    renderPage();
    await firstLine(3);
    press("j");
    expect(document.activeElement?.textContent).toBe("Open books");
    press(" ");
    expect(peek()?.getAttribute("aria-label")).toBe("Open books");
    expect(
      screen.getByText("The page of the value atom:Open books"),
    ).toBeTruthy();
    // the line about two values has no page of its own: the peek goes past it
    expect(within(peek()!).getByText("1 of 2")).toBeTruthy();
    press("j");
    await waitFor(() =>
      expect(
        screen.getByText("The page of the quest atom:Ship a video"),
      ).toBeTruthy(),
    );
  });

  it("keeps what the panel shows, and what is typed there, on a tab that leaves it out", async () => {
    renderPage();
    await firstLine(3);
    press("j");
    press(" ");
    const shows = () =>
      !!within(peek()!).queryByText("The page of the value atom:Open books");
    expect(shows()).toBe(true);
    const panel = peek();
    fireEvent.click(screen.getByRole("button", { name: "Quests" }));
    await waitFor(() => expect(listed()).toHaveLength(1));
    expect(shows()).toBe(true);
    // the same page of it, and not another opened since
    expect(peek()).toBe(panel);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    await waitFor(() => expect(listed()).toHaveLength(3));
    expect(shows()).toBe(true);
  });

  it("says that the History reads the latest events when a tab finds none among them", async () => {
    rows.signals = Array.from({ length: 50 }, (_, i) =>
      stake(value, { tx: `0x${i}`, by: OWNER_A }),
    );
    renderHistory(OWNER_A.id);
    await waitFor(() => expect(listed().length).toBeGreaterThan(40));
    fireEvent.click(screen.getByRole("button", { name: "Cast for me" }));
    expect(
      await screen.findByText("None in your latest activity"),
    ).toBeTruthy();
    expect(screen.queryByText("No votes cast for you yet")).toBeNull();
  });

  it("says to a screen reader that a line came in, once it has the first ones", async () => {
    renderPage();
    await firstLine(3);
    expect(screen.getByRole("status").textContent).toBe("");
    rows.signals = [
      stake(quest, { at: "2026-12-08T10:00:00Z" }),
      ...rows.signals,
    ];
    act(() => rows.send.forEach((send) => send()));
    await firstLine(4);
    expect(screen.getByRole("status").textContent).toBe("1 new line");
  });

  it("stops at a line about several things too, which Enter or a click unfolds", async () => {
    renderPage();
    await firstLine(3);
    press("j");
    press("j");
    const toggle = screen.getByRole("button", { name: "2 values" });
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.queryByRole("button", { name: /^Peek at .*values/ }),
    ).toBeNull();
  });

  it("stays closed for a link that asks to peek at such a line", async () => {
    const page = renderPage();
    const line = await lineOf("2 values");
    const id = line.getAttribute("data-view-item") ?? "";
    page.unmount();
    renderPage(`?peek=${encodeURIComponent(id)}`);
    await firstLine(3);
    expect(peek()).toBeNull();
    // and J goes to the first line, as with nothing in the peek
    press("j");
    expect(document.activeElement?.textContent).toBe("Open books");
    expect(peek()).toBeNull();
  });
});

/** A stake on a date of a quest, by the admin unless told: December 6 to 13, 2026. */
const DATES = { starts_on: "1796515200", ends_on: "1797206399" };
const dateStake = (
  quest: string,
  predicate: keyof typeof DATES,
  over: Parameters<typeof stake>[1] = {},
) => ({
  ...stake(claim("quest", quest), { by: account(ADMIN), ...over }),
  term: {
    type: "Triple",
    triple: {
      term_id: `date:${quest}:${predicate}`,
      subject: { term_id: `atom:${quest}`, label: quest, data: null },
      predicate: { label: predicate },
      object: {
        term_id: `time:${predicate}`,
        label: "json object",
        data: DATES[predicate],
      },
    },
  },
});
const bothDates = (quest: string, over: Parameters<typeof stake>[1] = {}) => [
  dateStake(quest, "starts_on", over),
  dateStake(quest, "ends_on", over),
];

describe("who scheduled a quest (ADR 0172)", () => {
  it("says who, and for which days, once for the two dates and with no amount", async () => {
    rows.signals = bothDates("Ship a video", { tx: "0xdates" });
    const page = renderPage();
    expect(await firstLine(1)).toEqual([
      "0x868f…Daf0 scheduled the quest Ship a video for Dec 6 to Dec 13, 2026",
    ]);
    expect(page.container.textContent).not.toContain("tTRUST");
    page.unmount();

    renderOn({ questId: "atom:Ship a video" });
    expect(await firstLine(1)).toEqual([
      "0x868f…Daf0 scheduled this quest for Dec 6 to Dec 13, 2026",
    ]);
  });

  it("opens onto the days of each when one transaction schedules several", async () => {
    rows.signals = [
      ...bothDates("Ship a video", { tx: "0xdates" }),
      ...bothDates("Write a guide", { tx: "0xdates" }),
    ];
    renderPage();
    expect(await firstLine(1)).toEqual(["0x868f…Daf0 scheduled 2 quests"]);
    fireEvent.click(screen.getByRole("button", { name: "2 quests" }));
    expect(
      screen
        .getAllByRole("listitem")
        .slice(1)
        .map((li) => li.textContent),
    ).toEqual([
      "Ship a video, Dec 6 to Dec 13, 2026",
      "Write a guide, Dec 6 to Dec 13, 2026",
    ]);
  });

  it("says which dates an admin took back, from one quest or several", async () => {
    rows.signals = [
      ...bothDates("Ship a video", { tx: "0xone", withdraws: true }),
      ...bothDates("Write a guide", { tx: "0xtwo", withdraws: true }),
      ...bothDates("Fix a bug", { tx: "0xtwo", withdraws: true }),
    ];
    renderPage();
    expect(await firstLine(2)).toEqual([
      "0x868f…Daf0 withdrew the dates Dec 6 to Dec 13, 2026 from the quest Ship a video",
      "0x868f…Daf0 withdrew the dates of 2 quests",
    ]);
  });

  it("says no more than it knows when only one of the dates moved", async () => {
    rows.signals = [
      dateStake("Ship a video", "starts_on", { tx: "0xa" }),
      dateStake("Ship a video", "ends_on", { tx: "0xb" }),
      dateStake("Ship a video", "starts_on", { tx: "0xc", withdraws: true }),
      dateStake("Ship a video", "ends_on", { tx: "0xd", withdraws: true }),
    ];
    renderOn({ questId: "atom:Ship a video" });
    expect(await firstLine(4)).toEqual([
      "0x868f…Daf0 scheduled this quest from Dec 6, 2026",
      "0x868f…Daf0 scheduled this quest until Dec 13, 2026",
      "0x868f…Daf0 withdrew the start Dec 6, 2026 from this quest",
      "0x868f…Daf0 withdrew the end Dec 13, 2026 from this quest",
    ]);
  });
});

describe("who won a quest (ADR 0172)", () => {
  const QUEST = {
    id: "atom:Ship a video",
    title: "Ship a video",
    end: new Date("2026-12-13T23:59:59.999Z"),
  };
  /** The standings at the close, the first ones sharing the reward. */
  const standings = (...winners: string[]) =>
    [
      ...winners.map((label) => ({ label, split: 0.3 })),
      { label: "Last", split: 0 },
    ].map((s) => ({ ...s, tripleId: s.label }));
  const closedWith = (...winners: string[]) => {
    close.now = {
      closed: { standings: standings(...winners) },
      isLoading: false,
    };
  };
  const quest = claim("quest", QUEST.title);

  it.each([
    [["A film"], "won by A film"],
    [["A film", "A clip"], "won by A film, then A clip"],
    [["A film", "A clip", "A reel"], "won by A film, then A clip and A reel"],
  ])("names %j in order", async (winners, words) => {
    rows.signals = [];
    closedWith(...winners);
    renderOn({ questId: QUEST.id, ended: [QUEST] });
    expect(await firstLine(1)).toEqual([`This quest ended, ${words}`]);
  });

  it("says when no member voted, and no more than the end when the vote can't be read", async () => {
    rows.signals = [];
    ended.now = [QUEST];
    closedWith();
    const none = renderPage();
    expect(await firstLine(1)).toEqual([
      "The quest Ship a video ended with no winner",
    ]);
    none.unmount();

    close.now = { closed: null, isLoading: false };
    renderPage();
    expect(await firstLine(1)).toEqual(["The quest Ship a video ended"]);
  });

  it("says that the votes are being read, until they are", async () => {
    rows.signals = [];
    close.now = { closed: null, isLoading: true };
    renderOn({ questId: QUEST.id, ended: [QUEST] });
    expect(await firstLine(1)).toEqual([
      "This quest ended. Reading the votes at the close…",
    ]);
  });

  it("puts the end among the lines by its date, and leads to the results", async () => {
    closedWith("A film");
    rows.signals = [
      stake(quest, { at: "2026-12-14T09:00:00Z", withdraws: true }),
      stake(quest, { at: "2026-12-13T09:00:00Z" }),
    ];
    ended.now = [QUEST];
    renderPage();
    expect(await firstLine(3)).toEqual([
      "wieedze.eth withdrew a stake FOR the quest Ship a video",
      "The quest Ship a video ended, won by A film",
      "wieedze.eth staked FOR the quest Ship a video",
    ]);
    expect(
      screen
        .getByRole("link", { name: /see the results$/ })
        .getAttribute("href"),
    ).toBe("/quests/atom:Ship a video#results");
  });
});

describe("the activity on an item's own page", () => {
  const QUEST = "0xquest";
  /** A stake on the claim that proposed the quest. */
  const backing = (id: string, type: "Triple" | "CounterTriple") => ({
    ...ownRow,
    id,
    transaction_hash: `0x${id.padStart(64, "0")}`,
    term: {
      type,
      triple: {
        term_id: "t-proposal",
        subject: {
          term_id: QUEST,
          label: "Give actionable feedback",
          data: null,
        },
        predicate: { label: "best of" },
        object: { term_id: "0xlist", label: "Intuition.box Quest" },
      },
    },
  });

  it("tells who backed the quest apart from who voted on its entries", async () => {
    rows.signals = [
      backing("a1", "Triple"),
      backing("a2", "CounterTriple"),
      ownRow,
    ];
    renderOn({ questId: QUEST });
    expect(await firstLine(3)).toEqual([
      "wieedze.eth staked FOR this quest",
      "wieedze.eth staked AGAINST this quest",
      "wieedze.eth voted FOR Entry 1",
    ]);
  });

  it("shows the latest rows, and the rest when asked", async () => {
    rows.signals = Array.from({ length: 12 }, (_, i) =>
      backing(`b${i}`, "Triple"),
    );
    renderOn({ questId: QUEST });
    await firstLine(10);
    fireEvent.click(screen.getByRole("button", { name: "Show all 12" }));
    expect(listed()).toHaveLength(12);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });
});

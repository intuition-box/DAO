import { useState } from "react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";

import type { InboxLine, InboxNews } from "@intuition-box/core/dao/inbox";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InboxContext, type Inbox } from "./inbox-context";
import { InboxPage } from "./inbox-page";

const address = (byte: string) => `0x${byte.repeat(20)}`;
const ME = address("aa");
const ZET = address("bb");
const MAX = address("cc");
const NOBODY_KNOWS = address("dd");

const auth = vi.hoisted(() => ({ ready: true, authenticated: true }));
const login = vi.hoisted(() => vi.fn<() => void>());
vi.mock("@/lib/use-auth", () => ({ useAuth: () => ({ ...auth, login }) }));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => {
    const names: Record<string, string> = {
      [ZET]: "zet.box",
      [MAX]: "max.eth",
    };
    return {
      nameOf: (a: string) => names[a] ?? "0xdddd…dddd",
      imageOf: (): string | null => null,
      hasName: (a: string) => a in names,
    };
  },
}));
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [] }),
}));
const close = vi.hoisted(() => ({ now: {} as object }));
vi.mock("@/quests/use-quest-outcome", () => ({
  useQuestAtClose: () => close.now,
}));
// each is tested where it lives
vi.mock("@/quests/quest-page", () => ({
  QuestPage: ({ id }: { id: string }) => <p>the page of quest {id}</p>,
}));
vi.mock("@/members/person-page", () => ({
  PersonPage: ({ address: who }: { address: string }) => (
    <p>the page of {who.toLowerCase()}</p>
  ),
}));
vi.mock("@/dao/value-page", () => ({ ValuePage: () => <p>a value</p> }));
vi.mock("@/dao/budget-line-page", () => ({
  BudgetLinePage: () => <p>a budget line</p>,
}));

const END = new Date("2026-12-27T23:59:59.999Z");
const at = new Date(Date.now() - 2 * 3_600_000);
const line = (
  kind: InboxLine["item"]["kind"],
  id: string,
  news: InboxNews,
  title = "Open books",
): InboxLine => ({ id: `${kind}:${id}`, item: { kind, id, title }, news, at });
const opened = (over = {}): InboxNews => ({
  kind: "opened",
  end: END,
  isMember: true,
  hasVoted: false,
  ...over,
});

const markRead = vi.fn<Inbox["markRead"]>();
const inbox = (lines: InboxLine[] | undefined, over: Partial<Inbox> = {}) => {
  return render(
    <MemoryRouter initialEntries={["/inbox"]}>
      <InboxContext
        value={{
          wallet: ME,
          lines,
          quests: [
            {
              id: "0xq",
              title: "Write the guide",
              claimId: "",
              proposer: ZET,
              proposedAt: at,
              hasWindow: true,
              scheduled: null,
            },
          ],
          error: null,
          unread: lines?.length ?? 0,
          isUnread: () => true,
          markRead,
          ...over,
        }}
      >
        <InboxPage />
      </InboxContext>
    </MemoryRouter>,
  );
};
const says = (...told: Parameters<typeof line>) => {
  const { unmount } = inbox([line(...told)]);
  const link = screen.getByRole("link");
  const said = {
    title: link.querySelector("[data-slot=item-title]")?.textContent,
    news: link.querySelector("p")?.textContent?.trim(),
    href: link.getAttribute("href"),
  };
  unmount();
  return said;
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(auth, { ready: true, authenticated: true });
  close.now = { closed: null, isLoading: false };
});

describe("What a line says", () => {
  it.each<[string, InboxNews, string, string]>([
    [
      "a member hasn't voted",
      opened(),
      "It’s open for votes until December 27. You haven’t voted yet.",
      "#entries",
    ],
    [
      "someone has voted",
      opened({ hasVoted: true }),
      "It’s open for votes until December 27. You voted.",
      "#entries",
    ],
    [
      "someone else takes part",
      opened({ isMember: false }),
      "It’s open for votes until December 27.",
      "#entries",
    ],
    [
      "its last day began",
      { kind: "last-day", end: END },
      "It’s the last day. You haven’t voted yet.",
      "#entries",
    ],
    [
      "a delegate can vote",
      { kind: "delegates-vote", until: END, voices: 1 },
      "Delegates vote until December 27. You carry 1 voice.",
      "#entries",
    ],
    [
      "a delegate voted",
      {
        kind: "voted-for-you",
        delegates: [ZET, MAX],
        end: END,
        isLastDay: false,
      },
      "zet.box and max.eth voted for you. You can change it until December 27.",
      "#entries",
    ],
    [
      "an unknown one did, and it is the last day",
      { kind: "voted-for-you", delegates: [null], end: END, isLastDay: true },
      "A delegate voted for you. It’s the last day, and only you can change it now.",
      "#entries",
    ],
    [
      "what one backed is scheduled",
      {
        kind: "scheduled",
        start: new Date("2026-12-28T00:00:00Z"),
        end: new Date("2027-01-03T23:59:59Z"),
        isProposer: false,
      },
      "The proposal you backed is scheduled, December 28 to January 3.",
      "",
    ],
    [
      "it waits for an admin",
      { kind: "waiting", by: ZET },
      "zet.box proposed it. You can schedule it.",
      "",
    ],
  ])("of a quest, when %s", (_, news, text, part) => {
    expect(says("quest", "0xq", news, "Write the guide")).toEqual({
      title: "Write the guide",
      news: text,
      href: `/quests/0xq${part}`,
    });
  });

  it("of a quest that ended: one's own place, or who won, by the vote at the close", () => {
    const ended = (entries: string[]) =>
      says("quest", "0xq", { kind: "ended", end: END, entries }).news;
    close.now = { closed: null, isLoading: true };
    expect(ended([])).toBe("It ended. Reading the votes at the close…");
    close.now = { closed: null, isLoading: false };
    expect(ended([])).toBe("It ended.");
    const standings = [
      { tripleId: "0x1", label: "Fix the menu", split: 0.6 },
      { tripleId: "0x2", label: "Write it", split: 0.4 },
      { tripleId: "0x3", label: "Third", split: 0 },
    ];
    close.now = { closed: { standings }, isLoading: false };
    expect(ended(["0x9"])).toBe("It ended, won by Fix the menu.");
    expect(ended(["0x2"])).toBe("It ended, and your entry came second.");
    expect(ended(["0x3"])).toBe("It ended, won by Fix the menu.");
    close.now = { closed: { standings: [] }, isLoading: false };
    expect(ended([])).toBe("It ended with no winner.");
  });

  it("of what one proposed: who staked on it, and how", () => {
    const staked = (people: string[], side: "for" | "against" | null) =>
      ({ kind: "staked", people, side }) as const;
    expect(says("value", "v", staked([ZET], "against"))).toEqual({
      title: "Open books",
      news: "zet.box staked AGAINST your value.",
      href: "/values/v",
    });
    expect(
      says("budgetLine", "b", staked([ZET, MAX, NOBODY_KNOWS], null)),
    ).toMatchObject({
      news: "zet.box and 2 others staked on your budget line.",
      href: "/budget/b",
    });
    const { unmount } = inbox([
      {
        ...line("entry", "e", staked([MAX], "for")),
        item: { kind: "entry", id: "e", title: "Fix it", questId: "0xq" },
      },
    ]);
    const link = screen.getByRole("link");
    expect(link.textContent).toContain("max.eth voted FOR your entry.");
    expect(link.getAttribute("href")).toBe("/quests/0xq#entries");
    unmount();
  });

  it.each<[InboxNews, string]>([
    [
      { kind: "nominated", by: ZET },
      "zet.box nominated you as a member. An approver decides.",
    ],
    [
      { kind: "approved", by: ZET },
      "zet.box made you a member. Your votes pick the quest winners.",
    ],
    [
      { kind: "removed" },
      "You’re no longer a member. Your votes don’t pick the winners any more.",
    ],
    [
      { kind: "staked", people: [MAX], side: "for" },
      "max.eth staked FOR your membership.",
    ],
  ])("of one's own membership", (news, text) => {
    expect(says("member", ME, news, "")).toEqual({
      title: "Your membership",
      news: text,
      href: `/members/${ME}#membership`,
    });
  });

  it("of someone else, by their name", () => {
    expect(
      says("member", MAX, { kind: "approved", by: ZET }, ""),
    ).toMatchObject({
      title: "max.eth",
      news: "They’re a member now. You nominated them.",
    });
    expect(says("member", MAX, { kind: "waiting", by: MAX }, "").news).toBe(
      "They nominated themselves. You can approve them.",
    );
    const given = { kind: "given", cap: 5n * 10n ** 17n } as const;
    const all = { ...given, from: ZET, questId: null };
    expect(says("voice", ZET, all, "")).toMatchObject({
      title: "zet.box",
      news: "They gave you their voice for every quest, up to 0.5 tTRUST each.",
      href: "/profile?tab=voices",
    });
    const passed = { ...given, from: MAX, questId: "0xQ" };
    expect(says("voice", ZET, passed, "").news).toBe(
      "max.eth passed their voice on to you, for Write the guide, up to 0.5 tTRUST.",
    );
  });
});

describe("The inbox", () => {
  const lines = [
    line("quest", "0xq", opened(), "Write the guide"),
    line("member", MAX, { kind: "waiting", by: ZET }, ""),
  ];
  const titles = () =>
    screen.queryAllByRole("link").map((link) => link.getAttribute("href"));
  const press = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const search = (value: string) =>
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search your inbox" }),
      { target: { value } },
    );

  it("asks for a wallet, and shows a known one's while it reconnects", () => {
    auth.authenticated = false;
    const { unmount } = inbox(lines);
    press("Connect wallet");
    expect(login).toHaveBeenCalled();
    expect(screen.queryByRole("searchbox")).toBeNull();
    unmount();
    auth.ready = false;
    inbox(lines);
    expect(titles()).toHaveLength(2);
  });

  it("says when there is nothing, when it is read, and when it can't be", () => {
    const empty = inbox([]);
    expect(screen.getByText("Nothing new")).toBeTruthy();
    // with nothing to search
    expect(screen.queryByRole("searchbox")).toBeNull();
    empty.unmount();
    const reading = inbox(undefined);
    expect(
      screen.getByRole("status", { name: "Reading your inbox" }),
    ).toBeTruthy();
    reading.unmount();
    inbox(undefined, { error: new Error("the indexer is down") });
    expect(screen.getByText("Your inbox couldn’t be loaded")).toBeTruthy();
  });

  it("puts the lines under how recent they are, and folds them", () => {
    const old = new Date(Date.now() - 12 * 86_400_000);
    inbox(lines.map((l) => ({ ...l, at: old })));
    const bar = screen.getByRole("heading", { name: "Previous 30 days 2" });
    fireEvent.click(within(bar).getByRole("button"));
    expect(titles()).toEqual([]);
  });

  it("finds a line by what it is about, and by who it names", () => {
    inbox(lines);
    search("guide");
    expect(titles()).toEqual(["/quests/0xq#entries"]);
    search("ZET");
    expect(titles()).toEqual([`/members/${MAX}#membership`]);
    search("nobody");
    expect(titles()).toEqual([]);
    expect(screen.getByText("Nothing matches")).toBeTruthy();
    press("Clear the filters");
    expect(titles()).toHaveLength(2);
  });

  it("marks everything as read, and offers it only while something isn't", () => {
    const { unmount } = inbox(lines);
    expect(screen.getAllByText("Unread", { selector: "a *" })).toHaveLength(2);
    press("Mark all as read");
    expect(markRead).toHaveBeenCalledWith(lines);
    unmount();
    inbox(lines, { unread: 0, isUnread: () => false });
    expect(
      screen.queryByRole("button", { name: "Mark all as read" }),
    ).toBeNull();
    expect(screen.queryByText("Unread", { selector: "a *" })).toBeNull();
  });

  it("says a name in words, and an address in figures", () => {
    const waits = { kind: "waiting", by: ZET } as const;
    inbox([line("member", MAX, waits), line("member", NOBODY_KNOWS, waits)]);
    const titled = (title: string) =>
      screen.getByTitle(title).classList.contains("font-mono");
    expect(titled("max.eth")).toBe(false);
    expect(titled("0xdddd…dddd")).toBe(true);
  });

  it("peeks at what a line is about, and moves on with J", async () => {
    inbox(lines);
    press("Peek at Write the guide");
    expect(await screen.findByText("the page of quest 0xq")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "j" });
    expect(await screen.findByText(`the page of ${MAX}`)).toBeTruthy();
  });

  it("peeks at the quest of an entry, which has no page of its own", async () => {
    const entry = line("entry", "0xe", opened(), "A film");
    inbox([{ ...entry, item: { ...entry.item, questId: "0xq" } }]);
    press("Peek at A film");
    expect(await screen.findByText("the page of quest 0xq")).toBeTruthy();
  });
});

describe("The Unread tab", () => {
  const about = (id: string) => line("value", id, opened(), `Value ${id}`);
  const LINES = [about("a"), about("b"), about("c")];
  /** Reads a line by its place, as its page or a peek does. */
  let read: (at: number) => void;
  /** Connects another wallet, whose lines are about the same things. */
  let connect: (wallet: string) => void;

  /** The page with what each wallet read kept for real, "b" already, and "a" for ZET. */
  function Page() {
    const [wallet, setWallet] = useState(ME);
    const [known, setKnown] = useState<ReadonlySet<string>>(
      new Set([`${ME} value:b`, `${ZET} value:a`]),
    );
    const markOf = ({ id }: InboxLine) => `${wallet} ${id}`;
    const isUnread = (l: InboxLine) => !known.has(markOf(l));
    const mark = (lines: readonly InboxLine[]) =>
      setKnown((prev) => new Set([...prev, ...lines.map(markOf)]));
    read = (at) => act(() => mark([LINES[at]]));
    connect = (next) => act(() => setWallet(next));
    return (
      <InboxContext
        value={{
          wallet,
          lines: LINES,
          quests: [],
          error: null,
          unread: LINES.filter(isUnread).length,
          isUnread,
          markRead: mark,
        }}
      >
        <InboxPage />
      </InboxContext>
    );
  }
  const open = (address: string) => {
    const router = createMemoryRouter([{ path: "/inbox", element: <Page /> }], {
      initialEntries: [address],
    });
    render(<RouterProvider router={router} />);
    return router;
  };
  const press = (name: string) =>
    act(async () => void fireEvent.click(screen.getByRole("button", { name })));
  /** The lines shown, a dot after the ones unread. */
  const shown = () =>
    screen
      .queryAllByRole("link")
      .map(
        (link) =>
          `${link.getAttribute("href")?.at(-1)}${within(link).queryByText("Unread") ? "•" : ""}`,
      )
      .join(" ");

  it("lists what is unread, and is in the address", async () => {
    const router = open("/inbox");
    expect(shown()).toBe("a• b c•");
    await press("Unread");
    expect(shown()).toBe("a• c•");
    expect(router.state.location.search).toBe("?show=unread");
    await press("All");
    expect(shown()).toBe("a• b c•");
    expect(router.state.location.search).toBe("");
  });

  it("keeps a line read there in its place, until one leaves the tab", async () => {
    open("/inbox?show=unread");
    read(0);
    expect(shown()).toBe("a c•");
    await press("All");
    await press("Unread");
    expect(shown()).toBe("c•");
  });

  it("starts again with another wallet, whose lines have the same IDs", async () => {
    open("/inbox?show=unread");
    expect(shown()).toBe("a• c•");
    connect(ZET);
    expect(shown()).toBe("b• c•");
    await press("Mark all as read");
    expect(shown()).toBe("");
  });

  it("empties once everything is marked as read, and says so", async () => {
    open("/inbox?show=unread");
    read(0);
    await press("Mark all as read");
    expect(shown()).toBe("");
    expect(screen.getByText("Nothing unread")).toBeTruthy();
    await press("All");
    expect(shown()).toBe("a b c");
  });

  it("leaves for all the lines when a search there finds nothing", async () => {
    const router = open("/inbox?show=unread&q=value+b");
    expect(shown()).toBe("");
    await press("Clear the filters");
    expect(shown()).toBe("a• b c•");
    expect(router.state.location.search).not.toContain("show");
  });
});

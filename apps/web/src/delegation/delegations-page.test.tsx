import { createMemoryRouter, RouterProvider } from "react-router";

import type { DelegationLink } from "@intuition-box/core/delegation/published-delegations";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DelegationsPage } from "./delegations-page";

const address = (byte: string): Address => `0x${byte.repeat(20)}`;
const ZET = address("11");
const MAX = address("22");
const EVE = address("33");
const EVERY_QUEST = "0xa11";

const graph = vi.hoisted(() => ({ now: {} as object }));
vi.mock("./use-delegation-graph", () => ({
  useDelegationGraph: () => graph.now,
}));
vi.mock("@/members/members", () => ({
  // a member no delegation names, or whose account has no name of its own
  useMembershipClaims: () => ({
    data: {
      triples: [
        { subject: { data: EVE, label: "eve.eth" } },
        // what the indexer calls an account with no name
        { subject: { data: MAX, label: "0x2222...2222" } },
        { subject: null },
      ],
    },
  }),
}));
const names = vi.hoisted(() => ({ isLoading: false }));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: () => "zet.box",
    imageOf: (): string | null => null,
    hasName: (a: string) => !names.isLoading && a === ZET,
    isLoading: names.isLoading,
  }),
}));
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [ZET], isLoading: false }),
}));
vi.mock("@/quests/use-quests", () => ({
  useQuests: () => ({
    quests: [
      { id: "0xQ1", title: "Write the guide", stage: "live" },
      { id: "0xQ2", title: "Film it", stage: "proposed" },
    ],
  }),
}));
vi.mock("@/lib/use-auth", () => ({ useAuth: () => ({ user: null }) }));
// it is tested where it lives
vi.mock("@/members/person-page", () => ({
  PersonPage: ({ address: who }: { address: string }) => (
    <p>the page of {who}</p>
  ),
}));

const link = (
  id: `0x${string}`,
  from: Address,
  to: Address,
  over: Partial<DelegationLink> = {},
): DelegationLink => ({
  id,
  from,
  to,
  kind: "delegation",
  owner: from,
  domainId: EVERY_QUEST,
  capPerQuest: 3n * 10n ** 17n,
  expiresAt: null,
  publishedAt: "2026-12-11T12:00:00Z",
  ...over,
});
const LINKS = [
  link("0x1", ZET, MAX),
  link("0x2", ZET, EVE, { capPerQuest: 10n ** 17n }),
  link("0x3", MAX, EVE, { kind: "relay", owner: ZET }),
];
const FOR_ONE_QUEST = link("0x4", EVE, MAX, { domainId: "0xq1" });

const read = (links: DelegationLink[], over = {}) => {
  graph.now = {
    data: {
      kind: "found",
      links,
      domainLabels: {},
      collectionId: EVERY_QUEST,
    },
    isLoading: false,
    error: null,
    deployed: true,
    ...over,
  };
};
const open = (at = "/delegations") => {
  const router = createMemoryRouter(
    [{ path: "/delegations", element: <DelegationsPage /> }],
    { initialEntries: [at] },
  );
  render(<RouterProvider router={router} />);
  return router;
};
/** What a row says, one part after the other. */
const rows = () =>
  [...document.querySelectorAll("[data-view-item] a")].map((row) =>
    [
      row.querySelector("[data-slot=item-title]")?.textContent,
      ...[...(row.querySelector("[data-slot=item-actions]")?.children ?? [])]
        .map((part) => part.textContent)
        .filter(Boolean),
    ].join(" | "),
  );
const bars = () =>
  screen
    .queryAllByRole("heading", { level: 2 })
    .map((bar) => bar.textContent?.trim());
const search = (value: string) =>
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search delegations" }),
    { target: { value } },
  );

beforeEach(() => {
  // a day says its year once that has passed
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26) });
  names.isLoading = false;
  read(LINKS);
});
afterEach(() => void vi.useRealTimers());

describe("the Delegations page", () => {
  it("lists who hands a voice to whom, under who gives it", () => {
    open();
    expect(bars()).toEqual(["zet.box2", "0x2222…22221"]);
    expect(rows()).toEqual([
      "0x2222…2222 | Up to 0.3 tTRUST a quest | 75% of the voice | Since Dec 11",
      "eve.eth | Up to 0.1 tTRUST a quest | 25% of the voice | Since Dec 11",
      "eve.ethRelay | Up to 0.3 tTRUST a quest | The voice of zet.box | Since Dec 11",
    ]);
    expect(screen.getAllByRole("link", { name: /^eve/ })[0]).toHaveProperty(
      "pathname",
      `/members/${EVE}`,
    );
  });

  it("says until when one stands, and a cap that can't be read", () => {
    read([
      link("0x1", ZET, MAX, {
        capPerQuest: null,
        expiresAt: BigInt(Date.UTC(2027, 11, 30, 12) / 1000),
      }),
    ]);
    open();
    expect(rows()).toEqual([
      "0x2222…2222 | Until Dec 30, 2027 | Cap unknown | Since Dec 11",
    ]);
  });

  it("says that a voice passed on is someone's, though nobody knows whose", () => {
    read([link("0x3", MAX, EVE, { kind: "relay", owner: null })]);
    open();
    expect(rows()[0]).toContain("| The voice of someone unknown |");
  });

  it("waits for the names while one is searched, and lists them meanwhile", () => {
    names.isLoading = true;
    open("/delegations?q=zet");
    expect(
      screen.getByRole("status", { name: "Reading delegations" }),
    ).toBeTruthy();
    expect(screen.queryByText("Nothing matches")).toBeNull();
    search("");
    expect(rows()).toHaveLength(3);
  });

  it("finds them by any of the people in them", () => {
    open();
    search("ZET");
    // the relay is of their voice
    expect(rows()).toHaveLength(3);
    search("eve");
    expect(rows().map((row) => row.split(" | ")[0])).toEqual([
      "eve.eth",
      "eve.ethRelay",
    ]);
    // of all they give, not of what is found
    expect(rows()[0]).toContain("25%");
    search("nobody");
    expect(screen.getByText("Nothing matches")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the filters" }));
    expect(rows()).toHaveLength(3);
  });

  it("keeps the ones for one quest apart, until that quest is picked", async () => {
    read([...LINKS, FOR_ONE_QUEST]);
    const router = open();
    expect(rows()).toHaveLength(3);
    expect(
      screen.getByText(/1 more was signed for one quest only/),
    ).toBeTruthy();
    await act(() => router.navigate("/delegations?quest=0xQ1"));
    expect(rows()).toHaveLength(4);
    expect(rows().at(-1)).toContain("| This quest only |");
    expect(
      screen.getByText(/every quest, and 1 signed for this quest alone/),
    ).toBeTruthy();
    // a proposal, which has no session to delegate for, and no quest at all
    for (const id of ["0xQ2", "0xnone"]) {
      await act(() => router.navigate(`/delegations?quest=${id}`));
      expect(rows()).toHaveLength(3);
      expect(screen.queryByText(/What applies on this quest/)).toBeNull();
    }
  });

  it("says that there are some when none is for every quest, and that none applies on a quest", () => {
    read([FOR_ONE_QUEST, link("0x5", ZET, MAX, { domainId: "0xq9" })]);
    open();
    expect(screen.getByText("No delegation is for every quest")).toBeTruthy();
    expect(screen.queryByText("No delegation yet")).toBeNull();
    document.body.replaceChildren();
    read([link("0x5", ZET, MAX, { domainId: "0xq9" })]);
    open("/delegations?quest=0xq1");
    expect(screen.getByText("No delegation applies here")).toBeTruthy();
  });

  it("opens on one a link asks for, though the list leaves it out", async () => {
    read([...LINKS, FOR_ONE_QUEST]);
    open("/delegations?peek=0x4");
    expect(rows()).toHaveLength(3);
    expect(await screen.findByText(`the page of ${MAX}`)).toBeTruthy();
  });

  it("keeps the panel as another quest is picked", async () => {
    read([...LINKS, FOR_ONE_QUEST]);
    const router = open("/delegations?quest=0xq1&peek=0x4");
    const panel = await screen.findByText(`the page of ${MAX}`);
    await act(() => router.navigate("/delegations?peek=0x4"));
    expect(rows()).toHaveLength(3);
    expect(screen.getByText(`the page of ${MAX}`)).toBe(panel);
  });

  it("says that none was signed for the quest picked alone", () => {
    open("/delegations?quest=0xq1");
    expect(rows()).toHaveLength(3);
    expect(
      screen.getByText(/None was signed for this quest alone/),
    ).toBeTruthy();
  });

  it("peeks at who is given the voice", async () => {
    open();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Peek at eve.eth" })[0],
    );
    expect(await screen.findByText(`the page of ${EVE}`)).toBeTruthy();
  });

  it("shows the same on cards, with the address of who has a name", () => {
    open("/delegations?layout=cards");
    expect(bars()).toEqual(["zet.box2", "0x2222…22221"]);
    const [unnamed, named] = screen
      .getAllByRole("link")
      .filter((a) => a.closest("[data-view-item]"));
    expect(unnamed.textContent).toBe(
      "0x2222…2222Up to 0.3 tTRUST a quest75% of the voiceSince Dec 11",
    );
    expect(named.textContent).toBe(
      "eve.eth0x3333…3333Up to 0.1 tTRUST a quest25% of the voiceSince Dec 11",
    );
  });

  it("draws them as a graph, and back, in the address", async () => {
    const router = open("/delegations?quest=0xq1");
    await act(async () =>
      fireEvent.click(
        screen.getByRole("link", { name: "See them as a graph" }),
      ),
    );
    expect(router.state.location.search).toBe("?quest=0xq1&layout=graph");
    expect(
      screen.getByRole("group", { name: /^Delegation graph/ }),
    ).toBeTruthy();
    expect(rows()).toEqual([]);
    // the list has nothing to move through
    expect(fireEvent.keyDown(document.body, { key: "j" })).toBe(true);
    await act(async () =>
      fireEvent.click(screen.getByRole("link", { name: "See them as a list" })),
    );
    expect(router.state.location.search).toBe("?quest=0xq1");
    expect(rows()).toHaveLength(3);
  });

  it("lights up what a search finds in the graph", () => {
    open("/delegations?layout=graph");
    const drawing = screen.getByRole("group", { name: /^Delegation graph/ });
    const dimmed = () =>
      within(drawing)
        .getAllByRole("button")
        .filter((wallet) => wallet.getAttribute("opacity") !== "1")
        .map((wallet) => wallet.getAttribute("aria-label")?.split(",")[0]);
    expect(dimmed()).toEqual([]);
    search("0x2222");
    // to whom zet.box gives, and who gives to eve.eth: everyone here
    expect(dimmed()).toEqual([]);
    read([link("0x1", ZET, MAX), link("0x2", MAX, EVE)]);
    search("zet");
    expect(dimmed()).toEqual(["eve.eth"]);
  });

  it("says why there is nothing", () => {
    const states: Array<[object, string]> = [
      [{ deployed: false, data: undefined }, "No delegation on this network"],
      [
        { error: new Error("down"), data: undefined },
        "The delegations couldn’t be read",
      ],
      [{ data: { kind: "predicate-missing" } }, "No delegation yet"],
    ];
    for (const [over, title] of states) {
      read([], over);
      open();
      expect(screen.getByText(title)).toBeTruthy();
      expect(!!screen.queryByRole("alert")).toBe("error" in over);
      expect(screen.queryByRole("searchbox")).toBeNull();
      document.body.replaceChildren();
    }
    read([], { isLoading: true, data: undefined });
    open();
    expect(
      screen.getByRole("status", { name: "Reading delegations" }),
    ).toBeTruthy();
  });

  it("offers no graph where there is no delegation to draw", () => {
    read([], { deployed: false, data: undefined });
    open();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/^Shown:/)).toBeNull();
  });
});

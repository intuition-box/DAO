import { createRoutesStub } from "react-router";

import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MyHome } from "./my-home";

const ME = "0x00000000000000000000000000000000000000Aa";
const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);

const quests = vi.fn<() => object[]>();
const entries = vi.fn<() => object[]>();
const members = vi.fn<() => string[]>();
const voted = vi.fn<() => number>();
const questsError = vi.fn<() => Error | null>();
const entriesError = vi.fn<() => Error | null>();
const membersError = vi.fn<() => Error | null>();
const standingsError = vi.fn<() => Error | null>();
const isReadingVotes = vi.fn<() => boolean>();
const vouchers = vi.fn<() => object>();
const askedFor = vi.fn<(questId?: string) => void>();
vi.mock("@/quests/use-quests", () => ({
  useDatedQuests: () => ({
    quests: quests(),
    isLoading: false,
    error: questsError(),
  }),
}));
vi.mock("@/quests/use-quests-elsewhere", () => ({
  useQuestElsewhere: () => undefined,
}));
vi.mock("@/quests/use-quest-triples", () => ({
  useQuestTriples: ({ questId }: { questId?: string }) => {
    askedFor(questId);
    return entriesError()
      ? { error: entriesError() }
      : { triplesData: { triples: entries() } };
  },
}));
// none is what a failed read leaves
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({
    members: membersError() ? [] : members(),
    isLoading: false,
    error: membersError(),
  }),
  useQuestStandings: () => {
    // nobody's vote can be read without knowing who the members are
    const error = membersError() ?? standingsError();
    return {
      memberVoters: error || isReadingVotes() ? 0 : voted(),
      isLoading: isReadingVotes(),
      error,
    };
  },
}));
vi.mock("@/dao/dao-claims", () => ({
  useDaoClaims: () => ({ data: { triples: [{}, {}] } }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: () => "saulo.trust" }),
}));
vi.mock("@/onboarding/onboarding-banner", () => ({
  OnboardingBanner: () => null,
}));
vi.mock("./use-scenes", () => ({
  useVouchers: () => ({ people: [], isLoading: false, ...vouchers() }),
  useScenes: () => [],
}));
// each is tested where it lives
vi.mock("./sky", () => ({ Sky: () => <p>the sky</p> }));
vi.mock("./you-tiles", () => ({
  InboxTile: () => null,
  BackedTile: () => null,
  StandingTile: () => null,
  PeopleTile: () => null,
  VoiceTile: () => null,
}));
vi.mock("./network-tiles", () => ({
  StakesTile: () => null,
  PriceTile: () => null,
  TalkTile: () => null,
  AppsTile: () => null,
  EventsTile: () => null,
  ShippedTile: () => null,
}));
vi.mock("./dao-tiles", async (original) => ({
  ...(await original<object>()),
  MembersTile: () => null,
  TreasuryTile: () => null,
  ValuesTile: () => null,
  LatestTile: () => null,
}));

const Stub = createRoutesStub([
  {
    path: "/",
    Component: () => (
      <MyHome
        me={ME}
        treasury={Promise.resolve(null)}
        community={Promise.resolve({
          events: null,
          articles: null,
          shipped: null,
          crowd: null,
        })}
      />
    ),
  },
]);
const open = () => render(<Stub />);
const live = {
  id: "q1",
  title: "Give feedback",
  stage: "live",
  reward: "250 USDC",
};
/** The tile of the quest under way. */
const week = () => screen.getByRole("region", { name: "This week’s quest" });

beforeEach(() => {
  localStorage.clear();
  for (const error of [questsError, entriesError, membersError, standingsError])
    error.mockReturnValue(null);
  isReadingVotes.mockReturnValue(false);
  vouchers.mockReturnValue({ trust: 25, isWhole: true });
  askedFor.mockClear();
  quests.mockReturnValue([{ ...live, start: at(-5.2), end: at(1.2) }]);
  entries.mockReturnValue([{}, {}, {}]);
  members.mockReturnValue([ME, "0x2", "0x3"]);
  voted.mockReturnValue(0);
});
afterEach(() => vi.useRealTimers());

describe("The home of someone with a wallet", () => {
  // first: a page finds the visit before once
  it("says under their name what is new since they were last here", () => {
    localStorage.setItem(
      `quest:home:testnet:${ME.toLowerCase()}`,
      JSON.stringify({
        before: null,
        now: {
          at: Date.now() - 3 * DAY,
          counts: { "entries:q1": 3, "entries:q0": 1, members: 3 },
        },
      }),
    );
    entries.mockReturnValue([{}, {}, {}, {}, {}]);
    const { container } = open();
    const day = at(-3).toLocaleDateString("en-US", { weekday: "long" });
    expect(container.textContent).toMatch(
      new RegExp(`^Hello, saulo\\.trustSince ${day}, 2 new entries\\.`),
    );
  });

  it("greets them, and leaves what needs them to the inbox", () => {
    const { container } = open();
    expect(
      screen.getByRole("heading", { level: 1, name: "Hello, saulo.trust" }),
    ).toBeTruthy();
    expect(container.querySelector("header")?.textContent).toBe(
      "Hello, saulo.trust",
    );
    expect(container.querySelector("header")?.querySelector("a")).toBeNull();
  });

  it("has the three heights, from what is theirs to the network", () => {
    open();
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["You", "The DAO", "Intuition"]);
  });

  it("has the visitor’s name for the first one’s title, and “You” for a screen reader alone", () => {
    open();
    const isSeen = (name: string) =>
      !screen
        .getByRole("heading", { level: 2, name })
        .classList.contains("sr-only");
    expect(["You", "The DAO", "Intuition"].map(isSeen)).toEqual([
      false,
      true,
      true,
    ]);
    // the map's button has the same word, so the part keeps it
    expect(screen.getByRole("region", { name: "You" })).toBeTruthy();
  });

  it("keeps for the next visit only what was read", () => {
    membersError.mockReturnValue(new Error("503"));
    // one of the two networks didn't answer
    vouchers.mockReturnValue({ trust: 3, isWhole: false });
    open();
    // no member, and fewer who trust them, would be news of the others next time
    expect(
      JSON.parse(
        localStorage.getItem(`quest:home:testnet:${ME.toLowerCase()}`) ?? "",
      ).now.counts,
    ).toEqual({ "entries:q1": 3, values: 2 });
  });
});

describe("Its week", () => {
  it("says where the quest stands", () => {
    open();
    expect(within(week()).getByText("Give feedback")).toBeTruthy();
    expect(
      within(week()).getByRole("img", { name: "Day 6 of 6" }),
    ).toBeTruthy();
    expect(within(week()).getByText("0 of 3")).toBeTruthy();
    expect(within(week()).getByText("250 USDC")).toBeTruthy();
  });

  it("is of the one that ends first when two run", () => {
    quests.mockReturnValue([
      { ...live, id: "q2", title: "Later", start: at(-1), end: at(6) },
      { ...live, start: at(-5.2), end: at(1.2) },
    ]);
    open();
    expect(within(week()).getByText("Give feedback")).toBeTruthy();
    expect(askedFor).toHaveBeenLastCalledWith("q1");
  });

  it("counts no vote before the votes are in, and names no reward nobody set", () => {
    isReadingVotes.mockReturnValue(true);
    quests.mockReturnValue([
      { ...live, reward: undefined, start: at(-5.2), end: at(1.2) },
    ]);
    open();
    expect(within(week()).queryByText("0 of 3")).toBeNull();
    expect(within(week()).getByText("None yet")).toBeTruthy();
  });

  it.each([
    ["the votes", standingsError],
    ["the members", membersError],
  ])("doesn’t say that nobody voted when %s couldn’t be read", (_, error) => {
    error.mockReturnValue(new Error("503"));
    open();
    expect(within(week()).getByText("Unread")).toBeTruthy();
    expect(week().textContent).not.toMatch(/0 of/);
  });

  it("doesn’t say that there is no entry when they couldn’t be read", () => {
    entriesError.mockReturnValue(new Error("503"));
    open();
    expect(within(week()).getByText("Unread")).toBeTruthy();
  });

  it("tells quests that couldn’t be read from none under way", () => {
    quests.mockReturnValue([]);
    const { unmount } = open();
    expect(week().textContent).toContain("No quest is under way.");
    unmount();
    questsError.mockReturnValue(new Error("503"));
    open();
    expect(week().textContent).toContain("The quests couldn’t be read.");
  });
});

import { MemoryRouter } from "react-router";

import type { Stage } from "@intuition-box/core/dao/stage";
import type { Standing } from "@intuition-box/core/quests/score-standings";
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LatestActivityProps } from "@/activity/latest-activity";
import { PeekContext } from "@/components/peek-context";
import { daoClaim } from "@/test/dao-claims";

import { QuestPage } from "./quest-page";

const ID = `0x${"1c".repeat(32)}`;
const DAY = 24 * 60 * 60 * 1000;
const PROPOSER = "0x00000000000000000000000000000000000000Aa";
const TZ = process.env.TZ;

const read = vi.fn<(id: string, how?: { live?: boolean }) => object>();
const schedule = vi.fn<() => object>();
const entries = vi.fn<(questId?: string) => object[]>();
const outcome = vi.fn<() => object>();
const isAdmin = vi.fn<() => boolean>();
vi.mock("./use-quests", async (original) => ({
  ...(await original<object>()),
  useQuestAtom: (...asked: Parameters<typeof read>) => read(...asked),
  questSchedule: () => schedule(),
}));
vi.mock("./use-quest-triples", () => ({
  useQuestTriples: ({ questId }: { questId?: string }) => ({
    triplesData: { triples: entries(questId) },
  }),
}));
vi.mock("./use-quest-outcome", () => ({ useQuestOutcome: () => outcome() }));
vi.mock("./use-is-admin", () => ({
  useIsAdmin: () => ({ isAdmin: isAdmin() }),
}));
vi.mock("./use-member-names", () => ({
  useMemberNames: () => (a: string) => a,
}));
vi.mock("./ontology", async (original) => ({
  ...(await original<object>()),
  useAtomIdByLabel: () => ({ data: "0xlist", isLoading: false }),
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: false }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: () => "zet.box" }),
}));
// each is tested where it lives
vi.mock("./quest-participation", () => ({
  QuestParticipation: () => <p>the charts</p>,
}));
vi.mock("@/activity/latest-activity", () => ({
  LatestActivity: ({ ended = [] }: LatestActivityProps) => (
    <>
      <h2>Activity</h2>
      {ended.map((quest) => (
        <p key={quest.id}>the end of {quest.title}</p>
      ))}
    </>
  ),
}));
vi.mock("@/delegation/carried-voices", () => ({ CarriedVoices: () => null }));
vi.mock("@/voting/redeem-stake-modal", () => ({
  RedeemStakeModal: () => null,
}));
vi.mock("@/voting/stake-distribution", () => ({
  StakeDistribution: ({
    triplesData,
    ranking,
    closed,
    isSingle,
    renderBeside,
  }: {
    triplesData: { triples: { term_id: string; subject: { label: string } }[] };
    ranking?: { key: string };
    closed?: boolean;
    isSingle?: boolean;
    renderBeside?: (id: string) => React.ReactNode;
  }) => (
    <div data-testid="stakes">
      {isSingle ? "one claim" : `${ranking?.key} ${closed ? "closed" : "open"}`}
      <ul>
        {triplesData.triples.map((t) => (
          <li key={t.term_id}>
            {t.subject.label} {renderBeside?.(t.term_id)}
          </li>
        ))}
      </ul>
    </div>
  ),
}));

const atom = {
  term_id: ID,
  label: "Give actionable feedback",
  created_at: "2026-12-01T00:00:00Z",
  // whoever wrote the same words first made the atom; the claim is who proposed it
  creator_id: "0x00000000000000000000000000000000000000bB",
  value: {
    thing: {
      description: "Test the website with someone new to it.",
      url: "https://example.com/brief",
    },
  },
  as_subject_triples: [
    {
      creator_id: PROPOSER,
      created_at: "2026-12-05T12:00:00Z",
      predicate: { label: "best of" },
      object: { label: "Intuition.box Quest" },
    },
  ],
};
const at = (days: number) => new Date(Date.now() + days * DAY);
const SCHEDULE: Record<Stage, object> = {
  proposed: { stage: "proposed", start: null, end: null },
  upcoming: { stage: "upcoming", start: at(3), end: at(10), timeZone: "UTC" },
  live: { stage: "live", start: at(-3), end: at(3.5), timeZone: "UTC" },
  ended: { stage: "ended", start: at(-20), end: at(-14), timeZone: "UTC" },
};

const open = (stage: Stage, id = ID) => {
  schedule.mockReturnValue(SCHEDULE[stage]);
  return render(
    <MemoryRouter initialEntries={[`/quests/${id}`]}>
      <QuestPage id={id} />
    </MemoryRouter>,
  );
};
/** The same page in the peek, beside the list. */
const peekAt = (stage: Stage) => {
  schedule.mockReturnValue(SCHEDULE[stage]);
  return render(
    <MemoryRouter initialEntries={["/quests"]}>
      <PeekContext value>
        <QuestPage id={ID} />
      </PeekContext>
    </MemoryRouter>,
  );
};
const headings = () =>
  screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const panel = () =>
  within(screen.getByRole("complementary", { name: "Properties" }));

beforeEach(() => {
  isAdmin.mockReturnValue(false);
  read.mockReturnValue({
    atom,
    isLoading: false,
    error: null,
  });
  entries.mockReturnValue([
    daoClaim({ id: "0xa", name: "Copy confuses newcomers", for: 6n }),
    daoClaim({ id: "0xb", name: "No filter by skill", for: 7n }),
  ]);
  outcome.mockReturnValue({
    source: "snapshot",
    standings: [
      {
        tripleId: "0xac",
        label: "Copy confuses newcomers",
        split: 1,
        score: 2,
      },
      { tripleId: "0xbc", label: "No filter by skill", split: 0, score: 0 },
    ] as Standing[],
    votes: { byEntry: new Map() },
    memberVoters: 2,
    memberCount: 12,
    block: 9_595_542n,
    isLoading: false,
    error: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
  // assigning undefined would leave the next tests in UTC
  if (TZ === undefined) delete process.env.TZ;
  else process.env.TZ = TZ;
});

describe("A quest in the peek", () => {
  it("is its page without what is a page's: the way back, the tab's title and the links to its sections", () => {
    document.title = "Quests";
    peekAt("ended");
    expect(headings()).toEqual([
      atom.label,
      "Results",
      "Entries",
      "Participation",
      "Activity",
    ]);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.queryByRole("link", { name: "Quests" })).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(document.title).toBe("Quests");
  });

  it("asks whether a proposal should be next, with no link to the list beside it", () => {
    const { unmount } = open("proposed");
    expect(
      screen.getByRole("link", { name: /See every proposal/ }),
    ).toBeTruthy();
    unmount();
    peekAt("proposed");
    expect(
      screen.getByRole("heading", { name: "Should this be a next quest?" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: /See every proposal/ }),
    ).toBeNull();
  });

  it("leaves the tab's title alone while it is read, and when there is nothing to read", () => {
    document.title = "Quests";
    read.mockReturnValue({ atom: null, isLoading: true });
    peekAt("proposed").unmount();
    expect(document.title).toBe("Quests");
    read.mockReturnValue({ atom: null, isLoading: false });
    peekAt("proposed");
    expect(screen.getByText("No quest at this address")).toBeTruthy();
    expect(document.title).toBe("Quests");
  });
});

describe("A quest's page", () => {
  it("reads the entries once there can be some", () => {
    for (const [stage, asked] of [
      ["proposed", undefined],
      ["upcoming", undefined],
      ["live", ID],
      ["ended", ID],
    ] as const) {
      entries.mockClear();
      const { unmount } = open(stage);
      // the proposals themselves are the entries of the list
      const ids = entries.mock.calls
        .map(([id]) => id)
        .filter((id) => id !== "0xlist");
      expect(new Set(ids), stage).toEqual(new Set([asked]));
      unmount();
    }
  });

  it("names the quest, in the tab too, says what to do and leads to its brief", () => {
    open("ended");
    expect(
      screen.getByRole("heading", { level: 1, name: atom.label }),
    ).toBeTruthy();
    expect(document.title).toBe("Give actionable feedback · Intuition Box DAO");
    expect(
      screen.getByText("Test the website with someone new to it."),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Read the brief" }).getAttribute("href"),
    ).toBe("https://example.com/brief");
    expect(
      panel().getByRole("link", { name: "zet.box" }).getAttribute("href"),
    ).toBe(`/members/${PROPOSER}`);
    expect(panel().getByText("Dec 5, 2026")).toBeTruthy();
  });

  it("follows a quest just published, until the indexer has read its name and its brief", () => {
    read.mockReturnValue({
      atom: { ...atom, label: null, value: null },
      isLoading: false,
      error: null,
    });
    open("proposed");
    expect(
      screen.getByRole("heading", { level: 1, name: "Unnamed quest" }),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Read the brief" })).toBeNull();
    expect(read).toHaveBeenCalledWith(ID, { live: true });
  });

  it("asks whether a proposal should be next", () => {
    open("proposed");
    expect(headings()).toEqual(["Should this be a next quest?", "Activity"]);
    expect(panel().getByText("Support")).toBeTruthy();
    expect(panel().queryByText("Entries")).toBeNull();
  });

  it("lets an admin schedule it from its panel, while it is a proposal", () => {
    const schedule = () =>
      panel().queryByRole("button", { name: "Schedule this quest" });
    const { unmount } = open("proposed");
    expect(schedule()).toBeNull();
    unmount();
    isAdmin.mockReturnValue(true);
    const proposal = open("proposed");
    expect(schedule()).toBeTruthy();
    proposal.unmount();
    open("upcoming");
    expect(schedule()).toBeNull();
  });

  it("shows a visitor what they staked on it as a proposal, whatever its stage", () => {
    entries.mockImplementation((id) =>
      id === "0xlist"
        ? [
            daoClaim({
              id: ID,
              name: atom.label,
              held: { side: "for", wei: 1n },
            }),
          ]
        : [],
    );
    for (const stage of ["upcoming", "live", "ended"] as const) {
      schedule.mockReturnValue(SCHEDULE[stage]);
      const { unmount } = render(
        <MemoryRouter initialEntries={[`/quests/${ID}`]}>
          <QuestPage id={ID} userAddress={PROPOSER} />
        </MemoryRouter>,
      );
      expect(panel().getByText("Your stake"), stage).toBeTruthy();
      expect(panel().getByRole("button", { name: /^Redeem now/ })).toBeTruthy();
      unmount();
    }
  });

  it("counts down to an upcoming quest", () => {
    open("upcoming");
    expect(headings()).toEqual(["Entries open in", "Activity"]);
    expect(screen.getByRole("timer")).toBeTruthy();
    expect(panel().getByText(/Opens in 3 days/)).toBeTruthy();
  });

  it("puts the vote first while the quest runs, from everyone's votes, with a way to submit", () => {
    open("live");
    expect(headings()).toEqual([
      "Entries",
      "Results so far",
      "Participation",
      "Activity",
    ]);
    expect(screen.getByTestId("stakes").textContent).toContain("global open");
    expect(
      screen
        .getByRole("link", { name: "Submit an entry" })
        .getAttribute("href"),
    ).toBe(`/quests/${ID}?new=entry&to=${ID}`);
    expect(panel().getByText(/4 days left/)).toBeTruthy();
    expect(panel().getByRole("progressbar")).toBeTruthy();
  });

  it("puts the results first once it has ended, then the ranking that decided them", () => {
    open("ended");
    expect(headings()).toEqual([
      "Results",
      "Entries",
      "Participation",
      "Activity",
    ]);
    const stakes = screen.getByTestId("stakes");
    expect(stakes.textContent).toContain("members closed");
    const [won, lost] = within(stakes).getAllByRole("listitem");
    expect(won.textContent).toContain("1st place");
    expect(lost.textContent).toContain("Not in the top three");
    expect(screen.queryByRole("link", { name: "Submit an entry" })).toBeNull();
    expect(screen.getByText(/2 of 12 members voted/)).toBeTruthy();
    expect(screen.getByText(/Counted at block 9595542/)).toBeTruthy();
  });

  it("turns to its results by itself, on a page left open as it ends", () => {
    vi.useFakeTimers();
    open("live");
    expect(headings()).toContain("Results so far");
    schedule.mockReturnValue(SCHEDULE.ended);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(headings()).toContain("Results");
    expect(screen.getByText(/Counted at block 9595542/)).toBeTruthy();
  });

  it.each([
    ["upcoming", "America/New_York", "2026-12-27T15:00:00Z", "Opens tomorrow"],
    ["ended", "Europe/Paris", "2027-01-04T12:00:00Z", "Ended yesterday"],
  ] as const)(
    "counts the days of an %s one in UTC, as it shows them, in %s",
    (stage, zone, now, words) => {
      process.env.TZ = zone;
      vi.useFakeTimers({ now: new Date(now) });
      schedule.mockReturnValue({
        stage,
        start: new Date("2026-12-28T00:00:00Z"),
        end: new Date("2027-01-03T23:59:59.999Z"),
        timeZone: "UTC",
      });
      render(
        <MemoryRouter initialEntries={[`/quests/${ID}`]}>
          <QuestPage id={ID} />
        </MemoryRouter>,
      );
      expect(panel().getByText(`${words} (UTC)`)).toBeTruthy();
    },
  );

  it("has its end in its activity, once it has ended", () => {
    const live = open("live");
    expect(screen.queryByText(/^the end of/)).toBeNull();
    live.unmount();
    open("ended");
    expect(
      screen.getByText("the end of Give actionable feedback"),
    ).toBeTruthy();
  });

  it("links to its sections, by the addresses the old tabs lead to", () => {
    open("ended");
    const nav = within(
      screen.getByRole("navigation", { name: "On this page" }),
    );
    const links = nav
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")?.split("#")[1]);
    expect(links).toEqual(["results", "entries", "participation", "activity"]);
    for (const id of links) expect(document.getElementById(id!)).toBeTruthy();
  });

  it("says when the votes at the close couldn't be read", () => {
    outcome.mockReturnValue({ ...outcome(), source: "live", block: null });
    open("ended");
    expect(screen.getByText(/Counted from current positions/)).toBeTruthy();
    expect(
      screen.getByText(/the entries stand by the members’ stakes/),
    ).toBeTruthy();
  });

  it("claims no vote while the members' votes are being read", () => {
    outcome.mockReturnValue({
      ...outcome(),
      isLoading: true,
      memberVoters: 0,
      memberCount: 0,
      standings: [],
    });
    open("ended");
    expect(screen.getByText("Reading the votes at the close…")).toBeTruthy();
    expect(screen.getByText(/Reading the members’ votes…/)).toBeTruthy();
    expect(screen.queryByText(/0 of 0/)).toBeNull();
  });

  it("invites the first entry", () => {
    entries.mockReturnValue([]);
    open("live");
    expect(screen.getByText("No entry yet")).toBeTruthy();
  });

  it("tells an address that leads nowhere from a quest that couldn't be read", () => {
    read.mockReturnValue({
      atom: null,
      isLoading: false,
      error: new Error("Invalid quest id"),
    });
    const { unmount } = open("ended", "0x1c");
    expect(screen.getByText("No quest at this address")).toBeTruthy();
    unmount();
    open("ended");
    expect(screen.getByText("This page couldn’t be loaded")).toBeTruthy();
  });
});

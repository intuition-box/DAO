import { MemoryRouter } from "react-router";

import type { GetTriplesWithPositionsData } from "@intuition-box/core/intuition/queries";
import type { Standing } from "@intuition-box/core/quests/score-standings";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { daoClaim } from "@/test/dao-claims";

import { QuestEntries } from "./quest-entries";

const outcome = vi.fn<() => object>();
vi.mock("./use-quest-outcome", () => ({ useQuestOutcome: () => outcome() }));
vi.mock("./use-member-names", () => ({
  useMemberNames: () => (a: string) => a,
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: false }),
}));
vi.mock("@/delegation/carried-voices", () => ({ CarriedVoices: () => null }));
vi.mock("@/voting/stake-distribution", () => ({
  StakeDistribution: ({
    triplesData,
    ranking,
    renderBeside,
    renderExtra,
  }: {
    triplesData?: {
      triples: { term_id: string; subject: { label: string } }[];
    };
    ranking?: { key: string };
    renderBeside?: (id: string) => React.ReactNode;
    renderExtra?: (id: string) => React.ReactNode;
  }) => (
    <ul aria-label={`by ${ranking?.key}`}>
      {triplesData?.triples.map((t) => (
        <li key={t.term_id}>
          {t.subject.label} {renderBeside?.(t.term_id)}
          {renderExtra?.(t.term_id)}
        </li>
      ))}
    </ul>
  ),
}));

const entries = {
  triples: [
    daoClaim({ id: "0xa", name: "Copy confuses newcomers", for: 6n }),
    daoClaim({ id: "0xb", name: "No filter by skill", for: 7n }),
  ],
  // only the claims are read
} as GetTriplesWithPositionsData;

/** The votes at the close: the first entry has them all. */
const READ = {
  source: "snapshot",
  standings: [
    { tripleId: "0xac", label: "Copy confuses newcomers", split: 1, net: 2 },
    { tripleId: "0xbc", label: "No filter by skill", split: 0, net: 0 },
  ] as Standing[],
  votes: { byEntry: new Map() },
  memberVoters: 2,
  isLoading: false,
  error: null,
};
/** Neither the votes at the close nor the current ones answered. */
const UNREAD = {
  ...READ,
  source: "live",
  standings: [],
  memberVoters: 0,
  error: new Error("Failed to fetch"),
};

const page = (isClosed: boolean, query = "") => (
  <MemoryRouter initialEntries={[`/quests/0x1c${query}`]}>
    <QuestEntries
      questId="0x1c"
      entries={entries}
      end={new Date("2026-12-13T23:59:59Z")}
      reward={null}
      isClosed={isClosed}
    />
  </MemoryRouter>
);
const unread = () => screen.queryByText(/votes couldn’t be counted yet/);

beforeEach(() => {
  outcome.mockReturnValue(UNREAD);
});

describe("The entries when the members' votes can't be read", () => {
  it("says so once the quest has ended, and nothing of who won", () => {
    render(page(true));
    expect(unread()).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryByText("Not in the top three")).toBeNull();
    expect(screen.queryByText("No member staked on this entry.")).toBeNull();
  });

  it("still shows an ended quest's entries by everyone's stakes, with no place", () => {
    render(page(true, "?view=global"));
    expect(screen.getByRole("list", { name: "by global" })).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByText("Not in the top three")).toBeNull();
    expect(unread()).toBeNull();
  });

  it("gives the places as soon as they can be read", () => {
    const { rerender } = render(page(true));
    outcome.mockReturnValue(READ);
    rerender(page(true));
    expect(unread()).toBeNull();
    const [won, lost] = screen.getAllByRole("listitem");
    expect(won.textContent).toContain("1st place");
    expect(lost.textContent).toContain("Not in the top three");
  });

  it("keeps the vote being set while the quest runs, and says so too", () => {
    render(page(false, "?view=members"));
    expect(unread()).toBeTruthy();
    expect(screen.getByRole("list", { name: "by members" })).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});

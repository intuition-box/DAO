import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WeekTile } from "./dao-tiles";
import { BackedTile, PeopleTile, VoiceTile } from "./you-tiles";

const ME = "0x00000000000000000000000000000000000000Aa";
const given = vi.fn<() => object | undefined>();
const carried = vi.fn<() => object | undefined>();
const stakes = vi.fn<() => number>();
const elsewhere = vi.fn<() => undefined>();
vi.mock("./use-network", () => ({
  useWorth: () => ({ data: { assets: 10n ** 18n, stakes: stakes() } }),
  usePulse: () => ({}),
  useStakesOf: () => ({ data: [], isLoading: false, error: null }),
}));
vi.mock("./use-scenes", () => ({
  useVouchers: () => ({
    people: [{ address: ME }],
    isLoading: false,
    hasError: false,
  }),
}));
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [] }),
}));
vi.mock("@/quests/use-quests-elsewhere", () => ({
  useQuestElsewhere: () => elsewhere(),
}));
vi.mock("@/delegation/use-my-delegations", () => ({
  useMyDelegations: () => ({ data: given() }),
}));
vi.mock("@/delegation/use-carried-voices", () => ({
  useCarriedVoices: () => ({ data: carried() }),
}));

beforeEach(() => {
  given.mockReturnValue(undefined);
  carried.mockReturnValue(undefined);
});

describe("Your voice", () => {
  const open = () =>
    render(
      <MemoryRouter>
        <VoiceTile />
      </MemoryRouter>,
    ).container;

  it("says who votes when one doesn’t, and whom one votes for", () => {
    given.mockReturnValue({
      kind: "found",
      delegations: [{}, {}],
      totalPerQuest: 5n * 10n ** 18n,
    });
    carried.mockReturnValue({ kind: "found", voices: [{}] });
    const { textContent } = open();
    expect(textContent).toContain(
      "2delegates vote for you when you don’t, up to 5 tTRUST a quest",
    );
    expect(textContent).toContain("1voice you carry");
  });

  it("is there for a voice one carries, with no delegate of one’s own", () => {
    carried.mockReturnValue({ kind: "found", voices: [{}, {}] });
    const { textContent } = open();
    expect(textContent).toContain("nobody votes for you when you don’t");
    expect(textContent).toContain("2voices you carry");
  });

  it("leaves its place where there is neither", () => {
    given.mockReturnValue({ kind: "predicate-missing" });
    expect(open().textContent).toBe("");
  });
});

describe("What is yours", () => {
  const read = (tile: ReactNode) =>
    render(<MemoryRouter>{tile}</MemoryRouter>).container.textContent;

  it("counts one stake as one", () => {
    stakes.mockReturnValue(1);
    expect(read(<BackedTile me={ME} />)).toContain(
      "On 1 atom or claim across Intuition",
    );
    stakes.mockReturnValue(243);
    expect(read(<BackedTile me={ME} />)).toContain(
      "On 243 atoms and claims across Intuition",
    );
  });

  it("says so when those who vouch for one never staked", () => {
    const words = read(<PeopleTile me={ME} />);
    expect(words).toContain("1 vouches for you");
    expect(words).toContain("None of them has staked on anything lately.");
  });
});

describe("This week’s quest", () => {
  const nothing = { voted: 0, members: 6, isLoading: false };
  it("asks the other network only once it knows no quest runs here", () => {
    const { rerender } = render(
      <MemoryRouter>
        <WeekTile {...nothing} isLoading hasError={false} />
      </MemoryRouter>,
    );
    rerender(
      <MemoryRouter>
        <WeekTile {...nothing} hasError />
      </MemoryRouter>,
    );
    expect(screen.getByText("The quests couldn’t be read.")).toBeTruthy();
    expect(elsewhere).not.toHaveBeenCalled();
    rerender(
      <MemoryRouter>
        <WeekTile {...nothing} hasError={false} />
      </MemoryRouter>,
    );
    expect(screen.getByText("No quest is under way.")).toBeTruthy();
    expect(elsewhere).toHaveBeenCalled();
  });
});

import type { GetTriplesWithPositionsData } from "@intuition-box/core/intuition/queries";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { daoClaim } from "@/test/dao-claims";

import { StakeDistribution } from "./stake-distribution";
import { SubjectDescription } from "./subject-description";

vi.mock("@/intuition/multivault", () => ({
  useMultivault: () => ({ isPending: false }),
  useProtocolConfig: () => ({ data: { minDeposit: 10n ** 16n } }),
}));
vi.mock("@/intuition/indexer", () => ({
  refreshAfterTx: () => Promise.resolve(),
  readHeldAgain: () => Promise.resolve(),
}));
vi.mock("./use-held-check", () => ({ useHeldCheck: () => async () => {} }));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: true, login: () => {} }),
}));
vi.mock("@/quests/use-quests", () => ({ useQuestAtom: () => ({}) }));
vi.mock("./use-own-vote", () => ({ useOwnVote: () => ({}) }));
vi.mock("@/delegation/use-account-setup", () => ({
  useAccountSetup: () => ({ status: { kind: "loading" } }),
}));
vi.mock("@/delegation/use-manager-security", () => ({}));
vi.mock("@/delegation/account-setup", () => ({}));
vi.mock("@/delegation/manager-security", () => ({}));

const ME = "0x00000000000000000000000000000000000000Aa";
const NAME = "A guide to the graph";
const NOTE = "It says what was built, how to try it, and what is left to do.";
const MORE = `Show more about ${NAME}`;
const LESS = `Show less about ${NAME}`;

const standIn = globalThis.ResizeObserver;
/** What the browser does when the paragraph changes size. */
let resize: () => void;

/** The heights the browser gives, in px: the whole text's, and what shows of it. */
const measure = (whole: number, shown: number) => {
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(whole);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(shown);
};
const note = (description = NOTE) => (
  <SubjectDescription subject={NAME} description={description} />
);
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const isFolded = (text: string) =>
  screen.getByText(text).classList.contains("line-clamp-2");

beforeEach(() => {
  globalThis.ResizeObserver = class {
    report: () => void;
    constructor(callback: ResizeObserverCallback) {
      this.report = () => callback([], this);
    }
    observe() {
      resize = this.report;
      resize();
    }
    unobserve() {}
    disconnect() {}
  };
});
afterEach(() => {
  // the setup's stand-in can be replaced, not redefined
  globalThis.ResizeObserver = standIn;
  vi.restoreAllMocks();
});

describe("The description of an entry", () => {
  it("opens where its two lines cut it, and folds again", () => {
    measure(205, 46);
    render(note());
    expect(isFolded(NOTE)).toBe(true);
    expect(screen.getByText(NOTE).title).toBe(NOTE);
    press(MORE);
    expect(isFolded(NOTE)).toBe(false);
    expect(screen.getByText(NOTE).title).toBe("");
    press(LESS);
    expect(isFolded(NOTE)).toBe(true);
    expect(screen.getByText(NOTE).title).toBe(NOTE);
    expect(screen.getByRole("button", { name: MORE })).toBeTruthy();
  });

  it("opens from the card one votes on, and a card without one has no button", () => {
    measure(205, 46);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <StakeDistribution
          userAddress={ME}
          triplesData={
            {
              triples: [
                daoClaim({ id: "0xa", name: NAME, description: NOTE }),
                daoClaim({ id: "0xb", name: "Another entry" }),
              ],
              // only the claims are read
            } as GetTriplesWithPositionsData
          }
        />
      </QueryClientProvider>,
    );
    const buttons = screen.getAllByRole("button", { name: /^Show more/ });
    expect(buttons).toHaveLength(1);
    press(MORE);
    expect(isFolded(NOTE)).toBe(false);
  });

  it.each([
    [46, 46],
    // rounded apart
    [46, 45],
  ])("has no button when it fits, %i px high in %i", (whole, shown) => {
    measure(whole, shown);
    render(note());
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("loses its button once there is room for it all", () => {
    measure(205, 46);
    render(note());
    expect(screen.getByRole("button", { name: MORE })).toBeTruthy();
    measure(46, 46);
    act(() => resize());
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("stays open when another text takes its place", () => {
    measure(205, 46);
    const { rerender } = render(note());
    press(MORE);
    const other = "Another note, longer than two lines as well.";
    rerender(note(other));
    expect(isFolded(other)).toBe(false);
    expect(screen.getByRole("button", { name: LESS })).toBeTruthy();
  });
});

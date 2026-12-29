import { MemoryRouter, useLocation } from "react-router";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { QuestsPage } from "./quests-page";
import type { Quest } from "./use-quests";

const ETHER = 10n ** 18n;
const ME = "0x00000000000000000000000000000000000000Aa";
const OTHER = "0x00000000000000000000000000000000000000Bb";

const read =
  vi.fn<() => { quests: Quest[]; isLoading: boolean; error: null }>();
vi.mock("./use-quests", () => ({ useQuests: () => read() }));
// what the other network has is tested in quests-elsewhere.test.tsx
vi.mock("./use-quests-elsewhere", () => ({
  useQuestElsewhere: () => undefined,
}));

const claims = vi.fn<() => object[]>();
const stakesError = vi.fn<() => Error | null>();
vi.mock("./use-quest-triples", () => ({
  useQuestTriples: () => ({
    error: stakesError(),
    triplesData: { triples: claims() },
    loading: false,
  }),
}));
vi.mock("./ontology", () => ({
  useAtomIdByLabel: () => ({ data: "0xc", isLoading: false }),
}));
// the claims it is given, by quest: the staking itself has its own page
vi.mock("@/voting/stake-distribution", () => ({
  StakeDistribution: ({
    triplesData,
  }: {
    triplesData: { triples: { subject: { term_id: string } }[] };
  }) => (
    <p>Staking on {triplesData.triples.map((t) => t.subject.term_id).join()}</p>
  ),
}));

// a quest's page, which the peek shows, has its own tests too
vi.mock("./quest-page", () => ({
  QuestPage: ({ id }: { id: string }) => <p>The page of {id}</p>,
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: () => "zet.box" }),
}));

const quest = (id: string, change: Partial<Quest>): Quest => ({
  id,
  title: id,
  description: "",
  reward: "",
  startDate: "2026-12-01T00:00:00Z",
  endDate: "2026-12-07T00:00:00Z",
  stage: "proposed",
  createdAt: "2026-12-01T00:00:00Z",
  proposer: OTHER,
  ...change,
});

const claim = (id: string, pro: bigint, mine = false) => ({
  subject: { term_id: id },
  term: {
    vaults: [{ total_assets: (pro * ETHER).toString(), position_count: 1 }],
  },
  counter_term: { vaults: [{ total_assets: "1000000", position_count: 0 }] },
  positions: mine ? [{ shares: "5" }] : [],
  counter_positions: [],
});

const Address = () => <output>{useLocation().search}</output>;
const renderAt = (query = "", userAddress?: string) =>
  render(
    <MemoryRouter initialEntries={[`/quests${query}`]}>
      <QuestsPage userAddress={userAddress} />
      <Address />
    </MemoryRouter>,
  );

const headings = () =>
  screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const titles = () =>
  screen
    .getAllByRole("listitem")
    .map((li) => within(li).getByRole("link").textContent);
const address = () => screen.getByRole("status").textContent;

beforeEach(() => {
  stakesError.mockReturnValue(null);
  read.mockReturnValue({
    quests: [
      quest("Video", { proposer: ME }),
      quest("Starter kit", {}),
      quest("Feedback", { stage: "ended" }),
      quest("Map the graph", { stage: "live" }),
    ],
    isLoading: false,
    error: null,
  });
  claims.mockReturnValue([
    claim("Starter kit", 9n, true),
    claim("Video", 2n),
    claim("Feedback", 1n),
  ]);
});

describe("The quests", () => {
  it("shows every stage that has one, what runs now first, the proposals among them", () => {
    renderAt();
    expect(headings()).toEqual(["Live1", "Proposed2", "Ended1"]);
  });

  it("ranks the proposals by what they gathered and opens each on its page", () => {
    renderAt("?stage=proposed");
    expect(titles()[0]).toContain("Starter kit");
    expect(titles()[1]).toContain("Video");
    expect(
      screen.getByRole("link", { name: /Video/ }).getAttribute("href"),
    ).toBe("/quests/Video");
  });

  it("keeps the stage picked in the address", () => {
    renderAt();
    fireEvent.click(screen.getByRole("button", { name: "Ended" }));
    expect(address()).toBe("?stage=ended");
    expect(headings()).toEqual(["Ended1"]);
  });

  it("folds a stage", () => {
    renderAt("?stage=ended");
    fireEvent.click(screen.getByRole("button", { name: /Ended 1|Ended1/ }));
    expect(screen.queryByRole("link", { name: /Feedback/ })).toBeNull();
  });

  it("lays the stages out as a board, the empty ones too", () => {
    renderAt("?layout=board");
    expect(headings()).toEqual([
      "Proposed 2",
      "Upcoming 0",
      "Live 1",
      "Ended 1",
    ]);
    expect(screen.getByText("None right now.")).toBeTruthy();
  });

  it("shows what each quest asks for on cards, under its stage", () => {
    renderAt("?layout=cards");
    // no empty stage, which a board keeps for its columns
    expect(headings()).toEqual(["Live1", "Proposed2", "Ended1"]);
    expect(titles()).toHaveLength(4);
  });

  it("searches as one types, and offers to clear a search that finds nothing", () => {
    renderAt();
    const field = screen.getByRole("searchbox", { name: "Search quests" });
    fireEvent.change(field, { target: { value: "map" } });
    expect(headings()).toEqual(["Live1"]);
    fireEvent.change(field, { target: { value: "nothing like it" } });
    expect(screen.getByText("No quests match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the filters" }));
    expect(headings()).toHaveLength(3);
  });

  it("clears the filter and the stage with the search", () => {
    renderAt("?stage=ended&mine=backed&q=map", ME);
    fireEvent.click(screen.getByRole("button", { name: "Clear the filters" }));
    expect(headings()).toHaveLength(3);
  });

  it("offers the visitor's own once a wallet is connected", () => {
    const { unmount } = renderAt();
    expect(screen.queryByRole("combobox", { name: "Whose quests" })).toBeNull();
    unmount();
    renderAt("?mine=backed", ME);
    expect(
      screen.getByRole("combobox", { name: "Whose quests" }).textContent,
    ).toContain("Backed by me");
    expect(titles()).toHaveLength(1);
    expect(titles()[0]).toContain("Starter kit");
  });

  it("moves through the items with J and K, and not while one types", () => {
    renderAt("?stage=proposed");
    const [first, second] = [/Starter kit/, /Video/].map((name) =>
      screen.getByRole("link", { name }),
    );
    fireEvent.keyDown(document.body, { key: "j" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "j" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "k" });
    expect(document.activeElement).toBe(first);
    const field = screen.getByRole("searchbox");
    field.focus();
    fireEvent.keyDown(field, { key: "j" });
    expect(document.activeElement).toBe(field);
  });

  it("names who proposed each one", () => {
    renderAt("?stage=proposed");
    expect(screen.getAllByText("Proposed by zet.box")).toHaveLength(2);
  });

  it("peeks at a quest's page beside the list", async () => {
    renderAt("?stage=proposed");
    fireEvent.click(screen.getByRole("button", { name: "Peek at Video" }));
    const panel = screen.getByRole("complementary", { name: "Video" });
    expect(await within(panel).findByText("The page of Video")).toBeTruthy();
    expect(titles()).toHaveLength(2);
  });

  it("stakes on the proposals together, and only on them", () => {
    renderAt("?q=&stage=proposed");
    fireEvent.click(screen.getByRole("link", { name: "Stake on several" }));
    expect(screen.getByText("Staking on Starter kit,Video")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("link", { name: "Back to the proposals" }),
    );
    expect(address()).toContain("stage=proposed");
    expect(titles()).toHaveLength(2);
  });

  it("says so when the stakes can't be read, rather than show the plain list", () => {
    stakesError.mockReturnValue(new Error("offline"));
    renderAt("?stage=proposed&stake=several");
    expect(screen.getByText("The stakes couldn’t be loaded")).toBeTruthy();
  });

  it("says what an empty stage waits for, and offers the composer for a proposal", () => {
    read.mockReturnValue({
      quests: [quest("Feedback", { stage: "ended" })],
      isLoading: false,
      error: null,
    });
    const { unmount } = renderAt("?stage=live");
    expect(screen.getByText("No quest is live right now")).toBeTruthy();
    unmount();
    renderAt("?stage=proposed");
    expect(
      screen
        .getByRole("link", { name: "Propose a quest" })
        .getAttribute("href"),
    ).toBe("/quests?stage=proposed&new=quest");
  });
});

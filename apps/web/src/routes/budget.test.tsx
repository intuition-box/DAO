import { createRoutesStub } from "react-router";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { daoClaim } from "@/test/dao-claims";

import Budget, { loader } from "./budget";
import BudgetLine from "./budget-line";

type Claims = {
  data?: { triples: unknown[] };
  isLoading: boolean;
  error: unknown;
};
const claims = vi.fn<() => Claims>();

const getTreasury = vi.fn<() => Promise<object>>();

vi.mock("@/lib/auth.server", () => ({ getUser: vi.fn<() => null>() }));
vi.mock("@/treasury/treasury.server", () => ({
  getTreasury: () => getTreasury(),
}));
vi.mock("@/dao/dao-claims", () => ({ useDaoClaims: () => claims() }));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: () => "zet.box",
    imageOf: () => null,
  }),
}));
// what it is asked for: the activity reads the indexer, and is tested where it lives
vi.mock("@/activity/latest-activity", () => ({
  LatestActivity: ({ claimId }: { claimId: string }) => (
    <section>
      <h2>Activity</h2>
      <p>What happened on {claimId}</p>
    </section>
  ),
}));
// the staking reaches the wallet and the indexer; it is not under test here
vi.mock("@/voting/stake-distribution", () => ({
  StakeDistribution: ({
    triplesData,
  }: {
    triplesData: { triples: { subject: { label: string } }[] };
  }) => (
    <p>
      Staking on {triplesData.triples.map((t) => t.subject.label).join(", ")}
    </p>
  ),
}));

const LINES = {
  data: {
    triples: [
      daoClaim({ id: "0xa", name: "Community events", for: 10n }),
      daoClaim({
        id: "0xb",
        name: "Builders’ missions",
        for: 40n,
        against: 10n,
        description: "What a mission pays.",
      }),
    ],
  },
  isLoading: false,
  error: null,
};

const FLOWS = [
  { month: "2026-12", in: 0, out: 2_500 },
  { month: "2026-11", in: 10_000, out: 9_000 },
  { month: "2026-10", in: 0, out: 400 },
];

const renderBudget = (data: object = {}, at = "/budget") => {
  const Stub = createRoutesStub([
    {
      path: "/budget/:id",
      Component: BudgetLine,
      loader: ({ params }) => ({ id: params.id, userAddress: undefined }),
      HydrateFallback: () => null,
    },
    {
      path: "/budget",
      Component: Budget,
      loader: () => ({
        userAddress: undefined,
        flows: FLOWS,
        flowsSince: null,
        flowsRead: true,
        ...data,
      }),
      // the stub runs the loader before the first render, as a page load would
      HydrateFallback: () => null,
    },
  ]);
  return render(<Stub initialEntries={[at]} />);
};

beforeEach(() => {
  claims.mockReturnValue({
    data: { triples: [] },
    isLoading: false,
    error: null,
  });
});

describe("Budget", () => {
  it("shows the split in force and the part members already decide", async () => {
    renderBudget();
    expect(await screen.findByText("Core contributors")).toBeTruthy();
    expect(screen.getByText("$6,000")).toBeTruthy();
    expect(screen.getByText("Grants, bounties and missions")).toBeTruthy();
    expect(screen.getByText("$4,000")).toBeTruthy();
    expect(
      screen.getByText("Members already decide about $1,000 of it."),
    ).toBeTruthy();
  });

  it("lists what the Safes received and paid each month, against the budget", async () => {
    renderBudget();
    const row = (await screen.findByText("November 2026")).closest("tr")!;
    expect(within(row).getByText("$10,000")).toBeTruthy();
    expect(within(row).getByText("$9,000")).toBeTruthy();
    expect(within(row).getByText("90%")).toBeTruthy();
  });

  it("leaves out the months the Safes’ history only covers in part", async () => {
    renderBudget({ flowsSince: "2026-11-14T10:00:00.000Z" });
    expect(await screen.findByText("December 2026")).toBeTruthy();
    expect(screen.queryByText("November 2026")).toBeNull();
    expect(screen.queryByText("October 2026")).toBeNull();
  });

  it("doesn't take a Safe that could not be read for one with no transfer", async () => {
    const load = () =>
      // the request is all this loader reads
      loader({ request: new Request("http://x/budget") } as Parameters<
        typeof loader
      >[0]);
    getTreasury.mockResolvedValue({
      flows: [],
      transfersSince: null,
      hasFlows: false,
    });
    expect(await load()).toMatchObject({ flowsRead: false });
    getTreasury.mockResolvedValue({
      flows: FLOWS,
      transfersSince: null,
      hasFlows: true,
    });
    expect(await load()).toMatchObject({ flows: FLOWS, flowsRead: true });
  });

  it("says so when the Safes could not be read, and still shows the rest", async () => {
    renderBudget({ flows: [], flowsRead: false });
    expect(
      await screen.findByText(/The Safes couldn’t be read just now/),
    ).toBeTruthy();
    expect(screen.getByText("Core contributors")).toBeTruthy();
  });

  it("invites the first budget line, in the composer over this page", async () => {
    renderBudget();
    expect(await screen.findByText("No budget line proposed yet")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Propose a budget line" })
        .getAttribute("href"),
    ).toBe("/budget?new=budget");
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("says on each line the part of the budget its support asks for, the most supported first", async () => {
    claims.mockReturnValue(LINES);
    renderBudget();
    const missions = await screen.findByRole("link", {
      name: /Builders’ missions/,
    });
    const events = screen.getByRole("link", { name: /Community events/ });
    // 30 of 40, then 10 of 40
    expect(missions.textContent).toContain("$7,500 a month, 75%");
    expect(events.textContent).toContain("$2,500 a month, 25%");
    expect(missions.getAttribute("href")).toBe("/budget/0xb");
    expect(
      missions.compareDocumentPosition(events) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("stakes on several lines, below the rest of the page", async () => {
    claims.mockReturnValue(LINES);
    renderBudget();
    const link = await screen.findByRole("link", { name: "Stake on several" });
    expect(link.getAttribute("href")).toBe(
      "/budget?stage=proposed&stake=several#view",
    );
    fireEvent.click(link);
    expect(
      await screen.findByText(
        "Staking on Community events, Builders’ missions",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Core contributors")).toBeTruthy();
  });

  it("gives a line its page, with what it asks for", async () => {
    claims.mockReturnValue(LINES);
    renderBudget({}, "/budget/0xb");
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Builders’ missions",
      }),
    ).toBeTruthy();
    const panel = screen.getByRole("complementary", { name: "Properties" });
    expect(panel.textContent).toContain("$7,500 a month, 75%");
    expect(screen.getByText("Staking on Builders’ missions")).toBeTruthy();
    expect(screen.getByText("What happened on 0xbc")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /See every line/ }).getAttribute("href"),
    ).toBe("/budget#view");
  });
});

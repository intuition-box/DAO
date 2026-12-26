import { createRoutesStub, useLocation } from "react-router";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { daoClaim, daoStandings } from "@/test/dao-claims";

import Value from "./value";
import Values from "./values";

type Claims = {
  data?: { triples: unknown[] };
  isLoading: boolean;
  error: unknown;
};
const claims = vi.fn<() => Claims>();
const standings = vi.fn<() => object>();

vi.mock("@/lib/auth.server", () => ({ getUser: vi.fn<() => null>() }));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: false }),
}));
vi.mock("@/dao/dao-claims", () => ({
  useDaoClaims: () => claims(),
  useDaoStandings: () => standings(),
}));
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
// what it is given: the staking reaches the wallet, and is tested where it lives
vi.mock("@/voting/stake-distribution", () => ({
  StakeDistribution: ({
    triplesData,
    ranking,
  }: {
    triplesData: { triples: { subject: { label: string } }[] };
    ranking?: { key: string; preset?: Record<string, number> };
  }) => (
    <p>
      Staking on {triplesData.triples.map((t) => t.subject.label).join(", ")}
      {ranking && ` from ${ranking.key} ${JSON.stringify(ranking.preset)}`}
    </p>
  ),
}));

const Address = () => <output>{useLocation().search}</output>;
const Stub = createRoutesStub([
  {
    path: "/values",
    Component: (props: object) => (
      <>
        {/* the stub gives the props a route gets */}
        <Values {...(props as Parameters<typeof Values>[0])} />
        <Address />
      </>
    ),
    loader: () => ({ userAddress: undefined }),
    // the stub runs the loader before the first render, as a page load would
    HydrateFallback: () => null,
  },
  {
    path: "/values/:id",
    Component: Value,
    loader: ({ params }) => ({ id: params.id, userAddress: undefined }),
    HydrateFallback: () => null,
  },
]);
const open = (at: string) => render(<Stub initialEntries={[at]} />);
const titles = () =>
  screen
    .getAllByRole("listitem")
    .map((li) => within(li).getByRole("link").getAttribute("href"));

beforeEach(() => {
  claims.mockReturnValue({
    data: {
      triples: [
        daoClaim({
          id: "0xa",
          name: "Open by default",
          for: 9n,
          description: "We publish what we decide.",
        }),
        daoClaim({ id: "0xb", name: "Ship small", for: 2n, against: 1n }),
        daoClaim({
          id: "0xc",
          name: "Open door",
          for: 1n,
          createdAt: "2026-12-14T00:00:00Z",
        }),
      ],
    },
    isLoading: false,
    error: null,
  });
  standings.mockReturnValue(
    daoStandings([
      { id: "0xa", net: 0.5 },
      { id: "0xb", net: 1.5, membersFor: 2 },
      { id: "0xc", net: -0.2, membersFor: 0, membersAgainst: 1 },
    ]),
  );
});

describe("The values", () => {
  it("lists them by support, each with what it means and the members' vote, and opens each on its page", async () => {
    open("/values");
    const row = await screen.findByRole("link", { name: /Open by default/ });
    // between two with the same support, the newest first
    expect(titles()).toEqual(["/values/0xa", "/values/0xc", "/values/0xb"]);
    expect(within(row).getByText("We publish what we decide.")).toBeTruthy();
    expect(within(row).getByText("9 FOR")).toBeTruthy();
    // half a vote between two members who voted
    expect(within(row).getByText("25%")).toBeTruthy();
    expect(
      within(row).getByTitle(/on average\. 2 of 4 members voted\./),
    ).toBeTruthy();
  });

  it("orders them by the members' vote when asked", async () => {
    open("/values?order=members");
    await screen.findByRole("link", { name: /Ship small/ });
    expect(titles()).toEqual(["/values/0xb", "/values/0xa", "/values/0xc"]);
  });

  it("offers no stage to pick, as they all have the same one", async () => {
    open("/values");
    expect(await screen.findByRole("searchbox")).toBeTruthy();
    expect(screen.queryByRole("group", { name: /Stage/ })).toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: /Proposed/ }).textContent,
    ).toBe("Proposed3");
  });

  it("stakes on them together, from everyone's stakes or from the members' vote", async () => {
    open("/values");
    fireEvent.click(
      await screen.findByRole("link", { name: "Stake on several" }),
    );
    expect(await screen.findByText(/Staking on .* from global/)).toBeTruthy();
    expect(screen.getByText(/Everyone’s stakes\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Back to the values" }));
    expect(await screen.findByRole("searchbox")).toBeTruthy();
  });

  it("fills the sliders with the members' vote, and leaves the perspective behind on the way back", async () => {
    open("/values?stage=proposed&stake=several&view=members");
    expect(
      await screen.findByText(/from members {"0xac":25,"0xbc":75,"0xcc":-10}/),
    ).toBeTruthy();
    expect(
      screen.getByText(/2 of 4 members voted, one vote each\./),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Back to the values" }));
    await screen.findByRole("searchbox");
    expect(screen.getByRole("status").textContent).toBe("?stage=proposed");
  });

  it("invites the first value, in the composer over this page, with nothing to search", async () => {
    claims.mockReturnValue({
      data: { triples: [] },
      isLoading: false,
      error: null,
    });
    open("/values");
    expect(await screen.findByText("No value proposed yet")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Propose a value" })
        .getAttribute("href"),
    ).toBe("/values?new=value");
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("says so when they can't be read", async () => {
    claims.mockReturnValue({ isLoading: false, error: new Error("down") });
    open("/values");
    expect(await screen.findByText("Values couldn’t be loaded")).toBeTruthy();
  });

  it("leaves the members' vote out until one votes", async () => {
    standings.mockReturnValue(daoStandings([], { memberVoters: 0 }));
    open("/values");
    const row = await screen.findByRole("link", { name: /Open by default/ });
    expect(row.textContent).not.toContain("Members");
    expect(within(row).getByText("9 FOR")).toBeTruthy();
  });

  it("keeps the list when only the members' vote can't be read", async () => {
    standings.mockReturnValue({
      ...daoStandings([]),
      error: new Error("down"),
    });
    open("/values");
    expect(await screen.findAllByText("unknown")).toHaveLength(3);
  });
});

describe("One value", () => {
  it("says what it means, where it stands and who proposed it, and takes a stake on it alone", async () => {
    open("/values/0xb");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Ship small" }),
    ).toBeTruthy();
    const panel = screen.getByRole("complementary", { name: "Properties" });
    expect(within(panel).getByText("Proposed")).toBeTruthy();
    expect(within(panel).getByText("2 FOR, 1 AGAINST")).toBeTruthy();
    expect(within(panel).getByText("From 2 accounts")).toBeTruthy();
    expect(within(panel).getByText("75% of a vote")).toBeTruthy();
    expect(within(panel).getByText("2 members FOR")).toBeTruthy();
    expect(within(panel).getByText("2 of 4 voted on the values")).toBeTruthy();
    expect(
      within(panel).getByRole("link", { name: "zet.box" }).getAttribute("href"),
    ).toBe("/members/0x00000000000000000000000000000000000000bB");
    expect(screen.getByText("Staking on Ship small")).toBeTruthy();
    // its own claim's, not every value's
    expect(screen.getByText("What happened on 0xbc")).toBeTruthy();
  });

  it("says so when no value has this address", async () => {
    open("/values/0xzz");
    expect(await screen.findByText("No value at this address")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "See every value" })
        .getAttribute("href"),
    ).toBe("/values");
  });
});

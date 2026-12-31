import { createRoutesStub } from "react-router";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { getAddress, type Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearDraft } from "@/components/composer-draft";

import Member, { ErrorBoundary, loader } from "./member";
import Members from "./members";

const M1 = getAddress("0xa0a0000000000000000000000000000000000001");
const M2 = getAddress("0xb0b0000000000000000000000000000000000002");
const NOMINEE = getAddress("0xc0c0000000000000000000000000000000000003");
const STRANGER = getAddress("0xd0d0000000000000000000000000000000000004");
const NOBODY = { accounts: [], members: [] };
const NAMES: Record<string, string> = { [M1]: "one.box", [M2]: "two.box" };

vi.mock("@/lib/auth.server", () => ({
  getUser: vi.fn<() => Promise<null>>(() => Promise.resolve(null)),
}));
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [M1, M2], isLoading: false, error: null }),
}));
const claimOf = (account: Address, creator = M1) => ({
  term_id: `claim-${account}`,
  created_at: "2026-12-05T12:00:00Z",
  creator_id: creator,
  subject: { data: account },
  term: { vaults: [] },
  counter_term: { vaults: [] },
  positions: [],
  counter_positions: [],
});
const claims = vi.fn<() => object>();
vi.mock("@/members/members", () => ({ useMembershipClaims: () => claims() }));
vi.mock("@/activity/latest-activity", () => ({
  LatestActivity: ({
    account,
    claimId,
  }: {
    account: string;
    claimId?: string;
  }) => (
    <section>
      <h2>Activity</h2>
      <p>What {account} did</p>
      <p>What was done on {claimId ?? "no claim"}</p>
    </section>
  ),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: (a: string) => NAMES[a] ?? a,
    imageOf: (): string | null => null,
    hasName: (a: string) => a in NAMES,
    isLoading: false,
  }),
}));
// the claims it is given, by account: staking is tested where it lives
vi.mock("@/voting/stake-distribution", () => ({
  StakeDistribution: ({
    triplesData,
  }: {
    triplesData: { triples: { subject: { data: string } }[] };
  }) => (
    <p>Staking on {triplesData.triples.map((t) => t.subject.data).join()}</p>
  ),
}));
vi.mock("@/members/use-people", () => ({
  usePeople: () => ({
    memberCount: 2,
    isLoading: false,
    named: (a: Address) => a in NAMES,
    imageOf: (): string | null => null,
    of: (account: Address) => ({
      account,
      image: null,
      name: NAMES[account] ?? `${account.slice(0, 6)}…${account.slice(-4)}`,
      member: account in NAMES,
      quests: account === M1 ? 4 : 0,
      reputation: {
        carried: { voices: 0, members: 0 },
        atlas: {
          trust: { accounts: [M2], members: [M2] },
          collaborates: NOBODY,
          follow: NOBODY,
          interacted: NOBODY,
          skills: [
            {
              label: "Governance",
              for: { accounts: [M2], members: [M2] },
              against: NOBODY,
              claimed: false,
            },
          ],
          tools: [],
        },
        names: {},
      },
    }),
  }),
}));

const Stub = createRoutesStub([
  {
    path: "/members",
    Component: Members,
    loader: () => ({ userAddress: undefined }),
    // the stub runs the loader before the first render, as a page load would
    HydrateFallback: () => null,
  },
  {
    path: "/members/:address",
    Component: Member,
    // the stub gives the request and the params, all this loader reads
    loader: (args) => loader(args as Parameters<typeof loader>[0]),
    ErrorBoundary,
    HydrateFallback: () => null,
  },
]);
const open = (at: string) => render(<Stub initialEntries={[at]} />);

/** The page's parts, in the order they come. */
const parts = () =>
  screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);

beforeEach(() => {
  clearDraft(["account"]);
  claims.mockReturnValue({
    data: { triples: [claimOf(M1), claimOf(M2), claimOf(NOMINEE)] },
    isLoading: false,
    error: null,
  });
});

describe("Members, on the view", () => {
  it("lists the members, then the people nominated, each with what their card leads with (ADR 0143)", async () => {
    open("/members");
    const row = await screen.findByRole("link", { name: /one\.box/ });
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Members2", "Nominated1"]);
    expect(within(row).getByText("Trusted by 1")).toBeTruthy();
    expect(within(row).getByText("Voted on 4 quests")).toBeTruthy();
    expect(within(row).getByText("Governance")).toBeTruthy();
    expect(row.getAttribute("href")).toBe(`/members/${M1}`);
  });

  it("says more of them on a card, each thing once", async () => {
    open("/members?layout=cards");
    const card = await screen.findByRole("link", { name: /one\.box/ });
    // their address, which tells them from another of the same name
    expect(
      within(card).getByText(`${M1.slice(0, 6)}…${M1.slice(-4)}`),
    ).toBeTruthy();
    expect(within(card).getAllByText(/^Trusted by 1/)).toHaveLength(1);
    expect(within(card).getAllByText("Governance")).toHaveLength(1);
    expect(within(card).getByText("Voted on 4 quests")).toBeTruthy();
    // someone without a name is their address already
    const nominee = screen.getByRole("link", { name: /0xC0c0/i });
    expect(within(nominee).getAllByText(/0xC0c0/i)).toHaveLength(1);
  });

  it("offers to nominate someone in the composer, over this page", async () => {
    open("/members");
    const link = await screen.findByRole("link", { name: "nominate someone" });
    expect(link.getAttribute("href")).toBe("/members?new=member");
  });

  it("stakes on the members together, and only on them", async () => {
    open("/members?stage=live&stake=several");
    expect(await screen.findByText(`Staking on ${M1},${M2}`)).toBeTruthy();
  });

  it("shows everyone for a stage people don't go through", async () => {
    open("/members?stage=upcoming");
    expect(await screen.findByRole("link", { name: /two\.box/ })).toBeTruthy();
  });
});

describe("One person", () => {
  it("opens on who a member is, and ends with the stakes on their membership alone", async () => {
    open(`/members/${M1.toLowerCase()}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "one.box" }),
    ).toBeTruthy();
    expect(parts()).toEqual([
      "What others say",
      "Activity",
      "Should they stay a member?",
    ]);
    expect(screen.getByText("Member")).toBeTruthy();
    expect(screen.getByText("Voted on 4")).toBeTruthy();
    // what they did, and what was done about their membership
    expect(screen.getByText(`What ${M1} did`)).toBeTruthy();
    expect(screen.getByText(`What was done on claim-${M1}`)).toBeTruthy();
    expect(screen.getByText(`Staking on ${M1}`)).toBeTruthy();
  });

  it("asks the question first of someone nominated, and says by whom", async () => {
    open(`/members/${NOMINEE}`);
    expect(await screen.findByText("Nominated")).toBeTruthy();
    expect(parts()).toEqual([
      "Should they be a member?",
      "What others say",
      "Activity",
    ]);
    const nominator = screen.getAllByRole("link", { name: "one.box" })[0];
    expect(nominator.getAttribute("href")).toBe(`/members/${M1}`);
    expect(screen.getByText("Dec 5, 2026")).toBeTruthy();
  });

  it("says when someone nominated themselves", async () => {
    claims.mockReturnValue({
      data: { triples: [claimOf(NOMINEE, NOMINEE)] },
      isLoading: false,
      error: null,
    });
    open(`/members/${NOMINEE}`);
    expect(await screen.findByText("Themselves")).toBeTruthy();
  });

  it("doesn't take claims it couldn't read for no nomination", async () => {
    claims.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("Too many requests"),
    });
    open(`/members/${STRANGER}`);
    expect(
      await screen.findByText(/The stakes couldn’t be loaded/),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Nominate them" })).toBeNull();
  });

  it("opens the composer with someone nobody nominated yet", async () => {
    open(`/members/${STRANGER}`);
    const link = await screen.findByRole("link", { name: "Nominate them" });
    expect(parts()).toEqual(["What others say", "Activity"]);
    expect(screen.getByText("What was done on no claim")).toBeTruthy();
    expect(link.getAttribute("href")).toBe(`/members/${STRANGER}?new=member`);
    fireEvent.click(link);
    expect(localStorage.getItem("quest:composer:draft")).toContain(STRANGER);
  });

  it("says so when the address is not one", async () => {
    // the error is logged by the router, as it should be
    vi.spyOn(console, "error").mockImplementation(() => {});
    open("/members/zet.box");
    expect(await screen.findByText("No one at this address")).toBeTruthy();
    vi.restoreAllMocks();
  });
});

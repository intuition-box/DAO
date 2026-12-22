import { MemoryRouter } from "react-router";

import type { GetTriplesWithPositionsData } from "@intuition-box/core/intuition/queries";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { daoClaim, type ClaimFixture } from "@/test/dao-claims";

import { StakeOnOne } from "./stake-on-one";

const ETHER = 10n ** 18n;
const ME = "0x00000000000000000000000000000000000000Aa";

type Batch = (lines: object[]) => Promise<{ hash: string }>;
const depositBatch = vi.fn<Batch>();
const redeemBatch = vi.fn<Batch>();
const login = vi.fn<() => void>();
const auth = vi.fn<() => { authenticated: boolean; login: () => void }>();

vi.mock("@/intuition/multivault", () => ({
  useMultivault: () => ({ depositBatch, redeemBatch, isPending: false }),
  useProtocolConfig: () => ({ data: { minDeposit: 10n ** 15n } }),
}));
vi.mock("@/intuition/indexer", () => ({
  refreshAfterTx: () => Promise.resolve(),
  readHeldAgain: () => Promise.resolve(),
}));
vi.mock("./use-held-check", () => ({ useHeldCheck: () => async () => {} }));
vi.mock("@/lib/use-auth", () => ({ useAuth: () => auth() }));
// a quest's vote goes through the browser key; one claim goes through the wallet
vi.mock("@/quests/use-quests", () => ({ useQuestAtom: () => ({}) }));
vi.mock("./use-own-vote", () => ({ useOwnVote: () => ({}) }));
vi.mock("@/delegation/use-account-setup", () => ({
  useAccountSetup: () => ({ status: { kind: "loading" } }),
}));
vi.mock("@/delegation/use-manager-security", () => ({}));
vi.mock("@/delegation/account-setup", () => ({}));
vi.mock("@/delegation/manager-security", () => ({}));

const client = new QueryClient();
const page = (change: Partial<ClaimFixture>, userAddress?: string) => {
  // only the claims are read
  const claims = {
    triples: [
      daoClaim({ id: "0xa", name: "Open by default", for: 9n, ...change }),
    ],
  } as GetTriplesWithPositionsData;
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <StakeOnOne
          title="Should Intuition Box hold this value?"
          intro="Stake FOR if you think so, AGAINST if not."
          claims={claims}
          isLoading={false}
          missing="No claim"
          compare={{ href: "/values", label: "See every value" }}
          userAddress={userAddress}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
};
const open = (change: Partial<ClaimFixture> = {}) => render(page(change, ME));

const pick = (side: "FOR" | "AGAINST") =>
  fireEvent.click(screen.getByRole("radio", { name: side }));
const type = (amount: string) =>
  fireEvent.change(screen.getByLabelText(/Your stake/), {
    target: { value: amount },
  });
/** The form's own button, by what it says. */
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });

beforeEach(() => {
  depositBatch.mockReset().mockResolvedValue({ hash: "0xd" });
  redeemBatch.mockReset().mockResolvedValue({ hash: "0xe" });
  login.mockReset();
  auth.mockReturnValue({ authenticated: true, login });
});

describe("Staking on one item", () => {
  it("shows what each side holds, and picks none for the visitor", () => {
    open();
    expect(screen.getByText("9 tTRUST from 1 account")).toBeTruthy();
    expect(screen.getByText("Nobody yet")).toBeTruthy();
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(button("Pick a side").disabled).toBe(true);
  });

  it("picks a side from anywhere on its card", () => {
    open();
    fireEvent.click(screen.getByText("Nobody yet"));
    expect(
      screen.getByRole("radio", { name: "AGAINST", checked: true }),
    ).toBeTruthy();
    expect(button("Stake 0.01 tTRUST AGAINST").disabled).toBe(false);
  });

  it("stakes the amount on the side picked", async () => {
    open();
    pick("AGAINST");
    type("0.5");
    fireEvent.click(button("Stake 0.5 tTRUST AGAINST"));
    await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(1));
    expect(depositBatch.mock.calls[0][0]).toEqual([
      { termId: "0xacc", assets: ETHER / 2n },
    ]);
    expect(redeemBatch).not.toHaveBeenCalled();
  });

  it("starts from the stake held, and adds only the difference", async () => {
    open({ held: { side: "for", wei: 2n * ETHER } });
    expect(
      screen.getByRole("radio", { name: "FOR", checked: true }),
    ).toBeTruthy();
    expect(screen.getByText("2 tTRUST")).toBeTruthy();
    expect(button("No change to make").disabled).toBe(true);
    type("5");
    fireEvent.click(button("Add 3 tTRUST FOR"));
    await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(1));
    expect(depositBatch.mock.calls[0][0]).toEqual([
      { termId: "0xac", assets: 3n * ETHER },
    ]);
  });

  it("withdraws what a lower amount leaves over", async () => {
    open({ held: { side: "for", wei: 4n * ETHER } });
    type("1");
    fireEvent.click(button("Withdraw 3 tTRUST"));
    await waitFor(() => expect(redeemBatch).toHaveBeenCalledTimes(1));
    expect(redeemBatch.mock.calls[0][0]).toEqual([
      { termId: "0xac", shares: 3n * ETHER },
    ]);
    expect(depositBatch).not.toHaveBeenCalled();
  });

  it("says how much it withdraws, so an amount typed by mistake shows before it is sent", () => {
    open({ held: { side: "for", wei: 2000n * ETHER } });
    // meant as fifteen hundred, read as one and a half
    type("1,500");
    expect(screen.getByLabelText<HTMLInputElement>(/Your stake/).value).toBe(
      "1.500",
    );
    expect(button("Withdraw 1998.5 tTRUST").disabled).toBe(false);
  });

  it("switches sides by withdrawing the whole stake first", async () => {
    open({ held: { side: "for", wei: 2n * ETHER } });
    pick("AGAINST");
    expect(
      screen.getByText(/withdraw 2 tTRUST FOR, then stake 2 tTRUST AGAINST/),
    ).toBeTruthy();
    fireEvent.click(button("Switch to AGAINST"));
    await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(1));
    expect(redeemBatch.mock.calls[0][0]).toEqual([
      { termId: "0xac", shares: "max" },
    ]);
    expect(depositBatch.mock.calls[0][0]).toEqual([
      { termId: "0xacc", assets: 2n * ETHER },
    ]);
  });

  it.each(["", "0", ".", "0.0001"])(
    "never takes the amount “%s” for a withdrawal of the stake held",
    (amount) => {
      open({ held: { side: "for", wei: 2n * ETHER } });
      pick("AGAINST");
      type(amount);
      const blocked = button(
        amount === "0.0001" ? "At least 0.001 tTRUST" : "Enter an amount",
      );
      expect(blocked.disabled).toBe(true);
      fireEvent.submit(blocked.closest("form")!);
      expect(redeemBatch).not.toHaveBeenCalled();
    },
  );

  it.each(["5 ", " 5", "5,0"])(
    "reads “%s” as 5, and adds the difference to the stake held",
    async (amount) => {
      open({ held: { side: "for", wei: 2n * ETHER } });
      type(amount);
      fireEvent.click(button("Add 3 tTRUST FOR"));
      await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(1));
      expect(depositBatch.mock.calls[0][0]).toEqual([
        { termId: "0xac", assets: 3n * ETHER },
      ]);
      expect(redeemBatch).not.toHaveBeenCalled();
    },
  );

  it("keeps the side and the amount when a switch stops half way", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    depositBatch.mockRejectedValueOnce(new Error("Rejected in the wallet"));
    const { rerender } = open({ held: { side: "for", wei: 2n * ETHER } });
    pick("AGAINST");
    await act(async () => {
      fireEvent.click(button("Switch to AGAINST"));
    });
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    // what was held FOR is out, and nothing is AGAINST yet
    rerender(page({}, ME));
    fireEvent.click(button("Stake 2 tTRUST AGAINST"));
    await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(2));
    expect(depositBatch.mock.calls[1][0]).toEqual([
      { termId: "0xacc", assets: 2n * ETHER },
    ]);
  });

  it("follows the stake once it landed, so its fee doesn't read as something to add", async () => {
    const { rerender } = open();
    pick("FOR");
    type("10");
    await act(async () => {
      fireEvent.click(button("Stake 10 tTRUST FOR"));
    });
    // the dialog that followed the transactions
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    rerender(page({ held: { side: "for", wei: (99n * ETHER) / 10n } }, ME));
    expect(screen.getByLabelText<HTMLInputElement>(/Your stake/).value).toBe(
      "9.9",
    );
    expect(button("No change to make").disabled).toBe(true);
  });

  describe("with the redeem dialog open while its worth moves", () => {
    const amount = () =>
      screen.getByLabelText<HTMLInputElement>(/Amount to redeem/);
    const openRedeem = () => {
      const { rerender } = open({ held: { side: "for", wei: 4n * ETHER } });
      fireEvent.click(button("Redeem now"));
      // someone else stakes on the claim: a share is worth a little more
      return () =>
        rerender(
          page({ held: { side: "for", wei: 4n * ETHER }, price: 1001n }, ME),
        );
    };

    it("keeps the amount typed", () => {
      const move = openRedeem();
      fireEvent.change(amount(), { target: { value: "1" } });
      move();
      expect(amount().value).toBe("1");
      expect(screen.getByText(/Maximum available: 4.004/)).toBeTruthy();
    });

    it.each(["as it opened", "picked with Max", "typed in full"])(
      "stays on the whole stake, %s",
      (how) => {
        const move = openRedeem();
        if (how === "picked with Max") {
          fireEvent.click(button("50%"));
          fireEvent.click(button("Max"));
        }
        if (how === "typed in full")
          fireEvent.change(amount(), { target: { value: "4.0" } });
        move();
        expect(amount().value).toBe("4.004");
      },
    );

    it("starts on the whole stake each time it opens", () => {
      openRedeem();
      fireEvent.change(amount(), { target: { value: "1" } });
      fireEvent.click(button("Cancel"));
      fireEvent.click(button("Redeem now"));
      expect(amount().value).toBe("4");
    });
  });

  it("connects a wallet first, whatever is filled in", () => {
    auth.mockReturnValue({ authenticated: false, login });
    render(page({}));
    fireEvent.click(button("Connect wallet to stake"));
    expect(login).toHaveBeenCalledTimes(1);
    expect(depositBatch).not.toHaveBeenCalled();
  });
});

import type { GetTriplesWithPositionsData } from "@intuition-box/core/intuition/queries";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { toast } from "@waveso/ui/toast";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { daoClaim, type ClaimFixture } from "@/test/dao-claims";

import type { Ranking } from "./ranking";
import { StakeDistribution } from "./stake-distribution";

const ETHER = 10n ** 18n;
/** Hundredths of a TRUST: the protocol's minimum deposit is one. */
const CENT = ETHER / 100n;
const ME = "0x00000000000000000000000000000000000000Aa";

type Batch = (lines: object[]) => Promise<{ hash: string }>;
const depositBatch = vi.fn<Batch>();
const redeemBatch = vi.fn<Batch>();
/** A quest's own vote, as `useOwnVote` plans it: the lines, then the terms withdrawn whole before them. */
const prepare =
  vi.fn<(entries: object[], withdrawnFirst: string[]) => Promise<object>>();

vi.mock("@/intuition/multivault", () => ({
  useMultivault: () => ({ depositBatch, redeemBatch, isPending: false }),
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
// a quest's vote goes through the browser key, as its plan says; the DAO's claims go through the wallet
vi.mock("@/quests/use-quests", () => ({ useQuestAtom: () => ({}) }));
vi.mock("./use-own-vote", () => ({
  useOwnVote: () => ({ prepare, topUpKey: async () => "0x70" }),
  castOutcome: (result: object) => result,
}));
vi.mock("@/delegation/use-account-setup", () => ({
  useAccountSetup: () => ({ status: { kind: "loading" } }),
}));
vi.mock("@/delegation/use-manager-security", () => ({}));
vi.mock("@/delegation/account-setup", () => ({}));
vi.mock("@/delegation/manager-security", () => ({}));

const held = (
  wei: bigint,
  side: "for" | "against" = "for",
): ClaimFixture["held"] => ({ side, wei });

type Held = ClaimFixture["held"];
const client = new QueryClient();

/** Two values to vote on, A and B, with what the visitor holds on each; on a quest when one is named. */
const list = (a?: Held, b?: Held, ranking?: Ranking, questId?: string) => (
  <QueryClientProvider client={client}>
    <StakeDistribution
      userAddress={ME}
      ranking={ranking}
      questId={questId}
      triplesData={
        {
          triples: [
            daoClaim({ id: "0xa", name: "A", held: a }),
            daoClaim({ id: "0xb", name: "B", held: b }),
          ],
          // only the claims are read
        } as GetTriplesWithPositionsData
      }
    />
  </QueryClientProvider>
);
const open = (...args: Parameters<typeof list>) => render(list(...args));

const total = () => screen.getByLabelText<HTMLInputElement>(/Your total stake/);
/** Every text the field goes through, key by key. */
const type = (...texts: string[]) => {
  for (const value of texts) fireEvent.change(total(), { target: { value } });
};
const share = (name: string) =>
  screen.getByRole<HTMLInputElement>("spinbutton", {
    name: `Share of your stake on ${name} (%)`,
  });
const setShares = (a: number, b: number) => {
  fireEvent.change(share("A"), { target: { value: String(a) } });
  fireEvent.change(share("B"), { target: { value: String(b) } });
};
const shares = () => [Number(share("A").value), Number(share("B").value)];
const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
/** Sends the vote, then closes the dialog that followed its transactions. */
const send = async (name: string) => {
  await act(async () => {
    fireEvent.click(button(name));
  });
  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
};

beforeEach(() => {
  depositBatch.mockReset().mockResolvedValue({ hash: "0xd" });
  redeemBatch.mockReset().mockResolvedValue({ hash: "0xe" });
  prepare.mockReset();
});

describe("The total of a vote", () => {
  it("keeps the split while it is typed again, and adds to each stake", async () => {
    open(held(2n * ETHER), held(2n * ETHER));
    expect(total().value).toBe("4");
    expect(button("No changes to submit").disabled).toBe(true);
    type("", "8");
    expect(shares()).toEqual([50, 50]);
    fireEvent.click(button("Update vote (2 votes)"));
    await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(1));
    expect(depositBatch.mock.calls[0][0]).toEqual([
      { termId: "0xac", assets: 2n * ETHER },
      { termId: "0xbc", assets: 2n * ETHER },
    ]);
    expect(redeemBatch).not.toHaveBeenCalled();
  });

  it("keeps a first vote's split through a decimal typed key by key", () => {
    open();
    setShares(60, -40);
    type("0", "0.", "0.5");
    expect(shares()).toEqual([60, -40]);
    expect(button("Submit vote (2 votes)").disabled).toBe(false);
  });

  it("keeps the votes of a perspective one starts from", () => {
    open(undefined, undefined, {
      key: "global",
      order: ["0xbc", "0xac"],
      preset: { "0xac": 25, "0xbc": 75 },
    });
    type("1");
    expect(shares()).toEqual([25, 75]);
  });

  it.each(["", "0", "0.", "."])(
    "never reads “%s” as a withdrawal of what is held",
    (text) => {
      open(held(2n * ETHER), held(2n * ETHER));
      type(text);
      expect(button("Enter an amount").disabled).toBe(true);
      expect(total().getAttribute("aria-invalid")).toBe("true");
      expect(screen.queryByText(/withdrawal/)).toBeNull();
    },
  );

  it("isn't needed to withdraw it all, once every share is cleared", async () => {
    open(held(2n * ETHER), held(3n * ETHER, "against"));
    fireEvent.click(button("Reset all votes"));
    type("");
    fireEvent.click(button("Update vote (2 withdrawals)"));
    await waitFor(() => expect(redeemBatch).toHaveBeenCalledTimes(1));
    expect(redeemBatch.mock.calls[0][0]).toEqual([
      { termId: "0xac", shares: "max" },
      { termId: "0xbcc", shares: "max" },
    ]);
  });
});

describe("A stake under the minimum", () => {
  it("holds back the whole vote, and says what total carries its split", async () => {
    open();
    setShares(60, 40);
    expect(button("Submit vote").disabled).toBe(true);
    expect(
      screen.getByText(/2 stakes are under the 0.01 tTRUST minimum/),
    ).toBeTruthy();
    expect(screen.getAllByText("Under the 0.01 tTRUST minimum")).toHaveLength(
      2,
    );
    // with both of them out, nothing would be left to vote on
    expect(screen.queryByRole("button", { name: /Leave/ })).toBeNull();

    fireEvent.click(button("Raise total to 0.025 tTRUST"));
    expect(total().value).toBe("0.025");
    fireEvent.click(button("Submit vote (2 votes)"));
    await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(1));
    expect(depositBatch.mock.calls[0][0]).toEqual([
      { termId: "0xac", assets: (3n * CENT) / 2n },
      { termId: "0xbc", assets: CENT },
    ]);
  });

  it("is left out only when asked", async () => {
    open();
    type("0.02");
    setShares(60, -40);
    expect(button("Submit vote").disabled).toBe(true);
    fireEvent.click(button("Leave it out"));
    expect(shares()).toEqual([60, 0]);
    fireEvent.click(button("Submit vote (1 vote)"));
    await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(1));
    expect(depositBatch.mock.calls[0][0]).toEqual([
      { termId: "0xac", assets: (12n * CENT) / 10n },
    ]);
  });

  it("doesn't take out the side held when it is the side to switch to", () => {
    open(held(2n * ETHER));
    setShares(-0.3, 50);
    // 0.3% of 2 is 0.006
    expect(button("Update vote").disabled).toBe(true);
    expect(screen.getByText(/1 stake is under/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Leave/ })).toBeNull();
    expect(screen.queryByText(/withdraw/)).toBeNull();
  });

  it("asks for a total that reaches it, whatever the rounding", () => {
    open();
    setShares(33.33, 66.67);
    fireEvent.click(button(/^Raise total/));
    expect(total().value).toBe("0.0301");
    expect(button("Submit vote (2 votes)").disabled).toBe(false);
  });
});

describe("A claim's card", () => {
  it("clears its share with a button one can see", () => {
    open(held(2n * ETHER));
    const clear = button("Add withdrawal to pending changes");
    expect(clear.querySelector("svg")).toBeTruthy();
    fireEvent.click(clear);
    expect(shares()).toEqual([0, 0]);
    expect(button("Update vote (1 withdrawal)").disabled).toBe(false);
  });
});

describe("A percentage field", () => {
  it("keeps a minus on its own, for the digits after it", () => {
    open();
    // a browser reads "-" in a number field as ""
    fireEvent.change(share("A"), { target: { value: "" } });
    expect(share("A").value).toBe("");
    fireEvent.change(share("A"), { target: { value: "-5" } });
    fireEvent.blur(share("A"));
    expect(shares()).toEqual([-5, 0]);
  });

  it("shows what is left when more is typed", () => {
    open();
    setShares(60, 80);
    expect(shares()).toEqual([60, 40]);
  });
});

describe("The pages of a long list", () => {
  /** This many values to vote on. */
  const values = (count: number) => (
    <QueryClientProvider client={client}>
      <StakeDistribution
        userAddress={ME}
        triplesData={
          {
            triples: Array.from({ length: count }, (_, i) =>
              daoClaim({ id: `0x${i + 10}`, name: `Value ${i}` }),
            ),
            // only the claims are read
          } as GetTriplesWithPositionsData
        }
      />
    </QueryClientProvider>
  );

  it("go back to the last one when the list gets shorter", () => {
    const { rerender } = render(values(25));
    fireEvent.click(button("3"));
    expect(screen.getByText("Page 3 of 3")).toBeTruthy();
    expect(screen.getAllByRole("spinbutton")).toHaveLength(5);
    rerender(values(12));
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    expect(screen.getAllByRole("spinbutton")).toHaveLength(2);
    expect(button("Next page").disabled).toBe(true);
  });
});

describe("One's own vote", () => {
  it("opens with nothing to change, the smallest stake beside the largest", () => {
    open(held(500n * ETHER), held(CENT));
    expect(button("No changes to submit").disabled).toBe(true);
    expect(screen.queryByText(/withdrawal/)).toBeNull();
  });

  it("is left as it was by a visit to a percentage field", () => {
    // 0.002% and 1.244% of the total, which the fields show as 0 and 1.24
    for (const b of [CENT, (6298n * CENT) / 10n]) {
      const { unmount } = open(held(500n * ETHER), held(b));
      for (const name of ["A", "B"]) {
        fireEvent.focus(share(name));
        fireEvent.blur(share(name));
      }
      expect(button("No changes to submit").disabled).toBe(true);
      expect(screen.queryByText(/withdraw/)).toBeNull();
      unmount();
    }
  });

  it("is left as it was by a share there was no room for", () => {
    const dismiss = vi.spyOn(toast, "dismiss");
    // 0.002% and 1.244% of the total, with every vote placed
    for (const b of [CENT, (6298n * CENT) / 10n]) {
      const { unmount } = open(held(500n * ETHER), held(b));
      fireEvent.change(share("B"), { target: { value: "5" } });
      dismiss.mockClear();
      fireEvent.blur(share("B"));
      expect(button("No changes to submit").disabled).toBe(true);
      // leaving the field keeps the notice that says why
      expect(dismiss).not.toHaveBeenCalled();
      unmount();
    }
    dismiss.mockRestore();
  });

  it("follows what is held once a wallet is connected", () => {
    const { rerender } = open();
    expect(total().value).toBe("0.01");
    rerender(list(held(3n * ETHER), held(ETHER, "against")));
    expect(total().value).toBe("4");
    expect(shares()).toEqual([75, -25]);
    expect(button("No changes to submit").disabled).toBe(true);
  });

  it("follows the stakes once they landed, so their fee doesn't read as something to add", async () => {
    const { rerender } = open(held(2n * ETHER), held(2n * ETHER));
    type("8");
    await send("Update vote (2 votes)");
    // 2% less than what was sent
    rerender(list(held(396n * CENT), held(396n * CENT)));
    expect(total().value).toBe("7.92");
    expect(button("No changes to submit").disabled).toBe(true);
  });

  it("keeps the vote when it was only sent in part, to send the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    depositBatch.mockRejectedValueOnce(new Error("Rejected in the wallet"));
    const { rerender } = open(held(2n * ETHER));
    setShares(-100, 0);
    await send("Update vote (1 flip)");
    expect(redeemBatch).toHaveBeenCalledTimes(1);
    // the withdrawal landed, the stake on the other side didn't
    rerender(list());
    expect(total().value).toBe("2");
    expect(shares()).toEqual([-100, 0]);
    fireEvent.click(button("Submit vote (1 vote)"));
    await waitFor(() => expect(depositBatch).toHaveBeenCalledTimes(2));
    expect(depositBatch.mock.calls[1][0]).toEqual([
      { termId: "0xacc", assets: 2n * ETHER },
    ]);
  });

  it("keeps what one set in another perspective as the stakes move", () => {
    const global: Ranking = {
      key: "global",
      order: ["0xac", "0xbc"],
      preset: { "0xac": 50, "0xbc": 50 },
    };
    const { rerender } = open(undefined, undefined, global);
    type("1");
    setShares(10, 90);
    rerender(list(held(ETHER), undefined, global));
    expect(total().value).toBe("1");
    expect(shares()).toEqual([10, 90]);
  });
});

describe("A quest's vote, planned before anything is sent (ADR 0191)", () => {
  const QUEST = "0x9e57";
  const BY_WALLET = {
    kind: "wallet",
    reason: "Your account is not set up: your wallet signs this vote",
  };
  /** A's stake moved from FOR to AGAINST: a withdrawal, then a stake. */
  const flip = () => {
    open(held(2n * ETHER), undefined, undefined, QUEST);
    setShares(-100, 0);
  };
  /** One step of the vote being sent, by its title: what it says is read inside it. */
  const step = (title: RegExp) => {
    const item = screen.getByText(title).closest("li");
    if (!item) throw new Error(`No step ${title}`);
    return within(item);
  };
  const WITHDRAWAL = /Withdraw from 1 claim/;
  const STAKE = /Stake on 1 claim/;
  /** What was called, in order. */
  const inOrder = (plan: object) => {
    const order: string[] = [];
    prepare.mockImplementation(async () => {
      order.push("plan");
      return plan;
    });
    redeemBatch.mockImplementation(async () => {
      order.push("withdraw");
      return { hash: "0xe" };
    });
    depositBatch.mockImplementation(async () => {
      order.push("stake");
      return { hash: "0xd" };
    });
    return order;
  };

  it("plans the stake before the withdrawal is sent, and names the side withdrawn whole", async () => {
    const order = inOrder(BY_WALLET);
    flip();
    await send("Update vote (1 flip)");
    expect(order).toEqual(["plan", "withdraw", "stake"]);
    expect(prepare.mock.calls).toEqual([
      [[{ termId: "0xacc", side: "against", amount: 2n * ETHER }], ["0xac"]],
    ]);
    expect(depositBatch.mock.calls[0][0]).toEqual([
      { termId: "0xacc", assets: 2n * ETHER },
    ]);
  });

  it("casts through the key the plan made before the withdrawal", async () => {
    const order = inOrder({
      kind: "key",
      walletReason: null,
      carried: 0,
      cast: async () => {
        order.push("cast");
        return { ok: true, hash: "0xc" };
      },
    });
    flip();
    await send("Update vote (1 flip)");
    expect(order).toEqual(["plan", "withdraw", "cast"]);
  });

  it.each([
    [
      "the browser key is low on gas",
      { kind: "top-up", need: 2n * CENT, have: CENT },
      /close this, top it up, then vote again/,
    ],
    [
      "the vault would refuse a line",
      {
        kind: "blocked",
        carriedWait: false,
        blocked: [
          { termId: "0xacc", reason: "below-minimum", minDeposit: CENT },
        ],
      },
      /A is under the 0.01 tTRUST minimum/,
    ],
  ])("sends nothing when %s", async (_, plan, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const order = inOrder(plan);
    flip();
    await act(async () => {
      fireEvent.click(button("Update vote (1 flip)"));
    });
    expect(order).toEqual(["plan"]);
    // the stake is what failed, and the withdrawal was not sent
    expect(step(STAKE).getByText("Failed")).toBeTruthy();
    expect(step(STAKE).getByText(message)).toBeTruthy();
    expect(step(WITHDRAWAL).getByText("Not sent")).toBeTruthy();
  });

  it("sends nothing when the stake cannot be planned", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    prepare.mockRejectedValue(new Error("HTTP request failed. Status: 429"));
    flip();
    await act(async () => {
      fireEvent.click(button("Update vote (1 flip)"));
    });
    expect(redeemBatch).not.toHaveBeenCalled();
    expect(depositBatch).not.toHaveBeenCalled();
    expect(step(STAKE).getByText("Failed")).toBeTruthy();
    expect(
      step(STAKE).getByText("HTTP request failed. Status: 429"),
    ).toBeTruthy();
    expect(step(WITHDRAWAL).getByText("Not sent")).toBeTruthy();
  });

  it("says it plans the stake while the withdrawal waits, then why the wallet signs", async () => {
    let planned: (plan: object) => void = () => {};
    prepare.mockImplementation(
      () =>
        new Promise((resolve) => {
          planned = resolve;
        }),
    );
    // the wallet's popup stays open
    depositBatch.mockImplementation(() => new Promise(() => {}));
    flip();
    await act(async () => {
      fireEvent.click(button("Update vote (1 flip)"));
    });
    expect(step(STAKE).getByText("Planning…")).toBeTruthy();
    expect(step(WITHDRAWAL).getByText("Waiting")).toBeTruthy();
    await act(async () => {
      planned(BY_WALLET);
    });
    expect(step(WITHDRAWAL).getByText("Confirmed")).toBeTruthy();
    expect(step(STAKE).getByText(BY_WALLET.reason)).toBeTruthy();
  });

  it("stops at a withdrawal the wallet refuses: the stake it planned is not sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cast = vi.fn<() => Promise<object>>();
    prepare.mockResolvedValue({
      kind: "key",
      walletReason: null,
      carried: 0,
      cast,
    });
    redeemBatch.mockRejectedValue(new Error("User rejected the request."));
    flip();
    await act(async () => {
      fireEvent.click(button("Update vote (1 flip)"));
    });
    expect(step(WITHDRAWAL).getByText("Failed")).toBeTruthy();
    expect(
      step(WITHDRAWAL).getByText("User rejected the request."),
    ).toBeTruthy();
    expect(step(STAKE).getByText("Not sent")).toBeTruthy();
    expect(cast).not.toHaveBeenCalled();
    expect(depositBatch).not.toHaveBeenCalled();
  });

  it("names no side when the withdrawal leaves part of the stake", async () => {
    inOrder(BY_WALLET);
    // B goes from 2 to 1, and what it frees is staked on A
    open(held(2n * ETHER), held(2n * ETHER), undefined, QUEST);
    // B first: A has no room for more until B gives some up
    fireEvent.change(share("B"), { target: { value: "25" } });
    fireEvent.change(share("A"), { target: { value: "75" } });
    await send("Update vote (1 vote, 1 withdrawal)");
    expect(prepare.mock.calls).toEqual([
      [[{ termId: "0xac", side: "for", amount: ETHER }], []],
    ]);
  });

  it("plans nothing for a withdrawal alone", async () => {
    open(held(2n * ETHER), undefined, undefined, QUEST);
    fireEvent.click(button("Add withdrawal to pending changes"));
    await send("Update vote (1 withdrawal)");
    expect(redeemBatch).toHaveBeenCalledTimes(1);
    expect(prepare).not.toHaveBeenCalled();
  });
});

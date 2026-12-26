import { createMemoryRouter, RouterProvider } from "react-router";

import { SAFES } from "@intuition-box/core/treasury/safes";
import type { Transfer } from "@intuition-box/core/treasury/transfers";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Address, Hex } from "viem";
import { describe, expect, it } from "vitest";

import { Transfers } from "./transfers";

const [OPERATIONS, TREASURY] = SAFES;
const FUNDER: Address = `0x${"4c".repeat(20)}`;
/** Whom the DAO pays regularly, so by a name. */
const PIXI: Address = "0x9aFf7065f2734f1Bfe3f9b0E6b9576f425305ED8";
const STRANGER: Address = "0x2222222222222222222222222222222222222222";
/** Where a Safe swaps its tokens. */
const EXCHANGE: Address = `0x${"90".repeat(20)}`;
const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

let count = 0;
const transfer = (
  day: string,
  amount: string,
  over: Partial<Transfer> = {},
): Transfer => {
  count += 1;
  return {
    id: `t${count}`,
    safe: "operations",
    date: `${day}T10:00:00.000Z`,
    hash: hash(count),
    direction: "out",
    internal: false,
    exchange: false,
    counterparty: STRANGER,
    token: "USDC",
    amount,
    usd: Number(amount),
    ...over,
  };
};
const MISSION = transfer("2026-12-03", "500", {
  note: "Mission 12: Delegation skill",
});
const STREAM = [
  transfer("2026-12-24", "195.541234", { stream: true }),
  transfer("2026-12-01", "4.459", { stream: true }),
];
const REFILL = transfer("2026-11-09", "10000", {
  safe: "treasury",
  internal: true,
  counterparty: OPERATIONS.address,
});
const SWAP = [
  transfer("2026-11-04", "10010", {
    safe: "treasury",
    exchange: true,
    counterparty: EXCHANGE,
    token: "USDT",
    hash: hash(900),
  }),
  transfer("2026-11-04", "10000.460578", {
    safe: "treasury",
    exchange: true,
    counterparty: EXCHANGE,
    direction: "in",
    hash: hash(900),
  }),
];
const FUNDING = transfer("2026-08-17", "20000", {
  safe: "treasury",
  direction: "in",
  counterparty: FUNDER,
});
const REWARD = transfer("2026-08-02", "100", { note: "Videos" });
const ALL = [STREAM[0], MISSION, STREAM[1], REFILL, ...SWAP, FUNDING, REWARD];

const open = (
  at = "/treasury",
  transfers: Transfer[] = ALL,
  { since = null as string | null, isWhole = true } = {},
) => {
  const router = createMemoryRouter(
    [
      {
        path: "/treasury",
        element: (
          <Transfers transfers={transfers} since={since} isWhole={isWhole} />
        ),
      },
    ],
    { initialEntries: [at] },
  );
  render(<RouterProvider router={router} />);
  return router;
};
const lines = () => [
  ...document.querySelectorAll<HTMLElement>("[data-view-item]"),
];
/** What each line says, then what ends it. */
const said = () =>
  lines().map((line) =>
    [
      line.querySelector("p")?.textContent,
      ...[
        ...(line.querySelector("[data-slot=item-actions]")?.children ?? []),
      ].map((part) => part.textContent),
    ].join(" | "),
  );
const bars = () =>
  screen
    .queryAllByRole("heading", { level: 3 })
    .map((bar) =>
      [...(bar.parentElement?.childNodes ?? [])]
        .map((part) => part.textContent)
        .join(" | "),
    );
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("The transfers", () => {
  it("are told in a line each, a swap and a month of a stream included", () => {
    open();
    expect(said()).toEqual([
      "Stream from Operations to 0x2222…2222, 2 payments | −200.00 USDC | Dec 24",
      "Mission 12: Delegation skill from Operations to 0x2222…2222 | −500.00 USDC | Dec 3",
      "Internal transfer from Treasury to Operations | 10,000.00 USDC | Nov 9",
      "Swap in Treasury, 10,010.00 USDT for 10,000.46 USDC | Nov 4",
      "Money in from 0x4c4c…4c4c to Treasury | +20,000.00 USDC | Aug 17",
      "Videos from Operations to 0x2222…2222 | −100.00 USDC | Aug 2",
    ]);
  });

  it("are under their month, with what entered the DAO and what left it", () => {
    open();
    expect(bars()).toEqual([
      "Dec 20262 | $700 out",
      // between the Safes and from one token to another: nothing did
      "Nov 20262",
      "Aug 20262 | $20,000 in, $100 out",
    ]);
  });

  it("count only what a search found, so what someone was paid each month", () => {
    open("/treasury?q=mission");
    expect(bars()).toEqual(["Dec 20261 | $500 out"]);
  });

  it("open their transaction, and the other side its address", () => {
    open();
    const [stream, mission] = lines();
    const title = within(mission).getByRole("link", {
      name: "Mission 12: Delegation skill",
    });
    expect(title.getAttribute("href")).toBe(
      `https://etherscan.io/tx/${MISSION.hash}`,
    );
    expect(title.getAttribute("target")).toBe("_blank");
    expect(title.getAttribute("rel")).toBe("noreferrer");
    expect(
      within(mission)
        .getByRole("link", { name: "0x2222…2222" })
        .getAttribute("href"),
    ).toBe(`https://etherscan.io/address/${STRANGER}`);
    // they have no page here to peek at
    expect(screen.queryByRole("button", { name: /^Peek/ })).toBeNull();
    // a stream has a transaction for each payment, so it unfolds
    expect(within(stream).getAllByRole("link")).toHaveLength(1);
    const toggle = within(stream).getByRole("button", { name: "2 payments" });
    expect(stream.querySelector("[data-view-opener]")).toBe(toggle);
    fireEvent.click(toggle);
    expect(
      within(stream)
        .getAllByRole("listitem")
        .map((payment) => [
          payment.textContent,
          within(payment).getByRole("link").getAttribute("href"),
        ]),
    ).toEqual([
      ["Dec 24195.54 USDC", `https://etherscan.io/tx/${STREAM[0].hash}`],
      ["Dec 14.45 USDC", `https://etherscan.io/tx/${STREAM[1].hash}`],
    ]);
  });

  it("are narrowed to what came in, what was paid and what moved", async () => {
    const router = open();
    const titles = () => said().map((line) => line.split(" ")[0]);
    press("Received");
    await waitFor(() => expect(titles()).toEqual(["Money"]));
    expect(router.state.location.search).toBe("?show=received");
    press("Paid out");
    await waitFor(() =>
      expect(titles()).toEqual(["Stream", "Mission", "Videos"]),
    );
    press("Moved");
    await waitFor(() => expect(titles()).toEqual(["Internal", "Swap"]));
    expect(bars()).toEqual(["Nov 20262"]);
  });

  it("are narrowed to one Safe, one between the two in both", () => {
    open("/treasury?safe=operations");
    expect(said().map((line) => line.split(" ")[0])).toEqual([
      "Stream",
      "Mission",
      "Internal",
      "Videos",
    ]);
  });

  it("are found by their note, their kind, the other side and the token", async () => {
    open("/treasury", [
      ...ALL,
      transfer("2026-08-01", "7", { counterparty: PIXI }),
    ]);
    const search = (value: string) =>
      fireEvent.change(
        screen.getByRole("searchbox", { name: "Search transfers" }),
        { target: { value } },
      );
    for (const [words, first, many] of [
      ["mission 12", "Mission", 1],
      ["stream", "Stream", 1],
      ["usdt", "Swap", 1],
      [STRANGER, "Stream", 3],
      // as a line writes it
      ["0x2222…2222", "Stream", 3],
      ["pixi", "Payment", 1],
      ["treasury", "Internal", 3],
    ] as const) {
      search(words);
      expect([words, said()[0]?.split(" ")[0], lines().length]).toEqual([
        words,
        first,
        many,
      ]);
    }
    search("nothing of the kind");
    press("Clear the filters");
    expect(lines()).toHaveLength(7);
  });

  it("are all back once the filters that found nothing are cleared", async () => {
    const router = open("/treasury?show=moved&safe=operations&q=mission");
    expect(lines()).toHaveLength(0);
    press("Clear the filters");
    await waitFor(() => expect(lines()).toHaveLength(6));
    expect(router.state.location.search).not.toMatch(/show|safe/);
  });

  it.each<[string, Partial<Transfer>]>([
    ["the sending one's list", {}],
    // as when the sending one's can't be read
    [
      "the receiving one's alone",
      {
        safe: "operations",
        direction: "in",
        counterparty: TREASURY.address,
      },
    ],
  ])("say which way money went between the Safes, by %s", (_, seen) => {
    open("/treasury", [{ ...REFILL, ...seen }]);
    expect(said()).toEqual([
      "Internal transfer from Treasury to Operations | 10,000.00 USDC | Nov 9",
    ]);
  });

  it("say one payment as one", () => {
    open("/treasury", [STREAM[0]]);
    expect(said()[0]).toContain(", 1 payment |");
  });

  it("say from when they are read, and when there is none", () => {
    open("/treasury", [], { since: "2026-08-14T09:30:00.000Z" });
    expect(screen.getByText("No transfer to show")).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(
      screen.getByText("Transfers before 2026-08-14 are not read here."),
    ).toBeTruthy();
  });

  it("have no total for a month that isn't read whole", () => {
    // from the middle of August on
    open("/treasury", ALL, { since: "2026-08-14T09:30:00.000Z" });
    expect(bars()).toEqual(["Dec 20262 | $700 out", "Nov 20262", "Aug 20262"]);
    document.body.replaceChildren();
    // one of the Safes is missing
    open("/treasury", ALL, { isWhole: false });
    expect(bars()).toEqual(["Dec 20262", "Nov 20262", "Aug 20262"]);
  });

  it("say that a Safe couldn't be read, and not that nothing matches", () => {
    open("/treasury?safe=operations", [], { isWhole: false });
    expect(screen.getByRole("alert").textContent).toContain(
      "The transfers couldn’t be read",
    );
    expect(screen.queryByText("Nothing matches")).toBeNull();
    document.body.replaceChildren();
    open("/treasury?safe=operations", [FUNDING], { isWhole: false });
    expect(screen.getByText(/^One of the Safes couldn’t be read/)).toBeTruthy();
  });

  it("say when they were to the minute, and where they lead", () => {
    open("/treasury", [MISSION]);
    expect(
      screen.getByRole("link", { name: "Mission 12: Delegation skill" }).title,
    ).toBe("2026-12-03 10:00 UTC. See the transaction");
  });

  it("have a swap's note when the signers wrote one", () => {
    open("/treasury", [{ ...SWAP[0], note: "Turn USDT into USDC" }, SWAP[1]]);
    expect(said()).toEqual([
      "Turn USDT into USDC in Treasury, 10,010.00 USDT for 10,000.46 USDC | Nov 4",
    ]);
  });
});

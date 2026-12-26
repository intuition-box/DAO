import { createRoutesStub } from "react-router";

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Address, Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { Treasury } from "@/treasury/types";

import TreasuryPage from "./treasury";

// the page is rendered from a stubbed loader value: nothing reads the network
vi.mock("@/treasury/treasury.server", () => ({
  getTreasury: vi.fn<() => Promise<Treasury>>(),
}));

const OPERATIONS: Address = "0x39d84e41EAc6F94709d3715fe5E367F4e6B83f80";
const TREASURY: Address = "0x8A22B3a864A382Bf6296c92766ed890A7C877C46";
const CONTRIBUTOR: Address = "0x2222222222222222222222222222222222222222";
const signer = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}`;
const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

const TREASURY_DATA: Treasury = {
  readAt: "2026-12-12T14:05:09.000Z",
  ethPrice: null,
  totalUsd: 24318.4,
  safes: [
    {
      key: "operations",
      name: "Operations",
      role: "Pays contributors, missions and rewards.",
      address: OPERATIONS,
      threshold: 2,
      signers: [signer(1), signer(2), signer(3), signer(4)],
      holdings: [
        { token: "ETH", amount: "0", usd: 0 },
        { token: "USDC", amount: "1947.4", usd: 1947.4 },
        { token: "USDT", amount: "0", usd: 0 },
        { token: "DAI", amount: "0", usd: 0 },
      ],
      totalUsd: 1947.4,
    },
    {
      key: "treasury",
      name: "Treasury",
      role: "Receives the monthly funding and refills Operations.",
      address: TREASURY,
      threshold: 3,
      signers: [signer(1), signer(2), signer(3), signer(4), signer(5)],
      holdings: [
        { token: "ETH", amount: "0", usd: 0 },
        { token: "USDC", amount: "5381", usd: 5381 },
        { token: "USDT", amount: "16990", usd: 16990 },
        { token: "DAI", amount: "0", usd: 0 },
      ],
      totalUsd: 22371,
    },
  ],
  transfers: [
    {
      id: "payout",
      safe: "operations",
      date: "2026-11-03T10:00:00.000Z",
      hash: hash(1),
      direction: "out",
      internal: false,
      exchange: false,
      counterparty: CONTRIBUTOR,
      token: "USDC",
      amount: "1500.5",
      usd: 1500.5,
    },
    {
      id: "refill",
      safe: "treasury",
      date: "2026-11-02T10:00:00.000Z",
      hash: hash(2),
      direction: "out",
      internal: true,
      exchange: false,
      counterparty: OPERATIONS,
      token: "USDC",
      amount: "2000",
      usd: 2000,
    },
  ],
  flows: [{ month: "2026-11", in: 0, out: 1500.5 }],
  streams: [],
  hasFlows: true,
  transfersSince: null,
  errors: ["The ETH price could not be read, so ETH is counted at $0."],
};

/** The page as its route renders it, from the loader value given. */
const renderTreasury = (treasury: Treasury = TREASURY_DATA) => {
  const Stub = createRoutesStub([
    {
      path: "/treasury",
      Component: TreasuryPage,
      loader: () => treasury,
      // the stub runs the loader before the first render, as a page load would
      HydrateFallback: () => null,
    },
  ]);
  return render(<Stub initialEntries={["/treasury"]} />);
};

describe("Treasury: the DAO's two Safes, read from Ethereum", () => {
  it("shows both Safes with their role, their links and their threshold", async () => {
    renderTreasury();
    const operations = await screen.findByRole("region", {
      name: "Operations",
    });
    expect(
      within(operations).getByText("Pays contributors, missions and rewards."),
    ).toBeTruthy();
    expect(within(operations).getByText("2 of 4 signers")).toBeTruthy();
    expect(
      within(operations)
        .getByRole("link", { name: "0x39d8…3f80" })
        .getAttribute("href"),
    ).toBe(`https://etherscan.io/address/${OPERATIONS}`);
    expect(
      within(operations)
        .getByRole("link", { name: "Open in the Safe app" })
        .getAttribute("href"),
    ).toBe(`https://app.safe.global/home?safe=eth:${OPERATIONS}`);

    const treasury = screen.getByRole("region", { name: "Treasury" });
    expect(within(treasury).getByText("3 of 5 signers")).toBeTruthy();
    // the rule is explained by Safe's own documentation
    expect(
      within(treasury)
        .getByRole("link", { name: "What this means" })
        .getAttribute("href"),
    ).toBe("https://docs.safe.global/home/glossary#threshold");
  });

  it("lists a Safe's holdings, zero balances left out, and its total", async () => {
    renderTreasury();
    const treasury = await screen.findByRole("region", { name: "Treasury" });
    const holdings = within(treasury).getByLabelText("Treasury holdings");
    // a stablecoin's amount is its value: one figure
    expect(
      within(holdings).getByText("USDT").nextElementSibling?.textContent,
    ).toBe("16,990.00");
    expect(within(holdings).queryByText("DAI")).toBeNull();
    expect(within(holdings).queryByText("ETH")).toBeNull();
    expect(within(treasury).getByText("$22,371.00")).toBeTruthy();
  });

  it("shows the totals held, in all and per Safe", async () => {
    renderTreasury();
    const total = await screen.findByText("Total held");
    expect(total.nextElementSibling?.textContent).toBe("$24,318.40");
  });

  it("says when it was read, in UTC", async () => {
    renderTreasury();
    expect(await screen.findByText("2026-12-12 14:05 UTC")).toBeTruthy();
  });

  it("shows each thing that could not be read in a notice", async () => {
    renderTreasury();
    expect(
      await screen.findByText(
        "The ETH price could not be read, so ETH is counted at $0.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Some of this page could not be read"),
    ).toBeTruthy();
  });

  it("has no notice when everything was read", async () => {
    renderTreasury({ ...TREASURY_DATA, errors: [] });
    await screen.findByRole("heading", { name: "Treasury", level: 1 });
    expect(
      screen.queryByText("Some of this page could not be read"),
    ).toBeNull();
  });

  it("says so when a Safe could not be read, or holds nothing", async () => {
    const [operations, treasury] = TREASURY_DATA.safes;
    renderTreasury({
      ...TREASURY_DATA,
      safes: [
        { ...operations, threshold: null, signers: [], holdings: [] },
        {
          ...treasury,
          holdings: [{ token: "USDC", amount: "0", usd: 0 }],
          totalUsd: 0,
        },
      ],
    });
    const unread = await screen.findByRole("region", { name: "Operations" });
    expect(
      within(unread).getByText("The signers could not be read."),
    ).toBeTruthy();
    expect(
      within(unread).getByText("The balances could not be read."),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Treasury" })).getByText(
        "This Safe holds nothing right now.",
      ),
    ).toBeTruthy();
  });

  it("lists every transfer once, and says from when they are read", async () => {
    renderTreasury({
      ...TREASURY_DATA,
      transfersSince: "2026-08-14T09:30:00.000Z",
    });
    const transfers = within(
      await screen.findByRole("region", { name: "Transfers" }),
    );
    expect(transfers.getAllByRole("listitem")).toHaveLength(2);
    expect(transfers.getByText("Internal transfer")).toBeTruthy();
    expect(
      transfers.getByText("Transfers before 2026-08-14 are not read here."),
    ).toBeTruthy();
  });

  it("leads from a Safe's card to its transfers", async () => {
    renderTreasury();
    const operations = await screen.findByRole("region", {
      name: "Operations",
    });
    fireEvent.click(
      within(operations).getByRole("link", { name: "See its transfers" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Which Safe" }).textContent,
      ).toBe("Operations"),
    );
  });

  it("says so when there is no transfer to show", async () => {
    renderTreasury({ ...TREASURY_DATA, transfers: [] });
    expect(await screen.findByText("No transfer to show")).toBeTruthy();
    expect(screen.queryByText(/are not read here/)).toBeNull();
  });
});

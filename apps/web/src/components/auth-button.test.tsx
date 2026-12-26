import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router";

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthButton } from "./auth-button";

const budget = vi.hoisted(() => ({ low: true }));
vi.mock("@/delegation/use-delegation-budget", () => ({
  useDelegationBudget: () => budget,
}));
vi.mock("@/profile/control-dashboard", () => ({
  VOTING_ACCOUNT_ID: "voting-account",
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ logout: vi.fn<() => void>() }),
}));
vi.mock("@rainbow-me/rainbowkit", async () => {
  const { INTUITION } = await import("@intuition-box/core/intuition/network");
  return {
    ConnectButton: {
      Custom: ({ children }: { children: (props: object) => ReactNode }) =>
        children({
          account: { displayName: "0x86…Daf0" },
          chain: { id: INTUITION.chain.id, name: "Intuition Testnet" },
          mounted: true,
        }),
    },
  };
});

function Address() {
  const { pathname, hash } = useLocation();
  return <output>{pathname + hash}</output>;
}

const show = () =>
  render(
    <MemoryRouter>
      <AuthButton />
      <Address />
    </MemoryRouter>,
  );

beforeEach(() => {
  budget.low = true;
});

describe("AuthButton", () => {
  it("says that the budget is low, and its menu leads there", async () => {
    show();
    fireEvent.click(
      screen.getByRole("button", { name: "0x86…Daf0 Low delegation budget" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Low delegation budget" }),
    );
    expect(screen.getByRole("status").textContent).toBe(
      "/profile#voting-account",
    );
  });

  it("says nothing of a budget that covers the casts", async () => {
    budget.low = false;
    show();
    fireEvent.click(screen.getByRole("button", { name: "0x86…Daf0" }));
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual(["Profile", "Intuition Testnet", "Disconnect"]);
  });
});

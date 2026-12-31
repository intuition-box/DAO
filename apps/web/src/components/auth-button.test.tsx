import { useRef, type ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useArrival } from "@/lib/use-arrival";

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

/**
 * The profile's voting account card, as the page brings it in: the menu's way
 * there.
 */
function VotingAccountCard() {
  const content = useRef<HTMLDivElement>(null);
  useArrival(content);
  return (
    <div ref={content}>
      <section id="voting-account" aria-label="Voting account" />
    </div>
  );
}

const show = () =>
  render(
    <MemoryRouter>
      <AuthButton />
      <Address />
      <VotingAccountCard />
    </MemoryRouter>,
  );

beforeEach(() => {
  budget.low = true;
  // jsdom lays nothing out
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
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

  it("leaves the focus on the voting account card, not on the menu’s button the menu gives it back to (ADR 0214)", async () => {
    show();
    const trigger = screen.getByRole("button", {
      name: "0x86…Daf0 Low delegation budget",
    });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Low delegation budget" }),
    );
    const card = screen.getByRole("region", { name: "Voting account" });
    await waitFor(() => expect(document.activeElement).toBe(card));
    // the menu's own hand-back has run by now, and lost
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(card);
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

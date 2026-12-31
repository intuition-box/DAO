import { useRef } from "react";
import { MemoryRouter } from "react-router";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useArrival } from "@/lib/use-arrival";

import { LowBalanceBadge } from "./low-balance-badge";

const budget = vi.hoisted(() => ({ low: true }));
vi.mock("@/delegation/use-delegation-budget", () => ({
  useDelegationBudget: () => budget,
}));
vi.mock("@/profile/control-dashboard", () => ({
  VOTING_ACCOUNT_ID: "voting-account",
}));

/** The profile's voting account card, as the page brings it in. */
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
      <LowBalanceBadge />
      <VotingAccountCard />
    </MemoryRouter>,
  );

beforeEach(() => {
  // jsdom lays nothing out
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  budget.low = true;
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

describe("LowBalanceBadge", () => {
  it("links to the voting account while the budget is low", () => {
    show();
    const link = screen.getByRole("link", { name: "Low delegation budget" });
    expect(link.getAttribute("href")).toBe("/profile#voting-account");
  });

  it("gives the focus to the voting account card it leads to (ADR 0214)", async () => {
    show();
    fireEvent.click(
      screen.getByRole("link", { name: "Low delegation budget" }),
    );
    const card = screen.getByRole("region", { name: "Voting account" });
    await waitFor(() => expect(document.activeElement).toBe(card));
  });

  it("shows nothing while the budget covers the casts", () => {
    budget.low = false;
    show();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

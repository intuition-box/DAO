import { MemoryRouter } from "react-router";

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PageOf } from "./page-of";

vi.mock("@/members/person-page", () => ({
  PersonPage: ({ address }: { address: string }) => <p>{address}</p>,
}));
vi.mock("@/quests/quest-page", () => ({ QuestPage: () => null }));
vi.mock("./value-page", () => ({ ValuePage: () => null }));
vi.mock("./budget-line-page", () => ({ BudgetLinePage: () => null }));

const open = (id: string) =>
  render(
    <MemoryRouter>
      <PageOf kind="person" id={id} />
    </MemoryRouter>,
  );

describe("PageOf", () => {
  it("shows someone by their address, in any case", () => {
    open(`0x${"ab".repeat(20)}`);
    expect(
      screen.getByText("0xABaBaBaBABabABabAbAbABAbABabababaBaBABaB"),
    ).toBeTruthy();
  });

  it("says that a claim made out of the app is about no one, in place of failing", () => {
    open("ipfs://bafy");
    expect(screen.getByText("No one at this address")).toBeTruthy();
  });
});

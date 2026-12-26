import { MemoryRouter } from "react-router";

import type { LaterDateHolder } from "@intuition-box/core/quests/schedule";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LaterDates } from "./later-dates";

vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: () => "zet.box",
    imageOf: () => null,
  }),
}));

const ADMIN = "0x868fE5943fc9F1f515b72601951eFA20B693Daf0";

const show = (holders: LaterDateHolder[]) =>
  render(
    <MemoryRouter>
      <LaterDates holders={holders} />
    </MemoryRouter>,
  ).container.textContent;

describe("LaterDates: why a quest shows other dates than an admin's own", () => {
  it("names the admin who holds them, says they count, and what to ask for", () => {
    expect(
      show([{ admin: ADMIN, hasLaterStart: true, hasLaterEnd: true }]),
    ).toBe(
      "zet.box holds a later start and end, which count instead of yours. Ask them to redeem them.",
    );
    expect(
      screen.getByRole("link", { name: "zet.box" }).getAttribute("href"),
    ).toBe(`/members/${ADMIN}`);
  });

  it("says which date it is when only one is later", () => {
    expect(
      show([{ admin: ADMIN, hasLaterStart: false, hasLaterEnd: true }]),
    ).toBe(
      "zet.box holds a later end, which counts instead of yours. Ask them to redeem it.",
    );
  });

  it("says nothing when no admin holds a later date", () => {
    expect(show([])).toBe("");
  });
});

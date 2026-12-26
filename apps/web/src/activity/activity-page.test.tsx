import { createMemoryRouter, RouterProvider } from "react-router";

import { ITEM_KINDS } from "@intuition-box/core/dao/activity";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ActivityPage } from "./activity-page";
import type { Activity, ActivityLinesOptions } from "./use-activity-lines";

/** What the page asks for, last. */
const asked = vi.hoisted(() => ({
  kinds: [] as readonly string[],
  ended: [] as readonly string[],
}));
vi.mock("@/quests/use-quests", () => ({
  useEndedQuests: () => [{ id: "0xq", title: "Ship a video", end: new Date() }],
}));
vi.mock("./use-activity-lines", () => ({
  useActivityLines: ({ kinds, ended }: ActivityLinesOptions): Activity => {
    asked.kinds = kinds ?? [];
    asked.ended = (ended ?? []).map((quest) => quest.id);
    return {
      lines: [],
      isCut: false,
      isLoading: false,
      status: "live",
      isOffline: false,
      nameOf: (address) => address,
      imageOf: () => null,
      isMember: () => false,
      isFresh: () => false,
    };
  },
}));
vi.mock("@/lib/use-auth", () => ({ useAuth: () => ({ user: null }) }));

const open = (address: string) => {
  const router = createMemoryRouter(
    [{ path: "/activity", element: <ActivityPage /> }],
    { initialEntries: [address] },
  );
  render(<RouterProvider router={router} />);
  return router;
};
const pressed = () =>
  screen
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-pressed") === "true")
    .map((b) => b.textContent);

describe("the Activity page", () => {
  beforeEach(() => {
    asked.kinds = [];
  });

  it("shows everything members decide", () => {
    open("/activity");
    expect(pressed()).toEqual(["All"]);
    expect(asked.kinds).toEqual(ITEM_KINDS);
  });

  it("keeps the type in the address, so a link shares it and Back returns to the one before", async () => {
    const router = open("/activity");
    fireEvent.click(screen.getByRole("button", { name: "Quests" }));
    await waitFor(() =>
      expect(router.state.location.search).toBe("?type=quests"),
    );
    // a quest's entries go with it
    expect(asked.kinds).toEqual(["quest", "entry"]);
    expect(pressed()).toEqual(["Quests"]);

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    await act(() => router.navigate(-1));
    await waitFor(() => expect(pressed()).toEqual(["Quests"]));
  });

  it("tells of the quests that ended with the quests, not with the rest", () => {
    open("/activity");
    expect(asked.ended).toEqual(["0xq"]);
    open("/activity?type=quests");
    expect(asked.ended).toEqual(["0xq"]);
    open("/activity?type=values");
    expect(asked.ended).toEqual([]);
  });

  it("opens on the type a link asks for, and on everything when it knows no such type", () => {
    open("/activity?type=budget");
    expect(asked.kinds).toEqual(["budgetLine"]);
    open("/activity?type=payments");
    expect(asked.kinds).toEqual(ITEM_KINDS);
  });

  it("keeps the type pressed when it is pressed again", () => {
    open("/activity?type=values");
    fireEvent.click(screen.getByRole("button", { name: "Values" }));
    expect(pressed()).toEqual(["Values"]);
    expect(asked.kinds).toEqual(["value"]);
  });

  it("covers every kind of item with its types, each once", () => {
    const kinds: string[] = [];
    for (const type of ["quests", "values", "members", "budget"]) {
      open(`/activity?type=${type}`);
      kinds.push(...asked.kinds);
    }
    expect([...kinds].sort()).toEqual([...ITEM_KINDS].sort());
  });
});

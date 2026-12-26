import { MemoryRouter, useLocation } from "react-router";

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { toast, Toaster } from "@waveso/ui/toast";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setSingleKeys } from "@/lib/single-keys";

import { COMMAND_MENU_EVENT } from "./command-menu-trigger";
import { NAV_GROUPS, NAV_PROFILE } from "./nav";
import { Shortcuts } from "./shortcuts";
import { openShortcuts } from "./shortcuts-trigger";

const onSearch = vi.fn<() => void>();

const Address = () => <output>{useLocation().pathname}</output>;
const open = (page = <p>A page with no list</p>) =>
  render(
    <MemoryRouter initialEntries={["/elsewhere"]}>
      {page}
      <Address />
      <Shortcuts />
    </MemoryRouter>,
  );

/** Presses keys one after the other where the focus is, and says whether the last was taken. */
const press = (keys: string, init: KeyboardEventInit = {}) =>
  keys
    .split(" ")
    .map(
      (key) =>
        !fireEvent.keyDown(document.activeElement ?? document.body, {
          key,
          ...init,
        }),
    )
    .at(-1);
const address = () => screen.getByRole("status", { hidden: true }).textContent;
const list = () => screen.queryByRole("dialog", { name: "Keyboard shortcuts" });

beforeEach(() => {
  setSingleKeys(true);
  onSearch.mockReset();
  window.addEventListener(COMMAND_MENU_EVENT, onSearch);
});
afterEach(() => {
  window.removeEventListener(COMMAND_MENU_EVENT, onSearch);
  vi.useRealTimers();
});

const PAGES = [...NAV_GROUPS.flatMap((group) => group.items), NAV_PROFILE];

describe("G and a letter", () => {
  it.each(PAGES.map(({ label, to, keys }) => [label, keys?.join(" "), to]))(
    "goes to %s with %s",
    (_, keys, to) => {
      open();
      expect(press(keys!.toLowerCase())).toBe(true);
      expect(address()).toBe(to);
    },
  );

  it("gives every page a letter of its own, that does nothing alone", () => {
    const letters = PAGES.map(({ keys }) => keys?.[1]);
    expect(new Set(letters).size).toBe(PAGES.length);
    // the composer's, and the ones that move through a list
    expect(letters).not.toContain("C");
    expect(letters).not.toContain("J");
    expect(letters).not.toContain("K");
    open();
    expect(press("q")).toBe(false);
    expect(address()).toBe("/elsewhere");
  });

  it.each([
    ["another key between them", () => press("g x q")],
    ["Shift, which makes a capital", () => press("g Q", { shiftKey: true })],
    ["⌘", () => press("g q", { metaKey: true })],
  ])("goes nowhere with %s", (_, act) => {
    open();
    expect(act()).toBe(false);
    expect(address()).toBe("/elsewhere");
  });

  it("works with Caps Lock on", () => {
    open();
    press("G Q");
    expect(address()).toBe("/quests");
  });

  it("forgets G after a second and a half", () => {
    vi.useFakeTimers();
    open();
    press("g");
    act(() => void vi.advanceTimersByTime(1400));
    press("q");
    expect(address()).toBe("/quests");
    press("g");
    act(() => void vi.advanceTimersByTime(1600));
    expect(press("v")).toBe(false);
    expect(address()).toBe("/quests");
  });

  it("works while a notice is on screen, and with the focus on it", async () => {
    open(<Toaster />);
    act(() => void toast.success("Stake redeemed"));
    const notice = await screen.findByRole("dialog", {
      name: "Stake redeemed",
    });
    // a click anywhere on a notice leaves the focus there
    act(() => notice.focus());
    press("g q");
    expect(address()).toBe("/quests");
  });

  it("is typed in a field, and left to what is open over the page", () => {
    open(<input aria-label="Title" />);
    screen.getByLabelText("Title").focus();
    expect(press("g q")).toBe(false);
    expect(address()).toBe("/elsewhere");
  });

  it.each(["dialog", "listbox", "menu"])(
    "does nothing under an open %s",
    (role) => {
      open(<div role={role} />);
      expect(press("g q")).toBe(false);
      expect(press("?")).toBe(false);
      expect(address()).toBe("/elsewhere");
    },
  );
});

describe("/", () => {
  it("opens the search of the whole app where there is no list", () => {
    open();
    expect(press("/")).toBe(true);
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it("is left to the list on the page, which has a search of its own", () => {
    open(<input data-view-search="" aria-label="Search quests" />);
    expect(press("/")).toBe(false);
    expect(onSearch).not.toHaveBeenCalled();
  });
});

describe("The list of shortcuts", () => {
  it("opens with ?, holds every page's keys, and closes with Escape", async () => {
    open();
    expect(press("?", { shiftKey: true })).toBe(true);
    const pages = within(screen.getByRole("region", { name: "Go to" }));
    for (const { label, keys } of PAGES)
      expect(pages.getByText(label).parentElement?.textContent).toBe(
        `${label}${keys?.join("then")}`,
      );
    press("Escape");
    await waitFor(() => expect(list()).toBeNull());
  });

  it("opens from a button too, and takes the focus itself, so Space turns nothing off", async () => {
    open();
    act(openShortcuts);
    await waitFor(() => expect(document.activeElement).toBe(list()));
  });

  it("turns the single keys off, and keeps it in this browser", () => {
    open();
    press("?");
    fireEvent.click(
      screen.getByRole("switch", { name: "Single-key shortcuts" }),
    );
    expect(localStorage.getItem("quest:single-keys")).toBe("off");
    const isDimmed = (label: string) =>
      !!screen.getByText(label).parentElement!.querySelector(".opacity-30");
    expect(isDimmed("Quests")).toBe(true);
    expect(isDimmed("Search")).toBe(false);
  });

  it("follows a change made in another tab", () => {
    open();
    press("?");
    const isOn = () =>
      screen.getByRole("switch").getAttribute("aria-checked") === "true";
    expect(isOn()).toBe(true);
    act(() => {
      localStorage.setItem("quest:single-keys", "off");
      window.dispatchEvent(new StorageEvent("storage"));
    });
    expect(isOn()).toBe(false);
  });

  it("stays off on this page where the browser keeps nothing", () => {
    const refuse = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });
    setSingleKeys(false);
    refuse.mockRestore();
    open();
    expect(press("g q")).toBe(false);
  });

  it("answers no letter once they are off, and still opens from the command menu", () => {
    setSingleKeys(false);
    open();
    expect(press("?")).toBe(false);
    expect(press("/")).toBe(false);
    expect(press("g q")).toBe(false);
    expect(address()).toBe("/elsewhere");
    act(openShortcuts);
    fireEvent.click(
      screen.getByRole("switch", { name: "Single-key shortcuts" }),
    );
    expect(localStorage.getItem("quest:single-keys")).toBeNull();
  });
});

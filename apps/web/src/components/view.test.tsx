import { MemoryRouter, useLocation } from "react-router";

import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { toast, Toaster } from "@waveso/ui/toast";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PeekedPageContext } from "./peeked-page-context";
import { StageView } from "./stage-view";
import { newest, type ViewItem, type ViewType } from "./view-items";

const TYPE: ViewType<ViewItem> = {
  noun: "things",
  stages: {
    live: { label: "Live", first: newest },
    ended: { label: "Ended", first: newest },
  },
  mine: { proposed: "Mine", backed: "Backed" },
  orders: { next: "Next" },
};
const item = (id: string, day: number, stage: ViewItem["stage"]): ViewItem => ({
  id,
  title: `Thing ${id}`,
  description: "",
  stage,
  createdAt: `2026-12-0${day}T00:00:00Z`,
  startDate: "",
  endDate: "",
  proposer: "0x0",
});
const ITEMS = [
  item("a", 3, "live"),
  item("b", 2, "live"),
  item("c", 1, "ended"),
];

const Address = () => {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
};
const page = (at: string, type = TYPE, items = ITEMS, isLoading = false) => (
  <MemoryRouter initialEntries={[at]}>
    <StageView
      type={type}
      items={items}
      isLoading={isLoading}
      empty={() => null}
      href={({ id }) => `/things/${id}`}
      properties={() => null}
      peek={(id) => (
        <>
          <p>The page of {id}</p>
          <input aria-label={`Stake on ${id}`} />
        </>
      )}
    />
    <Address />
  </MemoryRouter>
);
const open = (at = "/things", type = TYPE) => render(page(at, type));

const link = (id: string) => screen.getByRole("link", { name: `Thing ${id}` });
const peek = () => screen.queryByRole("complementary");
const isPeekingAt = (id: string) =>
  within(screen.getByRole("complementary", { name: `Thing ${id}` })).getByText(
    `The page of ${id}`,
  ) && link(id).getAttribute("aria-current") === "true";
/** Presses a key where the focus is, and says whether the view took it. */
const press = (key: string, init: KeyboardEventInit = {}) =>
  !fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
/** Moves the pointer over an item. */
const pointAt = (id: string) => {
  const item = link(id).closest("li");
  if (!item) throw new Error("an item is a list item");
  fireEvent.mouseOver(item);
  fireEvent.pointerMove(item);
};
/** Presses a button with the pointer, which leaves the focus on it. */
const click = (button: HTMLElement) => {
  fireEvent.mouseOver(button);
  fireEvent.pointerDown(button);
  button.focus();
  fireEvent.click(button);
};
/** Long enough for a held key, or the address, to come to rest. */
const rest = () => act(() => void vi.advanceTimersByTime(300));
const address = () => screen.getByRole("status").textContent;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("The peek", () => {
  it("opens with Space on the item in focus, and closes with it, the focus back on the item", () => {
    open();
    expect(peek()).toBeNull();
    press("j");
    expect(press(" ")).toBe(true);
    expect(isPeekingAt("a")).toBe(true);
    expect(document.activeElement).toBe(peek());
    press(" ");
    expect(peek()).toBeNull();
    expect(document.activeElement).toBe(link("a"));
  });

  it("moves with J and K through every stage, and stops at both ends", () => {
    open("/things?peek=a");
    expect(isPeekingAt("a")).toBe(true);
    expect(press("k")).toBe(false);
    press("j");
    rest();
    expect(isPeekingAt("b")).toBe(true);
    press("j");
    rest();
    expect(isPeekingAt("c")).toBe(true);
    expect(within(peek()!).getByText("3 of 3")).toBeTruthy();
    expect(press("j")).toBe(false);
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    rest();
    expect(isPeekingAt("b")).toBe(true);
  });

  it("follows a held key once it rests: the item is marked at once, its page waits", () => {
    open("/things?peek=a");
    rest();
    press("j");
    expect(isPeekingAt("b")).toBe(true);
    press("j", { repeat: true });
    expect(link("c").getAttribute("aria-current")).toBe("true");
    expect(screen.getByText("The page of b")).toBeTruthy();
    rest();
    expect(isPeekingAt("c")).toBe(true);
  });

  it("looks where the pointer or the keys went last", () => {
    open();
    const peeksAt = (id: string) => {
      press(" ");
      rest();
      expect(isPeekingAt(id)).toBe(true);
      press(" ");
      expect(peek()).toBeNull();
    };
    pointAt("a");
    peeksAt("a");
    // the focus is back on "a"
    pointAt("c");
    peeksAt("c");
    press("k");
    peeksAt("b");
    // moved while the panel is open, the pointer still on "a"
    pointAt("a");
    press(" ");
    press("j");
    rest();
    press(" ");
    peeksAt("b");
  });

  it("takes Space from the button a click left in focus, not from one the keys went to", () => {
    open();
    const bar = within(
      screen.getByRole("heading", { name: /Ended/ }),
    ).getByRole("button");
    click(bar);
    // with nothing to look at, it is the button's
    expect(press(" ")).toBe(false);
    pointAt("b");
    expect(press(" ")).toBe(true);
    rest();
    expect(isPeekingAt("b")).toBe(true);
    click(bar);
    expect(press(" ")).toBe(true);
    expect(peek()).toBeNull();

    press("Tab");
    bar.focus();
    pointAt("b");
    expect(press(" ")).toBe(false);
  });

  it("goes from the bar of a stage to the items beside it", () => {
    open();
    const bar = (name: RegExp) =>
      within(screen.getByRole("heading", { name })).getByRole("button");
    for (const [from, key, to] of [
      [/Ended/, "j", "c"],
      [/Ended/, "k", "b"],
      [/Live/, "j", "a"],
    ] as const) {
      act(() => bar(from).focus());
      expect(press(key)).toBe(true);
      expect(document.activeElement).toBe(link(to));
    }
    // nothing stands above the first one
    act(() => bar(/Live/).focus());
    expect(press("k")).toBe(false);
    expect(document.activeElement).toBe(bar(/Live/));
  });

  it("does one thing for one press of Enter, however long it is held", () => {
    open();
    // on the button that peeks, which the browser clicks as Enter goes down
    const button = screen.getByRole("button", { name: "Peek at Thing b" });
    act(() => button.focus());
    expect(press("Enter")).toBe(false);
    fireEvent.click(button);
    expect(isPeekingAt("b")).toBe(true);
    press("Enter", { repeat: true });
    expect(address()).toBe("/things");
    press("Escape");

    // in the search, it lands on the first item found, which a link would open
    act(() => screen.getByRole("searchbox").focus());
    expect(press("Enter")).toBe(true);
    expect(document.activeElement).toBe(link("a"));
    expect(press("Enter", { repeat: true })).toBe(true);
    fireEvent.keyUp(link("a"), { key: "Enter" });
    // the next press is the link's
    expect(press("Enter")).toBe(false);
  });

  it("leaves Space with Shift to the browser, which scrolls up", () => {
    open();
    pointAt("a");
    expect(press(" ", { shiftKey: true })).toBe(false);
    expect(peek()).toBeNull();
  });

  it("answers from a slider, where no letter goes", () => {
    open("/things?peek=a");
    const slider = document.createElement("input");
    slider.type = "range";
    document.body.append(slider);
    slider.focus();
    expect(press("Escape")).toBe(true);
    expect(peek()).toBeNull();
    slider.focus();
    expect(press("j")).toBe(true);
    expect(document.activeElement).toBe(link("a"));
    slider.focus();
    pointAt("b");
    expect(press(" ")).toBe(true);
    expect(isPeekingAt("b")).toBe(true);
    slider.remove();
  });

  it("closes with the button of the item it shows", () => {
    open("/things?peek=b");
    const button = () =>
      screen.getByRole("button", { name: "Peek at Thing b" });
    expect(button().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(button());
    expect(peek()).toBeNull();
    expect(button().getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps an item that leaves the list, with what one typed, until one closes it", () => {
    const { rerender } = open("/things?peek=b");
    const typed = () =>
      screen.queryByRole<HTMLInputElement>("textbox", { name: "Stake on b" });
    fireEvent.change(typed()!, { target: { value: "0.5" } });
    const without = ITEMS.filter(({ id }) => id !== "b");
    rerender(page("/things?peek=b", TYPE, without));
    expect(typed()?.value).toBe("0.5");
    // it has no place in the list any more
    expect(within(peek()!).queryByText(/^\d of \d$/)).toBeNull();
    press("Escape");
    expect(peek()).toBeNull();
    // the focus isn't lost: the keys go on from the list
    expect(document.activeElement?.contains(link("a"))).toBe(true);
    press("j");
    expect(document.activeElement).toBe(link("a"));
  });

  it("tells the address of the page it shows, once it rests, and that it closed", () => {
    const seen: string[] = [];
    render(
      <PeekedPageContext value={(href) => void seen.push(href)}>
        {page("/things?peek=a")}
      </PeekedPageContext>,
    );
    rest();
    expect(seen.at(-1)).toBe("/things/a");
    // a held key passes over b
    press("j");
    press("j");
    rest();
    expect(seen.at(-1)).toBe("/things/c");
    press("Escape");
    expect(seen.at(-1)).toBe("");
  });

  it("goes on from an item that left the list, to the ones that are there", () => {
    const { rerender } = open("/things?peek=b");
    rerender(page("/things?peek=b", TYPE, [ITEMS[0], ITEMS[2]]));
    press("j");
    rest();
    expect(isPeekingAt("a")).toBe(true);
  });

  it("skips the items of a folded stage", () => {
    open("/things?peek=b");
    fireEvent.click(
      within(screen.getByRole("heading", { name: /Ended/ })).getByRole(
        "button",
      ),
    );
    expect(within(peek()!).getByText("2 of 2")).toBeTruthy();
    expect(press("j")).toBe(false);
  });

  it("is in the address, once it rests, and leaves it as it closes", () => {
    open("/things?order=newest");
    fireEvent.click(screen.getByRole("button", { name: "Peek at Thing b" }));
    expect(isPeekingAt("b")).toBe(true);
    rest();
    expect(address()).toBe("/things?order=newest&peek=b");
    press("Escape");
    rest();
    expect(address()).toBe("/things?order=newest");
  });

  it("goes to the page with Enter or its link", () => {
    open("/things?peek=b");
    expect(
      screen.getByRole("link", { name: "Open the page" }).getAttribute("href"),
    ).toBe("/things/b");
    act(() => peek()?.focus());
    press("Enter");
    expect(address()).toBe("/things/b");
  });

  it("lets a click on an item go to its page, and moves with one while it is open", () => {
    const { unmount } = open();
    fireEvent.click(link("a"));
    expect(address()).toBe("/things/a");
    unmount();

    open("/things?peek=a");
    fireEvent.click(link("b"));
    rest();
    expect(isPeekingAt("b")).toBe(true);
    expect(address()).toBe("/things?peek=b");
    // the one it shows already
    fireEvent.click(link("b"));
    expect(address()).toBe("/things/b");
  });

  it("peeks with ⌥ and a click, and leaves ⌘ and Shift to the browser", () => {
    open();
    fireEvent.click(link("a"), { altKey: true });
    expect(isPeekingAt("a")).toBe(true);
    for (const key of ["metaKey", "ctrlKey", "shiftKey"]) {
      const click = createEvent.click(link("b"), { [key]: true });
      // jsdom would follow the link, which the browser opens in a new tab
      window.addEventListener("click", (e) => e.preventDefault(), {
        once: true,
      });
      fireEvent(link("b"), click);
    }
    expect(isPeekingAt("a")).toBe(true);
  });

  it("leaves the keys to a field, and closes from one of its own with Escape", () => {
    open("/things?peek=a");
    act(() => screen.getByRole("searchbox").focus());
    for (const key of ["j", "k", " ", "Escape"]) expect(press(key)).toBe(false);
    expect(isPeekingAt("a")).toBe(true);

    const field = screen.getByRole("textbox", { name: "Stake on a" });
    fireEvent.change(field, { target: { value: "0.5" } });
    act(() => field.focus());
    expect(press("j")).toBe(false);
    press("Escape");
    expect(peek()).toBeNull();
    // what was typed waits for the next look
    press(" ");
    expect(screen.getByDisplayValue("0.5")).toBeTruthy();
  });

  it("closes with Escape though a tooltip in it takes the key", () => {
    open("/things?peek=a");
    const take = (e: Event) => e.stopPropagation();
    document.addEventListener("keydown", take);
    press("Escape");
    document.removeEventListener("keydown", take);
    expect(peek()).toBeNull();
  });

  it("leaves Space to a button of its own", () => {
    open("/things?peek=a");
    click(screen.getByRole("button", { name: "Next" }));
    expect(press(" ")).toBe(false);
  });

  it("opens, or closes, once while Space is held", () => {
    open();
    press("j");
    press(" ");
    expect(press(" ", { repeat: true })).toBe(true);
    expect(isPeekingAt("a")).toBe(true);
    press(" ");
    expect(press(" ", { repeat: true })).toBe(true);
    expect(peek()).toBeNull();
  });

  it("answers under a notice, which takes no key", async () => {
    vi.useRealTimers();
    open("/things?peek=a");
    render(<Toaster />);
    act(() => void toast.success("It is on its way to the graph"));
    // Base UI calls it a dialog
    expect(await screen.findByRole("dialog")).toBeTruthy();
    for (const key of ["j", "k", "Escape", "/"]) expect(press(key)).toBe(true);
  });

  it("leaves the keys to what stands over the page", () => {
    open("/things?peek=a");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    for (const key of ["j", " ", "Escape", "Enter"])
      expect(press(key)).toBe(false);
    dialog.remove();
    expect(isPeekingAt("a")).toBe(true);
  });

  it("stays open when Escape closes a notice", () => {
    open("/things?peek=a");
    render(<Toaster />);
    act(() => void toast.success("Stake redeemed"));
    const notice = screen.getByRole("dialog", { name: "Stake redeemed" });
    act(() => notice.focus());
    press("Escape");
    expect(notice.hasAttribute("data-ending-style")).toBe(true);
    expect(isPeekingAt("a")).toBe(true);
  });

  it("works on a board as well", () => {
    open("/things?layout=board");
    fireEvent.click(screen.getByRole("button", { name: "Peek at Thing c" }));
    expect(isPeekingAt("c")).toBe(true);
    press("k");
    rest();
    expect(isPeekingAt("b")).toBe(true);
  });

  it("stays closed for an item the view doesn't have", () => {
    open("/things?peek=nothing");
    expect(peek()).toBeNull();
  });
});

describe("Cards", () => {
  const bar = (name: RegExp) => screen.getByRole("button", { name });
  /** What Display offers, the one in use with a dot. */
  const layouts = () => {
    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    return within(screen.getByRole("group", { name: "Layout" }))
      .getAllByRole("button")
      .map(
        (b) =>
          `${b.textContent}${b.getAttribute("aria-pressed") === "true" ? "•" : ""}`,
      );
  };

  it("stand under the bar of each stage, which folds, and the keys go through them", () => {
    open("/things?layout=cards");
    press("j");
    expect(document.activeElement).toBe(link("a"));
    fireEvent.click(bar(/^Live ?2$/));
    expect(screen.queryByRole("link", { name: "Thing a" })).toBeNull();
    act(() => (document.activeElement as HTMLElement).blur());
    press("j");
    expect(document.activeElement).toBe(link("c"));
  });

  it("stand beside the peek while it is open", () => {
    open("/things?layout=cards&peek=b");
    const beside = () => link("b").closest("ul")?.parentElement?.dataset;
    expect(isPeekingAt("b")).toBe(true);
    expect(beside()).toHaveProperty("peeking");
    press("Escape");
    expect(beside()).not.toHaveProperty("peeking");
  });

  it("are one of three layouts", () => {
    open("/things?layout=cards");
    expect(layouts()).toEqual(["List", "Board", "Cards•"]);
  });

  it("take the place of a board where it would have one column", () => {
    const { live } = TYPE.stages;
    open("/things?layout=board", { ...TYPE, stages: { live } });
    expect(layouts()).toEqual(["List", "Cards•"]);
    expect(bar(/^Live ?2$/)).toBeTruthy();
  });
});

describe("The search of a view", () => {
  const field = () => screen.getByRole<HTMLInputElement>("searchbox");

  it("takes the focus with /, what it held picked to be typed over", () => {
    open("/things?q=thing");
    press("j");
    expect(press("/")).toBe(true);
    expect(document.activeElement).toBe(field());
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 5]);
    // there it is a character
    expect(press("/")).toBe(false);
  });

  it("closes the peek, which may be over it", () => {
    open("/things?peek=b");
    press("/");
    expect(peek()).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it.each(["Enter", "ArrowDown"])(
    "leads to the first item found with %s",
    (key) => {
      open();
      act(() => field().focus());
      fireEvent.change(field(), { target: { value: "c" } });
      expect(press(key)).toBe(true);
      expect(document.activeElement).toBe(link("c"));
    },
  );

  it("keeps the focus when nothing is found, or while a word is composed", () => {
    open();
    act(() => field().focus());
    expect(press("Enter", { isComposing: true })).toBe(false);
    fireEvent.change(field(), { target: { value: "nothing like it" } });
    expect(press("Enter")).toBe(false);
    expect(document.activeElement).toBe(field());
  });
});

describe("What a view says of what it is narrowed to", () => {
  /** What a screen reader is told as the list changes. */
  const said = () =>
    [...document.querySelectorAll("[aria-live=polite]")]
      .map((part) => part.textContent)
      .join("");
  const search = (value: string) =>
    fireEvent.change(screen.getByRole("searchbox"), { target: { value } });

  it("is how many are left, none too, and nothing when it isn't", () => {
    open();
    expect(said()).toBe("");
    search("thing");
    expect(said()).toBe("3 found");
    search("nobody");
    expect(said()).toBe("0 found");
    search("");
    expect(said()).toBe("");
  });

  it("speaks of stages where there are several", () => {
    const { live } = TYPE.stages;
    const { unmount } = open("/things?q=nobody");
    expect(screen.getByText(/, in every stage\.$/)).toBeTruthy();
    unmount();
    open("/things?q=nobody", { ...TYPE, stages: { live } });
    expect(screen.getByText(/look at everyone’s\.$/)).toBeTruthy();
  });

  it("waits for the stakes to say what one backed, and says when they can't be read", () => {
    const support = (value: ViewItem["support"]) =>
      ITEMS.map((item) => ({ ...item, support: value }));
    const at = "/things?mine=backed";
    const { rerender } = render(page(at, TYPE, support(undefined)));
    expect(screen.getByRole("status", { name: "Reading things" })).toBeTruthy();
    rerender(page(at, TYPE, support(null)));
    expect(screen.getByText("Your stakes couldn’t be read")).toBeTruthy();
    const none = { for: 0n, against: 0n, backers: 0, mine: null };
    rerender(page(at, TYPE, support(none)));
    expect(screen.getByText("No things match")).toBeTruthy();
    rerender(page(at, TYPE, support({ ...none, mine: "for" })));
    expect(link("a")).toBeTruthy();
  });
});

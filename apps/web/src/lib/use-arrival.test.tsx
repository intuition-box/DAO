import { useRef } from "react";
import { MemoryRouter, useNavigate } from "react-router";

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useArrival } from "./use-arrival";

const scrolled = vi.fn<(id: string) => void>();
/** What the browser does when the page's body changes size. */
let grow: () => void;
const standIn = globalThis.ResizeObserver;

function Page() {
  const body = useRef<HTMLDivElement>(null);
  useArrival(body);
  const navigate = useNavigate();
  return (
    <div ref={body}>
      <button onClick={() => void navigate("#activity")}>
        To the activity
      </button>
      <button onClick={() => void navigate(-1)}>Back</button>
      <section id="results" />
      <section id="activity" />
      <h2 id="who-signs">Who signs</h2>
      <button id="save">Save</button>
    </div>
  );
}
let visits = 0;
/** Opens the page as a browser does: each visit has a key of its own, the first one too. */
const open = (hash: string) =>
  render(
    <MemoryRouter
      initialEntries={[
        { pathname: "/quests/0x1c", hash, key: `visit-${visits++}` },
      ]}
    >
      <Page />
    </MemoryRouter>,
  );

beforeEach(() => {
  scrolled.mockReset();
  // jsdom lays nothing out: it has neither
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this.id);
  };
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      grow = () => callback([], this);
    }
    observe() {}
    unobserve() {}
    disconnect() {
      grow = () => {};
    }
  };
});
afterEach(() => {
  // the setup's stand-in can be replaced, not redefined
  globalThis.ResizeObserver = standIn;
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

describe("useArrival", () => {
  it("brings the section named in sight, and keeps it there while the page grows", () => {
    open("#activity");
    act(() => grow());
    expect(scrolled.mock.calls).toEqual([["activity"], ["activity"]]);
  });

  it("lets go once the reader moves", () => {
    open("#activity");
    fireEvent.wheel(window);
    act(() => grow());
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("holds a section one goes to from the page, each time", () => {
    open("");
    const link = screen.getByText("To the activity");
    fireEvent.click(link);
    act(() => grow());
    expect(scrolled).toHaveBeenCalledTimes(2);
    fireEvent.click(link);
    expect(scrolled).toHaveBeenCalledTimes(3);
  });

  it("leaves a visit the reader moved on to the router, when they come back to it", () => {
    open("#activity");
    fireEvent.pointerDown(window);
    fireEvent.click(screen.getByText("To the activity"));
    scrolled.mockReset();
    fireEvent.click(screen.getByText("Back"));
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("moves the focus to the section named, without letting the focus scroll the page (ADR 0214)", async () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    open("#activity");
    const section = document.getElementById("activity");
    await waitFor(() => expect(document.activeElement).toBe(section));
    // the hold brings it into sight: the focus moves nothing
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("lets a section or a heading take the focus from a script only: the Tab key still passes it by", async () => {
    open("#who-signs");
    const heading = screen.getByRole("heading", { name: "Who signs" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading.getAttribute("tabindex")).toBe("-1");
  });

  it("leaves a control the Tab key reaches as it is", async () => {
    open("#save");
    const save = screen.getByRole("button", { name: "Save" });
    await waitFor(() => expect(document.activeElement).toBe(save));
    expect(save.hasAttribute("tabindex")).toBe(false);
  });

  it("moves no focus on a visit the reader moved on, when they come back to it", async () => {
    open("#activity");
    fireEvent.pointerDown(window);
    fireEvent.click(screen.getByText("To the activity"));
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("activity")),
    );
    const back = screen.getByText("Back");
    back.focus();
    fireEvent.click(back);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(document.activeElement).toBe(back);
  });

  it("stays at the top without a section, or with one the page doesn't have", () => {
    open("");
    open("#nowhere");
    expect(scrolled).not.toHaveBeenCalled();
  });
});

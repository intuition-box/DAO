import { MemoryRouter } from "react-router";

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HowItWorks } from "./how-it-works";

const open = () =>
  render(
    <MemoryRouter>
      <HowItWorks onDone={() => {}} />
    </MemoryRouter>,
  );
const title = () => screen.getByRole("heading", { level: 2 }).textContent;
/** In small steps: the next beat's clock starts once React has shown it, after `act`. */
const wait = (seconds: number) => {
  for (let i = 0; i < seconds * 10; i++)
    act(() => void vi.advanceTimersByTime(100));
};
const next = () =>
  fireEvent.click(screen.getByRole("button", { name: "Next" }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("the explanation, while it plays", () => {
  it("leaves the time to read a screen before the next one", () => {
    open();
    const first = title();
    // over a hundred words
    wait(25);
    expect(title()).toBe(first);
    wait(15);
    expect(title()).toBe("Direct voting: everyone votes on everything");
  });

  it("moves on sooner from a shorter one", () => {
    open();
    next();
    // 77 words
    wait(24);
    expect(title()).toBe("Delegated voting: one person votes for you");
  });

  it("moves through the steps of the scene as fast as before", () => {
    open();
    for (let i = 0; i < 3; i++) next();
    const now = () =>
      document
        .querySelector('[aria-current="step"]')
        ?.getAttribute("aria-label");
    const step = now();
    wait(5.5);
    expect(now()).not.toBe(step);
    expect(title()).toBe("The third way: liquid voting");
  });

  it("holds no text screen for more than 45 seconds", () => {
    open();
    const last = "The last word is yours, within limits you set";
    while (title() !== last) {
      const now = title();
      // the scene goes by its steps
      if (now === "The third way: liquid voting") next();
      for (let s = 0; s < 45 && title() === now; s++) wait(1);
      expect(title()).not.toBe(now);
    }
  });

  it("stays where it is once paused", () => {
    open();
    const first = title();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    wait(120);
    expect(title()).toBe(first);
  });
});

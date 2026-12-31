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
const title = () => document.querySelector("h2")?.textContent;
/** In small steps: the next beat's clock starts once React has shown it, after `act`. */
const wait = (seconds: number) => {
  for (let i = 0; i < seconds * 2; i++)
    act(() => void vi.advanceTimersByTime(500));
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
  }, 15_000);
  it("stays where it is once paused", () => {
    open();
    const first = title();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    wait(120);
    expect(title()).toBe(first);
  });

  it("resumes the last screen without restarting when paused", () => {
    open();

    fireEvent.click(
      screen.getByRole("button", {
        name: /The quest: The last word is yours/i,
      }),
    );

    const last = title();
    expect(last).toBe("The last word is yours, within limits you set");

    wait(2);

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    expect(title()).toBe(last);
  });
  it("restarts from the beginning after the final screen finishes", () => {
    open();
    const first = title();

    fireEvent.click(
      screen.getByRole("button", {
        name: /The quest: The last word is yours/i,
      }),
    );

    expect(title()).toBe("The last word is yours, within limits you set");

    wait(60);

    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    expect(title()).toBe(first);
  });
});

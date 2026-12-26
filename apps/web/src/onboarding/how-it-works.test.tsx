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
const wait = (seconds: number) =>
  act(() => void vi.advanceTimersByTime(seconds * 1000));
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

  it("stays where it is once paused", () => {
    open();
    const first = title();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    wait(120);
    expect(title()).toBe(first);
  });
});

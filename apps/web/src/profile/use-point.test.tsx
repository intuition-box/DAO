import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { usePoint } from "./use-point";

function Watched({ onPoint }: { onPoint: (on: boolean) => void }) {
  const el = usePoint<HTMLDivElement>(onPoint);
  return (
    <div ref={el} data-testid="watched">
      <button type="button">Inside</button>
    </div>
  );
}

const watch = () => {
  const onPoint = vi.fn<(on: boolean) => void>();
  const view = render(<Watched onPoint={onPoint} />);
  return { onPoint, view };
};
const watched = () => screen.getByTestId("watched");
const inside = () => screen.getByRole("button", { name: "Inside" });
/**
 * What the browser sends: a move or a press bubbles up from what is under
 * the pointer; entering and leaving do not bubble.
 */
const send = (el: HTMLElement, type: string) =>
  act(() => {
    el.dispatchEvent(new Event(type, { bubbles: !/enter|leave/.test(type) }));
  });

describe("usePoint", () => {
  it("lights the element once the pointer moves on it", () => {
    const { onPoint } = watch();
    send(inside(), "pointermove");
    expect(onPoint.mock.calls).toEqual([[true]]);
  });

  it("lights it once until the pointer leaves, however often it moves", () => {
    const { onPoint } = watch();
    send(watched(), "pointerenter");
    send(inside(), "pointermove");
    send(inside(), "pointermove");
    send(inside(), "pointerdown");
    expect(onPoint.mock.calls).toEqual([[true]]);
    send(watched(), "pointerleave");
    expect(onPoint.mock.calls).toEqual([[true], [false]]);
  });

  it("lights the element when the pointer presses on it, as a tap does", () => {
    const { onPoint } = watch();
    send(inside(), "pointerdown");
    expect(onPoint.mock.calls).toEqual([[true]]);
  });

  it("lights nothing when the element only comes under a resting pointer, as the page scrolls", () => {
    const { onPoint } = watch();
    send(watched(), "pointerenter");
    expect(onPoint).not.toHaveBeenCalled();
  });

  it("reports nothing when the pointer leaves an element it never moved on", () => {
    const { onPoint } = watch();
    send(watched(), "pointerenter");
    send(watched(), "pointerleave");
    expect(onPoint).not.toHaveBeenCalled();
    // the focus lit it: a resting pointer the page scrolls away leaves it lit
    send(inside(), "focusin");
    send(watched(), "pointerenter");
    send(watched(), "pointerleave");
    expect(onPoint.mock.calls).toEqual([[true]]);
  });

  it("lights the element again when the pointer comes back and moves on it", () => {
    const { onPoint } = watch();
    send(inside(), "pointermove");
    send(watched(), "pointerleave");
    send(watched(), "pointerenter");
    send(inside(), "pointermove");
    expect(onPoint.mock.calls).toEqual([[true], [false], [true]]);
  });

  it("follows the keyboard focus", () => {
    const { onPoint } = watch();
    send(inside(), "focusin");
    send(inside(), "focusout");
    expect(onPoint.mock.calls).toEqual([[true], [false]]);
  });

  it("stops listening once unmounted", () => {
    const { onPoint, view } = watch();
    const el = watched();
    view.unmount();
    send(el, "focusin");
    send(el, "pointermove");
    send(el, "pointerdown");
    expect(onPoint).not.toHaveBeenCalled();
  });
});

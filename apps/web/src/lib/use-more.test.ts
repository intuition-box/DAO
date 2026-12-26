import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useMore } from "./use-more";

/** What the end of the list tells once it comes near the screen. */
let near: () => void;
const stub = () =>
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
        near = () => tell([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
const render = (count: number) =>
  renderHook(
    (props: { count: number }) => {
      const more = useMore(props.count, 24);
      // as the element after the list does
      more.end.current = document.createElement("div");
      return more;
    },
    { initialProps: { count } },
  );

afterEach(() => vi.unstubAllGlobals());

describe("useMore", () => {
  it("shows a page, and another each time the end comes near, up to all of them", () => {
    stub();
    const { result } = render(60);
    expect(result.current.shown).toBe(24);
    act(() => near());
    expect(result.current.shown).toBe(48);
    act(() => near());
    expect(result.current.shown).toBe(60);
  });

  it("starts over for another search", () => {
    stub();
    const { result } = render(60);
    act(() => near());
    act(() => result.current.restart());
    expect(result.current.shown).toBe(24);
  });

  it("shows whole pages up to the least it is asked for, and goes on from there", () => {
    stub();
    const { result } = renderHook(() => {
      const more = useMore(100, 24, 50);
      more.end.current = document.createElement("div");
      return more;
    });
    expect(result.current.shown).toBe(72);
    act(() => near());
    expect(result.current.shown).toBe(96);
    act(() => near());
    expect(result.current.shown).toBe(100);
  });

  it("shows everything where the browser can't tell", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    expect(render(60).result.current.shown).toBe(60);
  });
});

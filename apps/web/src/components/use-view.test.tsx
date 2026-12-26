import { MemoryRouter, useLocation, useNavigate } from "react-router";

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useView } from "./use-view";
import {
  STAGE_VIEW,
  type StageViewState,
  type ViewAddress,
} from "./view-state";

const render = (
  at = "/quests",
  address: ViewAddress<StageViewState> = STAGE_VIEW,
) =>
  renderHook(
    () => ({
      view: useView(address),
      query: useLocation().search,
      path: useLocation().pathname,
      navigate: useNavigate(),
    }),
    {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={["/", at]} initialIndex={1}>
          {children}
        </MemoryRouter>
      ),
    },
  );

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("useView", () => {
  it("answers each letter, and writes the address once the typing rests", () => {
    const { result } = render();
    act(() => result.current.view.search("vid"));
    expect(result.current.view.q).toBe("vid");
    expect(result.current.query).toBe("");
    act(() => result.current.view.search("video"));
    act(() => void vi.advanceTimersByTime(300));
    expect(result.current.query).toBe("?q=video");
    expect(result.current.view.q).toBe("video");
  });

  it("keeps the letters typed while the address catches up", () => {
    const { result } = render();
    act(() => result.current.view.search("vid"));
    act(() => {
      vi.advanceTimersByTime(300);
      result.current.view.search("video");
    });
    expect(result.current.view.q).toBe("video");
    act(() => void vi.advanceTimersByTime(300));
    expect(result.current.query).toBe("?q=video");
  });

  it("goes back to the stage before, and out of a search as one step", () => {
    const { result } = render();
    act(() => result.current.view.change({ stage: "proposed" }));
    act(() => result.current.view.search("video"));
    act(() => void vi.advanceTimersByTime(300));
    expect(result.current.query).toBe("?stage=proposed&q=video");
    act(() => void result.current.navigate(-1));
    // the page as it was, not the one before it
    expect(result.current.path).toBe("/quests");
    expect(result.current.query).toBe("");
    expect(result.current.view).toMatchObject({ view: { stage: null }, q: "" });
    // and stays there: nothing typed waits to be written
    act(() => void vi.advanceTimersByTime(600));
    expect(result.current.query).toBe("");
  });

  it("leaves no step to go back through without tabs", () => {
    const { result } = render("/quests", { ...STAGE_VIEW, tab: null });
    act(() => result.current.view.change({ stage: "proposed" }));
    expect(result.current.query).toBe("?stage=proposed");
    act(() => void result.current.navigate(-1));
    expect(result.current.path).toBe("/");
  });

  it("takes the search a link brings", () => {
    const { result } = render("/quests?q=old");
    act(() => void result.current.navigate("/quests?q=new"));
    expect(result.current.view.q).toBe("new");
  });
});

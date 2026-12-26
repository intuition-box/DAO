import { MemoryRouter } from "react-router";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LineDetail, LineLink, LineToggle, ViewLine } from "./view-line";
import { ViewPeekContext } from "./view-peek-context";

const onPeek = vi.fn<(id: string) => void>();
const BOOKS = { href: "/values/books", title: "Open books" };

/** Lines in a list, with a peek beside it unless told. */
const show = (lines: React.ReactNode, peeked: string | null = "") =>
  render(
    <MemoryRouter>
      <ViewPeekContext value={peeked === null ? null : { peeked, onPeek }}>
        <ul>{lines}</ul>
      </ViewPeekContext>
    </MemoryRouter>,
  );
const about = (
  <ViewLine id="a" opens={BOOKS} media={null} end={<a href="/tx">now</a>}>
    <a href="/members/zet">zet.box</a> backed <LineLink>Open books</LineLink>
  </ViewLine>
);
const several = (
  <ViewLine id="b" media={null} detail={<LineDetail>Open door</LineDetail>}>
    zet.box backed <LineToggle>2 values</LineToggle>
  </ViewLine>
);
/** What the keys land on in a line, which covers it. */
const opener = (id: string) =>
  document.querySelector(`[data-view-item="${id}"] [data-view-opener]`);

describe("A line of a view", () => {
  it("opens with the link to what it is about, among its other links", () => {
    show(about);
    const link = screen.getByRole("link", { name: "Open books" });
    expect(link.getAttribute("href")).toBe(BOOKS.href);
    expect(opener("a")).toBe(link);
    expect(screen.getAllByRole("link")).toHaveLength(3);
  });

  it("peeks with its button, or ⌥ and a click, and with any click once the peek is open", () => {
    const { unmount } = show(about);
    fireEvent.click(screen.getByRole("button", { name: "Peek at Open books" }));
    const link = () => screen.getByRole("link", { name: "Open books" });
    fireEvent.click(link(), { altKey: true });
    expect(onPeek.mock.calls).toEqual([["a"], ["a"]]);
    unmount();
    onPeek.mockClear();

    show(about, "another");
    fireEvent.click(link());
    expect(onPeek).toHaveBeenCalledWith("a");
  });

  it("is marked while it is in the peek", () => {
    show(about, "a");
    expect(opener("a")?.getAttribute("aria-current")).toBe("true");
  });

  it("opens with its toggle when it is about several things, with nothing to peek at", () => {
    show(several);
    const toggle = screen.getByRole("button", { name: "2 values" });
    expect(opener("b")).toBe(toggle);
    expect(screen.getAllByRole("button")).toEqual([toggle]);
    fireEvent.click(toggle);
    expect(within(screen.getAllByRole("list")[1]).getByText("Open door")).toBe(
      screen.getByText("Open door"),
    );
  });

  it("leaves its toggle beside its link when it has both", () => {
    show(
      <ViewLine id="c" opens={BOOKS} media={null} detail={<li>One</li>}>
        cast <LineToggle>1 voice</LineToggle> on <LineLink>Open books</LineLink>
      </ViewLine>,
    );
    expect(opener("c")?.textContent).toBe("Open books");
  });

  it("leads out of the app in a new tab, with nothing to peek at", () => {
    const opens = { ...BOOKS, href: "https://scan/tx/1", isExternal: true };
    show(
      <ViewLine id="c" opens={opens} media={null}>
        <LineLink>Open books</LineLink>
      </ViewLine>,
    );
    const link = screen.getByRole("link", { name: "Open books" });
    expect(link.getAttribute("href")).toBe("https://scan/tx/1");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
    expect(opener("c")).toBe(link);
    expect(screen.queryByRole("button")).toBeNull();
    onPeek.mockClear();
    fireEvent.click(link, { altKey: true });
    expect(onPeek).not.toHaveBeenCalled();
  });

  it("has no button to peek out of a view, and no link on the page of what it is about", () => {
    show(
      <>
        {about}
        <ViewLine id="d" media={null}>
          zet.box backed <LineLink>this value</LineLink>
        </ViewLine>
      </>,
      null,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(opener("d")).toBeNull();
    expect(screen.getByText("this value").tagName).toBe("SPAN");
  });
});

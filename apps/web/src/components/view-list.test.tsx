import { MemoryRouter } from "react-router";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { View } from "./view";
import type { ViewEntry, ViewGroup } from "./view-groups";
import { LineLink, ViewLine } from "./view-line";
import { ViewLink } from "./view-link";

const page = (id: string) => ({ href: `/people/${id}`, title: `Person ${id}` });
const entries = (...ids: string[]) => ids.map((id) => ({ id }));

describe("A list that shows some of its items", () => {
  const ALL = ["a", "b", "c", "d", "e"];
  const group = (id: string, shown: string[], all?: string[]) => ({
    id,
    label: id,
    icon: null,
    items: entries(...shown),
    all,
  });
  const open = (groups: ViewGroup<ViewEntry>[], peeked = "b") =>
    render(
      <MemoryRouter initialEntries={[`/people?peek=${peeked}`]}>
        <View
          noun="people"
          items={entries(...ALL)}
          groups={groups}
          isLoading={false}
          empty={null}
          page={({ id }) => page(id)}
          peek={({ id }) => <p>the page of {id}</p>}
        >
          {({ id }) => (
            <ViewLink item={{ id, title: page(id).title }} href={page(id).href}>
              {page(id).title}
            </ViewLink>
          )}
        </View>
      </MemoryRouter>,
    );
  const place = async () => {
    const panel = await screen.findByRole("complementary");
    return panel.querySelector("p")?.textContent;
  };

  it("counts them all, on its bar and in the peek", async () => {
    open([group("People", ["a", "b"], ALL)]);
    expect(screen.getByRole("heading").textContent).toBe("People5");
    expect(await place()).toBe("Person b, 2 of 5");
  });

  it("says where one stands among them all, though some before it aren't shown", async () => {
    open([group("People", ["a", "b", "e"], ALL)], "e");
    expect(await place()).toBe("Person e, 5 of 5");
    // J and K go through the ones shown
    fireEvent.keyDown(document.body, { key: "k" });
    expect(await place()).toBe("Person b, 2 of 5");
  });

  it("leaves a folded bar's out of the peek's count", async () => {
    open([group("Near", ["a", "b"]), group("Far", ["c"], ["c", "d", "e"])]);
    expect(await place()).toBe("Person b, 2 of 5");
    fireEvent.click(
      within(screen.getByRole("heading", { name: "Far 3" })).getByRole(
        "button",
      ),
    );
    expect(await place()).toBe("Person b, 2 of 2");
  });
});

describe("A list with lines that open nothing", () => {
  const press = (key: string) =>
    !fireEvent.keyDown(document.activeElement ?? document.body, { key });
  const inFocus = () => document.activeElement?.textContent;

  it("goes past them with J and K, and from the search", () => {
    // a line about something with no page has no link to land on
    const opens = (id: string) => (id.startsWith("no") ? undefined : page(id));
    const items = entries("no 1", "a", "no 2", "b", "no 3");
    render(
      <MemoryRouter>
        <View
          noun="people"
          bar={{ q: "", onSearch: () => {} }}
          items={items}
          groups={[{ id: "all", label: "All", icon: null, items }]}
          isLoading={false}
          empty={null}
          page={({ id }) => opens(id)}
        >
          {({ id }) => (
            <ViewLine id={id} opens={opens(id)} media={null}>
              <LineLink>{id}</LineLink>
            </ViewLine>
          )}
        </View>
      </MemoryRouter>,
    );
    screen.getByRole("searchbox").focus();
    press("Enter");
    expect(inFocus()).toBe("a");
    press("j");
    expect(inFocus()).toBe("b");
    // nothing more to land on, so the key is the page's
    expect(press("j")).toBe(false);
    press("k");
    expect(inFocus()).toBe("a");
    expect(press("k")).toBe(false);
    expect(inFocus()).toBe("a");
  });
});

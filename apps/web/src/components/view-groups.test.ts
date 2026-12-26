import { describe, expect, it } from "vitest";

import { groupBy, isFoundIn } from "./view-groups";

describe("groupBy", () => {
  const letters = ["b1", "a1", "b2", "a2", "c1"].map((id) => ({ id }));

  it("puts each group where its first item is, with its items in their order", () => {
    expect(
      groupBy(letters, ({ id }) => ({ id: id[0], label: id[0].toUpperCase() })),
    ).toEqual([
      { id: "b", label: "B", items: [{ id: "b1" }, { id: "b2" }] },
      { id: "a", label: "A", items: [{ id: "a1" }, { id: "a2" }] },
      { id: "c", label: "C", items: [{ id: "c1" }] },
    ]);
  });

  it("has no group for nothing", () => {
    expect(groupBy([], () => ({ id: "a" }))).toEqual([]);
  });
});

describe("isFoundIn", () => {
  const ADDRESS = "0xCd62f1A2b3C4d5E6f7081920a1b2c3d4e5f6ae88";
  const text = `Jérôme ${ADDRESS} Rust`;

  it.each([
    ["words in any order and any case", "rust JÉRÔME"],
    ["spaces around and between them", "  rust   jérôme "],
    ["a name without its accents", "jerome"],
    ["an accent typed as a sign of its own", "Je\u0301ro\u0302me"],
    ["the whole address", ADDRESS.toLowerCase()],
    ["a part of it", "f7081920"],
    ["the address as the app shortens it", "0xCd62…ae88"],
    ["the address with dots, as the indexer writes it", "0xcd62...ae88"],
  ])("finds %s", (_, search) => {
    expect(isFoundIn(text, search)).toBe(true);
  });

  it.each([
    ["a word that isn't there", "rust solidity"],
    ["another end", "0xCd62…ae87"],
    ["an end that is in the middle", "0xCd62…a1b2"],
    ["another start", "0xCd63…ae88"],
  ])("doesn't find %s", (_, search) => {
    expect(isFoundIn(text, search)).toBe(false);
  });
});

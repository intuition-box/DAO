import { describe, expect, it } from "vitest";

import { isTyping } from "./is-typing";

const input = (type: string) =>
  Object.assign(document.createElement("input"), { type });

describe("isTyping", () => {
  it.each(["text", "search", "number", "date", "email"])(
    "is so in a field for %s",
    (type) => {
      expect(isTyping(input(type))).toBe(true);
    },
  );

  it.each(["range", "checkbox", "radio", "button"])(
    "isn't on a %s, where no letter goes",
    (type) => {
      expect(isTyping(input(type))).toBe(false);
    },
  );

  it("is so in a text area and a native list, which a letter picks from, and nowhere else", () => {
    expect(isTyping(document.createElement("textarea"))).toBe(true);
    expect(isTyping(document.createElement("select"))).toBe(true);
    expect(isTyping(document.createElement("button"))).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

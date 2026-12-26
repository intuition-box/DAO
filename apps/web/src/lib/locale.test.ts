import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** A formatter told no language, `undefined` or `[]` takes the browser's. */
const TAKES_THE_BROWSERS =
  /(?:\.toLocale(?:Date|Time)?String|Intl\.(?:\w+Format|PluralRules))\(\s*(?:undefined|\[\s*\]|\))/;

it.each([
  "x.toLocaleString()",
  "x.toLocaleDateString(undefined, { month: 'short' })",
  "x.toLocaleTimeString([], { hour: '2-digit' })",
  "new Intl.NumberFormat().format(x)",
  "new Intl.ListFormat([ ])",
  "new Intl.PluralRules()",
])("sees that %s takes the browser's language", (code) => {
  expect(code).toMatch(TAKES_THE_BROWSERS);
});

it.each(["x.toLocaleString(LOCALE)", "new Intl.NumberFormat(LOCALE, {})"])(
  "lets %s pass",
  (code) => {
    expect(code).not.toMatch(TAKES_THE_BROWSERS);
  },
);

it("no date or amount is written in the browser's language", () => {
  // read from the source, since CI runs in English and would show no difference
  const src = join(import.meta.dirname, "..");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
    (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path),
  );
  expect(files.length).toBeGreaterThan(100);
  expect(
    files.filter((path) =>
      TAKES_THE_BROWSERS.test(readFileSync(join(src, path), "utf8")),
    ),
  ).toEqual([]);
});

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** A formatter told no language, or `undefined`, takes the browser's. */
const TAKES_THE_BROWSERS =
  /\.toLocale(?:Date|Time)?String\(\s*(?:undefined|\))|Intl\.\w+Format\(\s*(?:undefined|\))/;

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

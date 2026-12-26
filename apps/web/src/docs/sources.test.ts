import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../../../..");
const PAGES = join(REPO, "apps/web/content/docs");

/** A file of the repository, by its whole path. */
const FILE = /`((?:apps|contracts|packages|spec)\/[^`\s]+\.\w+)`/g;

describe("The sources a page of the docs ends with", () => {
  it.each(globSync("**/*.mdx", { cwd: PAGES }))(
    "are files that exist, in %s",
    (page) => {
      const text = readFileSync(join(PAGES, page), "utf8");
      const [sources = ""] = text.match(/^Sources: .*$/m) ?? [];
      const files = [...sources.matchAll(FILE)].map(([, file]) => file);
      expect(files.filter((file) => !existsSync(join(REPO, file)))).toEqual([]);
    },
  );
});

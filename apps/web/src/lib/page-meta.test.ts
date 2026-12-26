import { describe, expect, it } from "vitest";

import { pageMeta } from "./page-meta";

const ROOT = [
  { title: "Intuition Box DAO" },
  { name: "description", content: "The root's words." },
  { name: "theme-color", content: "#ffffff" },
  { property: "og:image", content: "https://dao.intuition.box/og.png" },
  { property: "og:title", content: "Intuition Box DAO" },
  { name: "twitter:card", content: "summary_large_image" },
];

describe("pageMeta", () => {
  const meta = pageMeta("Values", "What Intuition Box stands for.", [
    { meta: ROOT },
    undefined,
  ]);

  it("names the page before the product", () => {
    expect(meta.filter((tag) => "title" in tag)).toEqual([
      { title: "Values · Intuition Box DAO" },
    ]);
  });

  it("says the page's own description, once, in the page and in link previews", () => {
    const described = meta.filter(
      (tag) =>
        "content" in tag && tag.content === "What Intuition Box stands for.",
    );
    expect(described).toHaveLength(3);
    expect(meta).not.toContainEqual({
      name: "description",
      content: "The root's words.",
    });
  });

  it("keeps the root's image, card and theme color", () => {
    expect(meta).toContainEqual(ROOT[2]);
    expect(meta).toContainEqual(ROOT[3]);
    expect(meta).toContainEqual(ROOT[5]);
  });

  it("works on a page with no parent tags", () => {
    expect(pageMeta("Values", "Words.", [])).toHaveLength(6);
  });
});

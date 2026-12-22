import type { MetaDescriptor } from "react-router";

/** The product's name, as the browser title and link previews say it. */
export const SITE_NAME = "Intuition Box DAO";

/** The tags a page says in its own words; every other tag comes from the root. */
const OWN = new Set([
  "description",
  "og:title",
  "og:description",
  "twitter:title",
  "twitter:description",
]);

const keyOf = (tag: MetaDescriptor): string | undefined => {
  if ("name" in tag && typeof tag.name === "string") return tag.name;
  if ("property" in tag && typeof tag.property === "string")
    return tag.property;
  return undefined;
};

/**
 * A page's title and description, on top of the root's tags. A route's `meta`
 * replaces its parents', so without this a page with its own title would lose
 * the link preview image and the theme color.
 */
export function pageMeta(
  title: string,
  description: string,
  matches: readonly ({ meta?: MetaDescriptor[] } | undefined)[],
): MetaDescriptor[] {
  const inherited = matches
    .flatMap((match) => match?.meta ?? [])
    .filter((tag) => {
      if ("title" in tag) return false;
      const key = keyOf(tag);
      return !key || !OWN.has(key);
    });
  const full = `${title} · ${SITE_NAME}`;
  return [
    ...inherited,
    { title: full },
    { name: "description", content: description },
    { property: "og:title", content: full },
    { property: "og:description", content: description },
    { name: "twitter:title", content: full },
    { name: "twitter:description", content: description },
  ];
}

/**
 * The same for an item's page, without the title: the page names the item once
 * it is read (`PageTitle`). `kind` is what a link preview says, "Quest".
 */
export const itemMeta = (
  kind: string,
  description: string,
  matches: Parameters<typeof pageMeta>[2],
): MetaDescriptor[] =>
  pageMeta(kind, description, matches).filter((tag) => !("title" in tag));

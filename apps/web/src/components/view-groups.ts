import type { ReactNode } from "react";

/** What a view needs of anything it lists. */
export interface ViewEntry {
  id: string;
}

/** Some of what a view lists, together under a bar: a stage, a day, a person. */
export interface ViewGroup<T extends ViewEntry> {
  id: string;
  label: string;
  /** What stands before its name: a stage's circle, a calendar, a face. */
  icon: ReactNode;
  items: readonly T[];
  /** Every one of them by ID, in their order, while its items are only some: the rest shows as one scrolls. */
  all?: readonly string[];
  /** At the end of its bar in a list, what its items come to: a month's total. */
  summary?: ReactNode;
  /** At the end of its bar, its own action. */
  action?: ReactNode;
}

/** Every item of a group by ID, the ones it doesn't show yet too. */
export const idsOf = ({
  items,
  all,
}: Pick<ViewGroup<ViewEntry>, "items" | "all">): readonly string[] =>
  all ?? items.map(({ id }) => id);

/** Items in the groups a view shows, each group where its first item is. */
export function groupBy<T extends ViewEntry, G extends { id: string }>(
  items: readonly T[],
  groupOf: (item: T) => G,
): Array<G & { items: T[] }> {
  const groups = new Map<string, G & { items: T[] }>();
  for (const item of items) {
    const group = groupOf(item);
    const known = groups.get(group.id);
    if (known) known.items.push(item);
    else groups.set(group.id, { ...group, items: [item] });
  }
  return [...groups.values()];
}

/** A text as a search compares it: neither its capitals nor its accents count. */
const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** An address as the app shortens it, "0xcd62…ae88", or with dots, as people type it. */
const SHORTENED = /^(0x[0-9a-f]+)(?:…|\.{2,})([0-9a-f]+)$/;

/** Whether every word searched is in a text. An address in it is found by its start and its end too. */
export function isFoundIn(text: string, search: string): boolean {
  const found = plain(text);
  return plain(search)
    .split(/\s+/)
    .every((word) => {
      if (found.includes(word)) return true;
      const [, start, end] = SHORTENED.exec(word) ?? [];
      return (
        !!start && new RegExp(`${start}[0-9a-f]*${end}(?![0-9a-f])`).test(found)
      );
    });
}

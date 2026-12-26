import type { DaoClaimKind } from "@intuition-box/core/dao/claims";

import { claimHref } from "./claim-words";

/** What has a page of its own in the app: an item, by its term ID, or a person, by address. */
export interface PageRef {
  kind: "quest" | "person" | DaoClaimKind;
  id: string;
}

/** Where its page is. */
export function pageHref({ kind, id }: PageRef): string {
  if (kind === "quest") return `/quests/${id}`;
  return kind === "person" ? `/members/${id}` : claimHref(kind, id);
}

import { delegationEndsAt } from "@intuition-box/core/delegation/delegations";
import type { DelegationLink } from "@intuition-box/core/delegation/published-delegations";
import { z } from "zod";

import type { ViewOption } from "@/components/view-choice";
import { groupBy } from "@/components/view-groups";
import { viewAddress } from "@/components/view-state";
import { LOCALE } from "@/lib/locale";

export const DELEGATION_VIEW = viewAddress(
  null,
  z.object({
    /** The quest whose delegations are shown, by its ID; none for the ones that apply to every quest. */
    quest: z.string().toLowerCase().nullable().catch(null),
    layout: z.enum(["list", "cards", "graph"]).catch("list"),
  }),
);

/** A share of a voice, 0 to 1, as people read it, "72.5%". */
export const sharePercent = (share: number) =>
  `${Math.round(share * 1000) / 10}%`;

/** The day a delegation ends, "Dec 30, 2027", from its time in seconds. It may be years away. */
export const endDayOf = (expiresAt: bigint): string =>
  new Date(Number(expiresAt) * 1000).toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/**
 * The day a delegation or relay signed at `now` ends, a year later (ADR 0205),
 * on this browser's clock: the chain's, which the signature reads, is only
 * seconds away.
 */
export const endDayIfSignedNow = (now = new Date()): string =>
  endDayOf(delegationEndsAt(BigInt(Math.floor(now.getTime() / 1000))));

/** The day a delegation was published, "Dec 11", with its year once that has passed. */
export const sinceDayOf = (publishedAt: string, now = new Date()): string => {
  const day = new Date(publishedAt);
  return day.toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "short",
    year: day.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
};

/** The largest cap first, the unknown ones last. */
const byCap = (a: DelegationLink, b: DelegationLink) => {
  const [x, y] = [a.capPerQuest ?? -1n, b.capPerQuest ?? -1n];
  return x === y ? 0 : y > x ? 1 : -1;
};

/**
 * The delegations under who gives them, whoever did it last first. In each,
 * the wallet's own voice comes before the ones it passes on.
 */
export const byGiver = (
  links: readonly DelegationLink[],
  nameOf: (address: string) => string,
) =>
  groupBy(links, ({ from }) => ({
    id: from.toLowerCase(),
    label: nameOf(from),
    person: from,
  })).map(({ items, ...group }) => ({
    ...group,
    items: [
      ...items.filter(({ kind }) => kind === "delegation").sort(byCap),
      ...items.filter(({ kind }) => kind === "relay").sort(byCap),
    ],
  }));

/** What a search looks through in a delegation: who gives, who is given, and whose voice it is. */
export const wordsOf = (
  { from, to, owner }: DelegationLink,
  nameOf: (address: string) => string,
): string =>
  [from, to, ...(owner ? [owner] : [])]
    .flatMap((address) => [address, nameOf(address)])
    .join(" ");

export interface QuestOptionsFrom {
  /** The quests an admin gave their dates. */
  quests: ReadonlyArray<{ id: string; title: string }>;
  links: readonly DelegationLink[];
  /** The names of what the delegations are for, by lower-case ID. */
  domainLabels: Record<string, string>;
  /** The ID of "every quest", in lower case. */
  collectionId: string;
}

/** The quests to pick from: the ones with dates, then any other a delegation was signed for. */
export function questOptions({
  quests,
  links,
  domainLabels,
  collectionId,
}: QuestOptionsFrom): ViewOption[] {
  const dated = quests.map(({ id, title }) => ({
    value: id.toLowerCase(),
    label: title,
  }));
  const known = new Set([collectionId, ...dated.map(({ value }) => value)]);
  const others = new Set(
    links.flatMap(({ domainId }) => domainId?.toLowerCase() ?? []),
  );
  return [
    { value: null, label: "All quests" },
    ...dated,
    ...[...others]
      .filter((id) => !known.has(id))
      .map((id) => ({
        value: id,
        label: domainLabels[id] || `${id.slice(0, 10)}…`,
      })),
  ];
}

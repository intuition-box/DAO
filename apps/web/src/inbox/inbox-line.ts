import {
  INBOX_DAYS,
  type InboxItem,
  type InboxLine,
} from "@intuition-box/core/dao/inbox";

import { groupBy } from "@/components/view-groups";
import { isSame } from "@/components/view-items";
import { claimHref } from "@/dao/claim-words";
import type { PageRef } from "@/dao/page-ref";
import { daysBetween } from "@/lib/relative-time";

/** The inbox's own page. */
export const INBOX_PATH = "/inbox";

/** Where a line leads: the page of its item, at the part its news is about. */
export function lineHref({ item, news }: InboxLine): string {
  switch (item.kind) {
    case "quest":
      if (news.kind === "ended") return `/quests/${item.id}#results`;
      return ["opened", "voted-for-you", "delegates-vote", "last-day"].includes(
        news.kind,
      )
        ? `/quests/${item.id}#entries`
        : `/quests/${item.id}`;
    case "entry":
      return `/quests/${item.questId}#entries`;
    case "member":
      return `/members/${item.id}#membership`;
    case "voice":
      return "/profile?tab=voices";
    default:
      return claimHref(item.kind, item.id);
  }
}

/** What has the page a line is about, for the peek: an entry is on its quest's. */
export function pageOfLine({
  item: { kind, id, questId },
}: InboxLine): PageRef {
  switch (kind) {
    case "quest":
    case "value":
    case "budgetLine":
      return { kind, id };
    case "entry":
      return { kind: "quest", id: questId ?? "" };
    default:
      return { kind: "person", id };
  }
}

/**
 * Whether an address of the app shows what a line is about: the page it leads
 * to, whatever the part of it, or the inbox with it in the peek.
 */
export function leadsTo(
  line: InboxLine,
  { pathname, search }: { pathname: string; search: string },
): boolean {
  const { pathname: path, searchParams } = new URL(
    lineHref(line),
    "https://dao",
  );
  const here = new URLSearchParams(search);
  if (pathname === INBOX_PATH) return isSame(here.get("peek") ?? "", line.id);
  return (
    isSame(path, pathname) &&
    [...searchParams].every(([name, value]) => here.get(name) === value)
  );
}

/** What the sentences are told with. */
export interface InboxWords {
  /** The visitor, by address. */
  me: string;
  /** Someone's name, or their short address. */
  nameOf: (address: string) => string;
  /** A quest's name, by its ID. */
  questOf: (id: string) => string | undefined;
}

/** Whether a line is about someone else, by whom it is then titled. */
export const isPerson = ({ kind, id }: InboxItem, me: string) =>
  kind === "voice" || (kind === "member" && !isSame(id, me));

/** What a line is about. */
export const titleOf = (item: InboxItem, { me, nameOf }: InboxWords): string =>
  isPerson(item, me)
    ? nameOf(item.id)
    : item.kind === "member"
      ? "Your membership"
      : item.title;

/** Everyone a line names. */
export const peopleIn = ({ item, news }: InboxLine): string[] =>
  [
    item.kind === "member" || item.kind === "voice" ? item.id : null,
    "by" in news ? news.by : null,
    "from" in news ? news.from : null,
    ...("people" in news ? news.people.slice(0, 2) : []),
    ...("delegates" in news ? news.delegates.slice(0, 2) : []),
  ].filter((address) => address !== null);

/** What a search looks through in a line: what it is about, its quest, and everyone it names. */
export function wordsOf(line: InboxLine, words: InboxWords): string {
  const { item, news } = line;
  const quest = item.questId ?? ("questId" in news ? news.questId : null);
  return [
    titleOf(item, words),
    quest && words.questOf(quest),
    ...peopleIn(line).flatMap((address) => [address, words.nameOf(address)]),
  ].join(" ");
}

/** How recent a line is, by the most days since. */
const AGES = [
  { days: 0, label: "Today" },
  { days: 1, label: "Yesterday" },
  { days: 7, label: "Previous 7 days" },
];
/** No line stays longer. */
const OLDEST = `Previous ${INBOX_DAYS} days`;

/** The lines by how recent they are, in the order they come. */
export const byAge = (lines: readonly InboxLine[], now: number) =>
  groupBy(lines, ({ at }) => {
    const since = daysBetween(at, new Date(now));
    const label = AGES.find(({ days }) => since <= days)?.label ?? OLDEST;
    return { id: label, label };
  });

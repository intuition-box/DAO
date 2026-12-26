import {
  filterHistory,
  type HistoryFilter,
  type HistoryItem,
} from "@intuition-box/core/delegation/history-casts";

import { accountName, shortAddress } from "@/components/account";
import { groupBy, type ViewGroup } from "@/components/view-groups";
import { isSame } from "@/components/view-items";
import type { PageRef } from "@/dao/page-ref";
import { dayName } from "@/lib/relative-time";
import type { EndedQuest } from "@/quests/use-quests";

import type { ActivityEvent } from "./use-activity-feed";

/** What a line tells: what someone did, in one transaction, or that a quest ended. */
export type ActivityLine = { id: string } & (
  | HistoryItem<ActivityEvent>
  | { kind: "end"; quest: EndedQuest }
);

const idOf = (item: HistoryItem<ActivityEvent>): string =>
  item.kind === "event" ? item.event.id : item.id;

const eventsOf = (line: ActivityLine): readonly ActivityEvent[] => {
  if (line.kind === "end") return [];
  if (line.kind === "cast") return line.votes;
  return line.kind === "batch" ? line.events : [line.event];
};

/** When a line's newest event was. */
export const timeOf = (line: ActivityLine): Date => {
  if (line.kind === "end") return line.quest.end;
  if (line.kind === "cast") return line.at;
  return line.kind === "batch" ? line.events[0].at : line.event.at;
};

export interface LinesOptions {
  /** With a wallet, its role in the lines to keep (ADR 0024). */
  role?: { filter: HistoryFilter; wallet: string };
  /** The quests that ended, among the ones the lines tell of. */
  ended: readonly EndedQuest[];
  /** When the lines stop, if there are more: an end before it is left out as well. */
  since?: Date;
}

/** The lines, the newest first, with the ends of the quests among them. */
export function activityLines(
  items: readonly HistoryItem<ActivityEvent>[],
  { role, ended, since }: LinesOptions,
): ActivityLine[] {
  const kept = role ? filterHistory(items, role.filter, role.wallet) : items;
  return [
    ...kept.map((item) => ({ ...item, id: idOf(item) })),
    ...ended
      .filter(({ end }) => !since || end >= since)
      .map((quest) => ({ kind: "end" as const, id: `end:${quest.id}`, quest })),
  ].sort((a, b) => timeOf(b).getTime() - timeOf(a).getTime());
}

/** The page a line is read on, by the quest or the claim it is about. */
export interface Here {
  questId?: string;
  claimId?: string;
}

export interface OpenedPage extends PageRef {
  /** What it is called. */
  title: string;
}

const pageOfEvent = ({ item, quest }: ActivityEvent): OpenedPage | null => {
  switch (item.kind) {
    // an entry has no page, it is on its quest's
    case "entry":
      return quest && { kind: "quest", id: quest.id, title: quest.label };
    case "member":
      return item.address
        ? {
            kind: "person",
            id: item.address,
            title: accountName(item.label) ?? shortAddress(item.address),
          }
        : null;
    default:
      return { kind: item.kind, id: item.id, title: item.label };
  }
};

/**
 * What a line opens: the one thing it is about, an entry's quest. Nothing
 * when it is about several, or about the page it is on.
 */
export function openedBy(
  line: ActivityLine,
  here: Here = {},
): OpenedPage | null {
  if (line.kind === "end")
    return line.quest.id === here.questId
      ? null
      : { kind: "quest", id: line.quest.id, title: line.quest.title };
  if (line.kind === "cast") {
    const [quest, ...others] = line.quests;
    return !quest || others.length > 0 || quest.id === here.questId
      ? null
      : { kind: "quest", id: quest.id, title: quest.label };
  }
  const [event] = eventsOf(line);
  // several entries are one quest's; several of anything else have a page each
  if (line.kind === "batch" && event.item.kind !== "entry") return null;
  const page = pageOfEvent(event);
  return page?.id === here.questId || event.claimId === here.claimId
    ? null
    : page;
}

/** What a search looks through in a line: who, what, and the quest. */
export function wordsOf(
  line: ActivityLine,
  nameOf: (address: string) => string,
): string {
  if (line.kind === "end") return line.quest.title;
  const delegate = line.kind === "cast" && line.delegate;
  return [
    ...(delegate ? [delegate, nameOf(delegate)] : []),
    ...eventsOf(line).flatMap(({ account, item, quest }) => [
      account.id,
      account.label,
      item.label,
      item.address,
      quest?.label,
    ]),
  ].join(" ");
}

/** Whoever did what a line tells, by address. Null for a delegate nobody could tell, and for the end of a quest, which nobody did. */
const doerOf = (line: ActivityLine): string | null => {
  if (line.kind === "end") return null;
  if (line.kind === "cast") return line.delegate;
  return eventsOf(line)[0].account.id;
};

/** What the lines can be put under. */
export const LINE_GROUPS = ["day", "person"] as const;

/** Lines together under a bar: a day, or a person. */
export interface LineGroup extends Omit<ViewGroup<ActivityLine>, "icon"> {
  /** By whom they are, for a person's. */
  person?: string;
}

export const byDay = (
  lines: readonly ActivityLine[],
  now: number,
): LineGroup[] =>
  groupBy(lines, (line) => {
    const day = timeOf(line);
    return { id: day.toDateString(), label: dayName(day, now) };
  });

export const byPerson = (
  lines: readonly ActivityLine[],
  nameOf: (address: string) => string,
  you?: string,
): LineGroup[] =>
  groupBy(lines, (line) => {
    if (line.kind === "end") return { id: "ended", label: "Quests that ended" };
    const person = doerOf(line);
    if (!person) return { id: "unknown", label: "A delegate" };
    const named = line.kind === "cast" ? null : eventsOf(line)[0].account.label;
    return {
      id: person.toLowerCase(),
      label:
        you && isSame(person, you)
          ? "You"
          : (accountName(named) ?? nameOf(person)),
      person,
    };
  });

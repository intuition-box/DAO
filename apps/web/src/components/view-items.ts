import { STAGES, type Stage } from "@intuition-box/core/dao/stage";
import { netSupport, type Support } from "@intuition-box/core/dao/support";

import { isFoundIn } from "./view-groups";
import type { StageViewState } from "./view-state";

/** What a view needs of an item, whatever its content type. */
export interface ViewItem {
  /** Its term ID, or an account's address. */
  id: string;
  title: string;
  /** The title is an address, for want of a name: data, set in mono. */
  isTitleData?: boolean;
  /** A word beside the title, "You". */
  tag?: string;
  description: string;
  /** Words the search finds besides the title and the description. */
  keywords?: string;
  stage: Stage;
  /** ISO dates. The start and the end are empty until it is scheduled. */
  createdAt: string;
  startDate: string;
  endDate: string;
  /** Who proposed it, by address. */
  proposer: string;
  /** The stakes on its claim: undefined while they are read, null when they can't be. */
  support?: Support | null;
  /**
   * The members' vote, one member one vote: the part of a vote it got on
   * average, −1 to 1. Undefined and null as for `support`.
   */
  memberShare?: number | null;
}

/** Which of two items comes first, as `Array.sort` takes it. */
export type Compare<T extends ViewItem = ViewItem> = (a: T, b: T) => number;

/** What sets a content type apart in a view: its words, its stages with what comes first in each, and its orders. */
export interface ViewType<T extends ViewItem> {
  /** What it lists, in the plural, "quests". */
  noun: string;
  /** The stages its items go through, each under the name it has there. */
  stages: Partial<Record<Stage, { label: string; first: Compare<T> }>>;
  /** What the visitor's own are called. */
  mine: Record<NonNullable<StageViewState["mine"]>, string>;
  /** The orders it offers, each under the name it has there. `next` is the one `first` gives. */
  orders: { next: string } & Partial<Record<StageViewState["order"], string>>;
  /** Whether a list says what each item is, under its title. A board always does. */
  hasDescriptions?: boolean;
}

/** The items of one stage, in the order they are shown. */
export interface StageGroup<T> {
  stage: Stage;
  label: string;
  items: T[];
}

/** A list puts what runs now first, as Linear does. A board follows the stages from left to right. */
export const LIST_STAGES: readonly Stage[] = [
  "live",
  "upcoming",
  "proposed",
  "ended",
];

const timeOf = (iso: string) => Date.parse(iso) || 0;
const net = (item: ViewItem) => (item.support ? netSupport(item.support) : 0n);

export const newest: Compare = (a, b) =>
  timeOf(b.createdAt) - timeOf(a.createdAt);
export const mostBacked: Compare = (a, b) => {
  const [x, y] = [net(a), net(b)];
  return x === y ? 0 : y > x ? 1 : -1;
};
const mostVoted: Compare = (a, b) =>
  (b.memberShare ?? 0) - (a.memberShare ?? 0);
export const soonest =
  (date: "startDate" | "endDate"): Compare =>
  (a, b) =>
    timeOf(a[date]) - timeOf(b[date]);
export const latest =
  (date: "startDate" | "endDate"): Compare =>
  (a, b) =>
    timeOf(b[date]) - timeOf(a[date]);

/** The orders that are the same in every stage and for every content type. */
const ORDER: Partial<Record<StageViewState["order"], Compare>> = {
  support: mostBacked,
  members: mostVoted,
  newest,
};

/** Whether two IDs or addresses are the same, in any case. */
export const isSame = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

/** The items the view's search and filters keep, in every stage. `me` is the visitor's address. */
export function findItems<T extends ViewItem>(
  items: readonly T[],
  { q, mine }: Pick<StageViewState, "mine"> & { q: string },
  me?: string,
): T[] {
  return items.filter(
    (item) =>
      isFoundIn(
        `${item.title} ${item.description} ${item.keywords ?? ""}`,
        q,
      ) &&
      (mine !== "proposed" || (!!me && isSame(item.proposer, me))) &&
      (mine !== "backed" || !!item.support?.mine),
  );
}

/**
 * The items by stage, each stage in the view's order. A list leaves the empty
 * stages out; a board keeps their columns, so the stages stay in place.
 */
export function groupByStage<T extends ViewItem>(
  items: readonly T[],
  view: Pick<StageViewState, "stage" | "layout" | "order">,
  type: ViewType<T>,
): StageGroup<T>[] {
  const isBoard = view.layout === "board";
  return (isBoard ? STAGES : LIST_STAGES).flatMap((stage) => {
    const named = type.stages[stage];
    if (!named || (view.stage && view.stage !== stage)) return [];
    const compare = ORDER[view.order] ?? named.first;
    const inStage = items
      .filter((item) => item.stage === stage)
      // the newest first between two that compare the same
      .sort((a, b) => compare(a, b) || newest(a, b));
    return isBoard || inStage.length > 0
      ? [{ stage, label: named.label, items: inStage }]
      : [];
  });
}

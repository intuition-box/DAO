import {
  mostBacked,
  type Compare,
  type ViewItem,
  type ViewType,
} from "@/components/view-items";

import type { Person } from "./use-people";

/** A member, or someone nominated: a membership claim, by the account it is about. */
export interface MemberItem extends ViewItem {
  person: Person;
  /** Whether their votes and what others say of them are still being read. */
  isReading: boolean;
}

/** The accounts with a name first, then by the quests they voted on, then by name. */
const mostActive: Compare<MemberItem> = (a, b) =>
  Number(!!a.isTitleData) - Number(!!b.isTitleData) ||
  (b.person.quests ?? 0) - (a.person.quests ?? 0) ||
  a.title.localeCompare(b.title);

/**
 * The memberships in a view. A nomination is the proposed stage, and a member
 * is a live one: approval has no date, so nothing is upcoming or ended.
 */
export const MEMBER_VIEW: ViewType<MemberItem> = {
  noun: "people",
  stages: {
    proposed: { label: "Nominated", first: mostBacked },
    live: { label: "Members", first: mostActive },
  },
  mine: { proposed: "Nominated by me", backed: "Backed by me" },
  orders: { next: "Default", support: "Most support", newest: "Newest" },
};

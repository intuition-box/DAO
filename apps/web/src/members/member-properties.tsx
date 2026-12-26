import { ROW_DATE } from "@/components/row-date";
import { SupportBar } from "@/components/support-bar";
import { LOCALE } from "@/lib/locale";

import type { MemberItem } from "./member-view";
import { PersonFacts } from "./person-facts";

export interface MemberPropertiesProps {
  item: MemberItem;
  /** Under what others say of them, on a card: it isn't said again. */
  isSummed?: boolean;
}

/** What a view shows of a member beside their name: who they are in the DAO, and the stakes on their membership. */
export function MemberProperties({ item, isSummed }: MemberPropertiesProps) {
  const { person, isReading, support, createdAt } = item;
  return (
    <>
      <PersonFacts person={person} isReading={isReading} isSummed={isSummed} />
      <SupportBar support={support} />
      <span {...ROW_DATE} className="hidden @2xl:inline">
        <span className="sr-only">Nominated on </span>
        {new Date(createdAt).toLocaleDateString(LOCALE, {
          day: "numeric",
          month: "short",
        })}
      </span>
    </>
  );
}

import { Badge } from "@waveso/ui/badge";
import { Skeleton } from "@waveso/ui/skeleton";

import { SupportBar } from "@/components/support-bar";
import { LOCALE } from "@/lib/locale";

import type { MemberItem } from "./member-view";

/** Skills named in a row before the person's own page has the rest. */
const SKILLS = 2;

export interface MemberPropertiesProps {
  item: MemberItem;
}

/**
 * What a view shows of a person beside their name, from what their card says
 * (ADR 0143): what others say they are good at, how many trust them, the
 * quests they voted on, and the stakes on their membership.
 */
export function MemberProperties({ item }: MemberPropertiesProps) {
  const { person, isReading, support, createdAt } = item;
  const { atlas } = person.reputation;
  const trusted = atlas?.trust.accounts.length ?? 0;
  const { quests } = person;
  return (
    <>
      {atlas?.skills.slice(0, SKILLS).map((skill) => (
        <Badge
          key={skill.label}
          variant="outline"
          className="hidden @4xl:inline-flex"
        >
          {skill.label}
        </Badge>
      ))}
      {isReading ? (
        <Skeleton className="h-4 w-20 rounded-sm" />
      ) : (
        <>
          {trusted > 0 && <span>Trusted by {trusted}</span>}
          <span>
            {quests === 0
              ? "No vote yet"
              : `Voted on ${quests} ${quests === 1 ? "quest" : "quests"}`}
          </span>
        </>
      )}
      <SupportBar support={support} />
      <span className="hidden @2xl:inline">
        <span className="sr-only">Nominated on </span>
        {new Date(createdAt).toLocaleDateString(LOCALE, {
          day: "numeric",
          month: "short",
        })}
      </span>
    </>
  );
}

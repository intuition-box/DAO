import { Skeleton } from "@waveso/ui/skeleton";

import { AttributeBadge } from "./attribute-badge";
import type { Person } from "./use-people";

/** Skills named in a row before the person's own page has the rest. */
const SKILLS = 2;

export interface PersonFactsProps {
  person: Pick<Person, "quests" | "reputation">;
  /** Whether their votes and what others say of them are still being read. */
  isReading: boolean;
  /** Under what others say of them, on a card: it isn't said again. */
  isSummed?: boolean;
}

/**
 * What a view shows of a person beside their name (ADR 0143): what others say
 * they are good at, how many trust them, and the quests they voted on.
 */
export function PersonFacts({
  person: { quests, reputation },
  isReading,
  isSummed = false,
}: PersonFactsProps) {
  const { atlas } = reputation;
  const trusted = atlas?.trust.accounts.length ?? 0;
  return (
    <>
      {!isSummed &&
        atlas?.skills
          .slice(0, SKILLS)
          .map((skill) => (
            <AttributeBadge
              key={skill.label}
              attribute={skill}
              className="hidden @4xl:inline-flex"
            />
          ))}
      {isReading ? (
        <Skeleton className="h-4 w-20 rounded-sm" />
      ) : (
        <>
          {!isSummed && trusted > 0 && <span>Trusted by {trusted}</span>}
          {quests !== undefined && (
            <span>
              {quests === 0
                ? "No vote yet"
                : `Voted on ${quests} ${quests === 1 ? "quest" : "quests"}`}
            </span>
          )}
        </>
      )}
    </>
  );
}

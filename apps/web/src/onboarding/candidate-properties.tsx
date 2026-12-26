import {
  LOADED_SHARE,
  memberShare,
} from "@intuition-box/core/delegation/voices-carried";

import { PersonFacts, type PersonFactsProps } from "@/members/person-facts";

export interface CandidatePropertiesProps extends PersonFactsProps {
  /** How many members the DAO has, to tell who carries many of their voices. */
  memberCount: number;
  /** The part of the voice they start with, once chosen, "20 %". */
  share?: string;
}

/** What is known of someone one may delegate to: what they do in the DAO, the voices they carry already, and their share. */
export function CandidateProperties({
  memberCount,
  share,
  ...facts
}: CandidatePropertiesProps) {
  const { carried } = facts.person.reputation;
  const isLoaded =
    !!carried && memberShare(carried, memberCount) > LOADED_SHARE;
  return (
    <>
      <PersonFacts {...facts} />
      {!!carried && carried.voices > 0 && (
        <span
          className={isLoaded ? "text-warning" : undefined}
          title={
            isLoaded
              ? `Already carries the voices of ${carried.members} of the ${memberCount} members`
              : undefined
          }
        >
          Carries {carried.voices} {carried.voices === 1 ? "voice" : "voices"}
          {carried.members > 0 && `, ${carried.members} from members`}
        </span>
      )}
      {share && <span className="text-contrast">{share} of your voice</span>}
    </>
  );
}

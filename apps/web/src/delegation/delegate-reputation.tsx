import type { ReactNode } from "react";

import type { Address } from "viem";

import { PersonDialog } from "@/members/person-dialog";

import { Faces } from "./faces";
import { isAttested } from "./is-attested";
import { LoadedNote } from "./loaded-note";
import { RELATION_LABEL, RELATION_ORDER } from "./relations";
import type { DelegateReputation as Reputation } from "./use-delegate-reputation";

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export interface ReputationChipsProps {
  reputation: Reputation;
}

/**
 * One compact line for a suggestion in the picker: voices carried, trust,
 * followers and skills. Nothing while a number is unread or zero, so most
 * rows stay bare.
 */
export function ReputationChips({ reputation }: ReputationChipsProps) {
  const { carried, atlas } = reputation;
  const parts: string[] = [];
  if (carried && carried.voices > 0)
    parts.push(`carries ${plural(carried.voices, "voice", "voices")}`);
  if (atlas) {
    for (const r of ["trust", "follow"] as const)
      if (atlas[r].accounts.length > 0)
        parts.push(
          `${RELATION_LABEL[r].toLowerCase()} ${atlas[r].accounts.length}`,
        );
    if (atlas.skills.length > 0)
      parts.push(plural(atlas.skills.length, "skill", "skills"));
  }
  if (parts.length === 0) return null;
  return (
    <span className="block truncate text-xs text-subtle">
      {parts.join(" · ")}
    </span>
  );
}

export interface DelegateReputationProps {
  address: Address;
  /** The delegate as it is named on the page: its Intuition name, or its short address. */
  name: string;
  isMember: boolean;
  reputation: Reputation;
  memberCount: number;
  /** The profile image of each account behind the numbers, when it has one. */
  imageOf?: (address: string) => string | null;
}

/**
 * The signals on one delegate (spec/brainstorm/delegate-picker-signals.md):
 * the voices it carries now, and what Atlas's attestations say of it on the
 * Intuition graph. A line of counts, each with the faces behind it; "See who"
 * opens the detailed view of the person's page over the shares being edited
 * (ADR 0143). A delegate already carrying more than a quarter of the members'
 * voices gets a note, never a block.
 */
export function DelegateReputation({
  address,
  name,
  isMember,
  reputation,
  memberCount,
  imageOf,
}: DelegateReputationProps) {
  const { carried, atlas } = reputation;
  if (!carried && !atlas) return null;
  return (
    <div className="space-y-2 text-xs text-muted">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {carried &&
          (carried.voices === 0 ? (
            <span className="text-subtle">Carries no voice yet</span>
          ) : (
            <Stat>
              <Count n={carried.voices} />
              {carried.voices === 1 ? "voice" : "voices"} carried
              {carried.members > 0 && `, ${carried.members} from members`}
            </Stat>
          ))}
        {atlas &&
          RELATION_ORDER.filter((r) => atlas[r].accounts.length > 0).map(
            (r) => (
              <Stat key={r}>
                <Faces who={atlas[r]} imageOf={imageOf} />
                {RELATION_LABEL[r]}
                <Count n={atlas[r].accounts.length} />
              </Stat>
            ),
          )}
        {atlas && atlas.skills.length > 0 && (
          <Stat>
            <Count n={atlas.skills.length} />
            {atlas.skills.length === 1 ? "skill" : "skills"}
          </Stat>
        )}
        {atlas && atlas.tools.length > 0 && (
          <Stat>
            <Count n={atlas.tools.length} />
            {atlas.tools.length === 1 ? "tool" : "tools"}
          </Stat>
        )}
        {atlas &&
          (isAttested(atlas) ? (
            // after the last count, so it takes no room from them on a phone
            <PersonDialog
              address={address}
              name={name}
              image={imageOf?.(address)}
              isMember={isMember}
              reputation={reputation}
            />
          ) : (
            <span className="text-subtle">No attestation on Atlas yet</span>
          ))}
      </div>
      <LoadedNote carried={carried} memberCount={memberCount} isChoosing />
    </div>
  );
}

function Stat({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      {children}
    </span>
  );
}

function Count({ n }: { n: number }) {
  return (
    <span className="font-mono text-sm text-contrast tabular-nums">{n}</span>
  );
}

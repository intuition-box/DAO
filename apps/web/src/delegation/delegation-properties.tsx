import type { DelegationLink } from "@intuition-box/core/delegation/published-delegations";
import { Badge } from "@waveso/ui/badge";

import { fmtTrust } from "@/components/amount";
import { PartBar } from "@/components/part-bar";
import { ROW_DATE } from "@/components/row-date";

import { endDayOf, sharePercent, sinceDayOf } from "./delegation-view";

export interface DelegationPropertiesProps {
  link: DelegationLink;
  /** The part of the giver's voice it hands on, 0 to 1; null when it isn't theirs, or its cap can't be read. */
  share: number | null;
  /** It was signed for one quest, and not for all of them. */
  isOneQuest: boolean;
  /** Someone's name, or their short address. */
  nameOf: (address: string) => string;
}

/**
 * What a view shows of a delegation beside whom it is given to: the most it
 * can stake on a quest, which part of the giver's voice it is, or whose voice
 * they pass on, and since when.
 */
export function DelegationProperties({
  link: { kind, owner, capPerQuest, expiresAt, publishedAt },
  share,
  isOneQuest,
  nameOf,
}: DelegationPropertiesProps) {
  return (
    <>
      {isOneQuest && <Badge variant="outline">This quest only</Badge>}
      {expiresAt !== null && <span>Until {endDayOf(expiresAt)}</span>}
      <span className="whitespace-nowrap tabular-nums">
        {capPerQuest === null
          ? "Cap unknown"
          : `Up to ${fmtTrust(capPerQuest)} a quest`}
      </span>
      {/* the parts line up down the list, as the stakes do on the others */}
      <span
        data-slot="support"
        className="inline-flex items-center gap-2 whitespace-nowrap"
      >
        {kind === "relay" ? (
          owner ? (
            `The voice of ${nameOf(owner)}`
          ) : (
            "The voice of someone unknown"
          )
        ) : share === null ? null : (
          <>
            <PartBar percent={share * 100} />
            <span className="tabular-nums">
              {sharePercent(share)} of the voice
            </span>
          </>
        )}
      </span>
      <span {...ROW_DATE} className="hidden @2xl:inline">
        <span className="sr-only">Since </span>
        {sinceDayOf(publishedAt)}
      </span>
    </>
  );
}

import { ProposedBy } from "@/components/proposed-by";
import { ROW_DATE } from "@/components/row-date";
import { SupportBar } from "@/components/support-bar";
import { LOCALE } from "@/lib/locale";
import { relativeTime } from "@/lib/relative-time";
import { useNow } from "@/lib/use-now";

import type { QuestItem } from "./quest-view";

export interface QuestPropertiesProps {
  quest: QuestItem;
  /** Who proposed it, by name. */
  proposer: string;
}

/** A day as the quest's calendar has it: its UTC days, or the visitor's for the first ones (ADR 0010). */
const dayOf = (iso: string, timeZone: QuestItem["timeZone"]) =>
  new Date(iso).toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "short",
    timeZone,
  });

/**
 * What a view shows of a quest beside its title, by where it stands: the
 * support and the author of a proposal, then the reward and the dates.
 */
export function QuestProperties({ quest, proposer }: QuestPropertiesProps) {
  const now = new Date(useNow(60_000));
  const { stage, startDate, endDate, timeZone, reward } = quest;

  if (stage === "proposed")
    return (
      <>
        <SupportBar support={quest.support} />
        <ProposedBy item={quest} name={proposer} />
      </>
    );

  const dates = `${dayOf(startDate, timeZone)} → ${dayOf(endDate, timeZone)}`;
  return (
    <>
      {reward && <span className="text-contrast">{reward}</span>}
      <span {...ROW_DATE} className="tabular-nums" title={dates}>
        {stage === "upcoming"
          ? // the row doesn't say UTC, so its start is on the reader's clock
            `Starts ${relativeTime(now, new Date(startDate))}`
          : stage === "live"
            ? `Ends ${relativeTime(now, new Date(endDate), timeZone)}`
            : dates}
      </span>
    </>
  );
}

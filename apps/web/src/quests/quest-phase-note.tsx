import { questPhase } from "@intuition-box/core/delegation/delegation-window";
import {
  DELEGATE_CLOSES,
  DELEGATE_OPENS,
} from "@intuition-box/core/delegation/quest-vote-enforcer";

import { useNow } from "@/lib/use-now";

import { formatInstant } from "./quest-dates";

const utcDate = (seconds: bigint) =>
  formatInstant(new Date(Number(seconds) * 1000), "UTC");

/**
 * Which phase an ongoing quest is in (spec/plan/delegate-phase.md "Flow" 1),
 * under its stage: owners vote from the start, delegates join from
 * start + 3 days to end − 1 day, the last day is the owners' again. Only for
 * quests dated by timestamp atoms: the window exists only there (ADR 0002).
 */
export function QuestPhaseNote({ start, end }: { start: Date; end: Date }) {
  const now = useNow(60_000);
  const quest = {
    start: BigInt(Math.floor(start.getTime() / 1000)),
    end: BigInt(Math.floor(end.getTime() / 1000)),
  };
  const phase = questPhase(quest, BigInt(Math.floor(now / 1000)));
  if (phase === "owners")
    return (
      <>
        Your vote. Delegates vote from {utcDate(quest.start + DELEGATE_OPENS)}.
      </>
    );
  if (phase === "delegates")
    return <>Delegates vote until {utcDate(quest.end - DELEGATE_CLOSES)}.</>;
  if (phase === "last-day")
    return <>Last day: entries are still open, and only owners vote.</>;
  return null;
}

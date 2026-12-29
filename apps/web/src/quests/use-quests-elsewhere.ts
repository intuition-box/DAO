import { gqlRequest } from "@intuition-box/core/intuition/graphql";
import { otherNetwork } from "@intuition-box/core/intuition/network";
import {
  GET_TRIPLES_DETAILED,
  type GetTriplesDetailedData,
  type GetTriplesDetailedVars,
} from "@intuition-box/core/intuition/queries";
import { liveQuest } from "@intuition-box/core/quests/live-quest";
import { useQuery } from "@tanstack/react-query";

import type { Elsewhere } from "@/components/network-switch";
import { useCurveId } from "@/intuition/multivault";
import { useNow } from "@/lib/use-now";

import { formatEnd } from "./quest-dates";
import { questClaims, questSchedule, UNNAMED_QUEST } from "./use-quests";

/** A quest the other network has. */
export interface QuestElsewhere extends Elsewhere {
  id: string;
}

/**
 * A quest missing here, by its address or, without one, the one running now
 * (ADR 0185). All parts of the page share one answer until the page reloads.
 * Even a failure stands, unlike a read of this network (ADR 0184).
 */
export function useQuestElsewhere(id?: string): QuestElsewhere | undefined {
  // the default curve is the same one on both networks
  const curveId = useCurveId();
  const { key, graphqlUrl } = otherNetwork();
  const { data } = useQuery({
    // apart from the "intuition" reads, which every transaction reads again
    queryKey: ["other-network", key, "quests"],
    queryFn: () =>
      gqlRequest<GetTriplesDetailedData, GetTriplesDetailedVars>(
        GET_TRIPLES_DETAILED,
        questClaims(curveId),
        graphqlUrl,
      )
        .then((answer) => answer ?? null)
        .catch((e: unknown) => {
          console.warn(`[quest] ${key} couldn’t be asked`, e);
          return null;
        }),
    staleTime: "static",
    gcTime: Infinity,
  });
  const now = new Date(useNow(60_000));
  const quests = (data?.triples ?? []).flatMap(({ subject }) =>
    subject
      ? [{ subject, ...questSchedule(subject.as_subject_triples, now) }]
      : [],
  );
  const quest =
    id === undefined
      ? liveQuest(quests)
      : quests.find(({ subject }) => subject.term_id === id);
  if (!quest) return;
  const { subject, stage, end, timeZone } = quest;
  return {
    id: subject.term_id,
    title: subject.label || UNNAMED_QUEST,
    liveUntil:
      stage === "live" && end ? formatEnd(end, { timeZone }) : undefined,
  };
}

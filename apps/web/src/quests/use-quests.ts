import { useMemo } from "react";

import type { InboxQuest } from "@intuition-box/core/dao/inbox";
import type { Stage } from "@intuition-box/core/dao/stage";
import {
  GET_ATOM,
  GET_TRIPLES_DETAILED,
  type GetAtomData,
  type GetAtomVars,
  type GetTriplesDetailedData,
  type GetTriplesDetailedVars,
} from "@intuition-box/core/intuition/queries";
import {
  BEST_OF,
  META,
  QUEST_COLLECTION,
  QUEST_DURATION_DAYS,
} from "@intuition-box/core/quests/constants";
import {
  laterDateHolders,
  resolveQuestSchedule,
  scheduledBy,
  scheduleWitnessCandidates,
  type LaterDateHolder,
  type ScheduleTriple,
} from "@intuition-box/core/quests/schedule";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { getAddress } from "viem";

import { useCurveId } from "@/intuition/multivault";
import {
  intuitionKey,
  useIntuitionQuery,
} from "@/intuition/use-intuition-query";
import { QUEST_ADMINS } from "@/lib/constants";
import { useNow } from "@/lib/use-now";

import { adminMetaValue } from "./ontology";

/** Admins whose positions the schedule reads; the indexer's account ids are checksummed. */
const SCHEDULE_ADMINS = QUEST_ADMINS.map((a) => getAddress(a));

/** A quest whose name can't be read. */
export const UNNAMED_QUEST = "Unnamed quest";

export interface Quest {
  /** quest atom bytes32 term_id (route param `$id`) */
  id: string;
  title: string;
  description: string;
  /** e.g. "250 USDC", from the quest's "total cash prize" claim */
  reward: string;
  /** its own picture, when it has one */
  image?: string;
  startDate: string;
  endDate: string;
  /** 'UTC' when the dates are timestamp atoms: show them as UTC days (ADR 0010) */
  timeZone?: "UTC";
  stage: Stage;
  createdAt: string;
  /** who proposed it: the address that made its claim */
  proposer: string;
}

const IPFS_GATEWAY =
  (import.meta.env?.VITE_IPFS_GATEWAY as string | undefined) ||
  "gateway.pinata.cloud";

/** ipfs://… → https gateway URL; other strings are returned unchanged. */
export const ipfsToGatewayUrl = (url?: string | null): string | undefined => {
  if (!url) return undefined;
  if (!url.startsWith("ipfs://")) return url;
  return `https://${IPFS_GATEWAY}/ipfs/${url.replace("ipfs://", "")}`;
};

export const isTermId = (id?: string | null): id is string =>
  !!id && /^0x[0-9a-fA-F]{64}$/.test(id);

/**
 * Stage from the admin schedule: timestamp atoms an admin holds shares on
 * (UTC instants, ADR 0002), else the pinned dates of quests scheduled before
 * them, read as whole days in the visitor's timezone (lib/quest/schedule.ts).
 */
export function questSchedule(
  meta: ScheduleTriple[] | null | undefined,
  now = new Date(),
) {
  return resolveQuestSchedule(meta, {
    admins: QUEST_ADMINS,
    now,
    durationDays: QUEST_DURATION_DAYS,
    startsOn: META.startsOn,
    endsOn: META.endsOn,
  });
}

/**
 * The other admins whose later dates a quest shows instead of `account`'s own.
 * None for someone who is no admin, or holds no date of it.
 */
export function questLaterDates(
  meta: ScheduleTriple[] | null | undefined,
  account: string | undefined,
): LaterDateHolder[] {
  if (!account) return [];
  const held = scheduleWitnessCandidates(meta, {
    admins: QUEST_ADMINS,
    startsOn: META.startsOn,
    endsOn: META.endsOn,
  });
  return laterDateHolders(held, getAddress(account));
}

/** What the list of quests is cached under, for the page of one of them. */
const LIST = "quests";

interface QuestClaimsOptions {
  enabled?: boolean;
  /** Kept current as the graph changes, for what is about the quests; the rest reads them now and then. */
  live?: boolean;
}

/** What reads every quest: triples `(quest, "best of", "Intuition.box Quest")`, from anyone, the newest first. */
export const questClaims = (curveId: string): GetTriplesDetailedVars => ({
  where: {
    predicate: { label: { _eq: BEST_OF } },
    object: { label: { _eq: QUEST_COLLECTION } },
  },
  limit: 200,
  orderBy: [{ created_at: "desc" }],
  curveId,
  admins: SCHEDULE_ADMINS,
});

/** Every quest's claim, one per quest. */
function useQuestClaims({ enabled = true, live = true }: QuestClaimsOptions) {
  const curveId = useCurveId();
  const {
    data: triplesData,
    isLoading,
    error,
  } = useIntuitionQuery<GetTriplesDetailedData, GetTriplesDetailedVars>(
    [LIST],
    GET_TRIPLES_DETAILED,
    questClaims(curveId),
    { enabled, live },
  );

  // Several "best of" atoms could exist: one quest per subject.
  const triples = useMemo(() => {
    const seen = new Set<string>();
    return (triplesData?.triples ?? []).filter((t) => {
      if (!t.subject || seen.has(t.subject.term_id)) return false;
      seen.add(t.subject.term_id);
      return true;
    });
  }, [triplesData]);
  return { triples, isLoading, error };
}

/** A quest by its dates. */
export interface DatedQuest extends InboxQuest {
  stage: Stage;
  /** "250 USDC", once an admin gave it one. */
  reward?: string;
}

/** Every quest by its dates. */
export function useDatedQuests(options: QuestClaimsOptions = {}): {
  quests: DatedQuest[];
  isLoading: boolean;
  error: Error | null;
} {
  const { triples, isLoading, error } = useQuestClaims(options);
  const minute = useNow(60_000);
  const quests = useMemo(
    () =>
      triples.flatMap(({ subject, ...claim }) => {
        if (!subject) return [];
        const dates = subject.as_subject_triples;
        const { stage, start, end, timeZone } = questSchedule(
          dates,
          new Date(minute),
        );
        return [
          {
            id: subject.term_id,
            title: subject.label || UNNAMED_QUEST,
            claimId: claim.term_id,
            proposer: claim.creator_id,
            proposedAt: new Date(claim.created_at),
            stage,
            start,
            end,
            hasWindow: timeZone === "UTC",
            reward: adminMetaValue(dates, META.reward),
            scheduled: scheduledBy(dates, {
              admins: QUEST_ADMINS,
              startsOn: META.startsOn,
            }),
          },
        ];
      }),
    [triples, minute],
  );
  return { quests, isLoading, error };
}

/** A quest that ended. */
export interface EndedQuest {
  id: string;
  title: string;
  end: Date;
}

/** The quests that ended. */
export function useEndedQuests(): EndedQuest[] {
  return useDatedQuests().quests.flatMap(({ id, title, stage, end }) =>
    stage === "ended" && end ? [{ id, title, end }] : [],
  );
}

/**
 * Every quest, with what to do. Reward and pinned dates come from admin-created
 * triples (see ontology.ts), timestamp dates from triples an admin holds
 * shares on (see schedule.ts).
 */
export function useQuests(options: { enabled?: boolean } = {}) {
  const { triples, isLoading, error } = useQuestClaims(options);
  // a quest opens and ends on a page left open too
  const now = new Date(useNow(60_000));

  const quests: Quest[] = triples.map((triple) => {
    const subject = triple.subject!;
    const meta = subject.as_subject_triples;
    const schedule = questSchedule(meta, now);

    return {
      id: subject.term_id,
      title: subject.label || UNNAMED_QUEST,
      description: subject.value?.thing?.description ?? "",
      // object label is already "<amount> <ticker>"
      reward: adminMetaValue(meta, META.reward) || "",
      image: ipfsToGatewayUrl(subject.image),
      startDate: schedule.start?.toISOString() ?? "",
      endDate: schedule.end?.toISOString() ?? "",
      timeZone: schedule.timeZone,
      stage: schedule.stage,
      createdAt: triple.created_at,
      proposer: triple.creator_id,
    };
  });

  return { quests, isLoading, error };
}

/** A quest as the list holds it, and when that was read: now, while a list on the page keeps it live. */
function listedQuest(queryClient: QueryClient, termId?: string) {
  const lists = queryClient
    .getQueryCache()
    .findAll({ queryKey: intuitionKey(LIST) });
  for (const list of lists) {
    // only `useQuestClaims` writes under this key
    const data = list.state.data as GetTriplesDetailedData | undefined;
    const atom = data?.triples.find(
      (t) => t.subject?.term_id === termId,
    )?.subject;
    if (atom)
      return {
        data: { atom },
        readAt: list.isActive() ? Date.now() : list.state.dataUpdatedAt,
      };
  }
  return undefined;
}

/**
 * One quest atom (by bytes32 term_id), with what to do and its brief. Opened
 * from the list, it is there at once. `live`: it follows the graph, which reads
 * the name and the brief of a quest a few seconds after it is published.
 */
export function useQuestAtom(
  termId: string | undefined,
  { live = false }: { live?: boolean } = {},
) {
  const curveId = useCurveId();
  const valid = isTermId(termId);

  const queryClient = useQueryClient();
  const atomQuery = useIntuitionQuery<GetAtomData, GetAtomVars>(
    ["quest-atom"],
    GET_ATOM,
    { termId: termId ?? "", curveId, admins: SCHEDULE_ADMINS },
    {
      enabled: valid,
      live,
      staleTime: 30_000,
      initialData: () => listedQuest(queryClient, termId)?.data,
      initialDataUpdatedAt: () => listedQuest(queryClient, termId)?.readAt,
    },
  );

  return {
    atom: atomQuery.data?.atom ?? null,
    isLoading: valid && atomQuery.isLoading,
    error: !valid
      ? new Error(`Invalid quest id: ${termId ?? "(none)"}`)
      : atomQuery.error,
    // read, and this network has no such atom (ADR 0185)
    isMissing: valid && atomQuery.data?.atom === null,
  };
}

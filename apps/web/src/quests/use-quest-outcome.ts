import { useMemo } from "react";

import {
  EndNotReachedError,
  readQuestSnapshot,
  signalQuestData,
  type SnapshotDeps,
} from "@intuition-box/core/delegation/signal-snapshot";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { readMembershipClaims } from "@intuition-box/core/quests/resolution-reads";
import {
  memberVotes,
  scoreStandings,
} from "@intuition-box/core/quests/score-standings";
import { useQuery } from "@tanstack/react-query";
import { getAddress, isAddress } from "viem";

import {
  indexerRequest,
  useDelegationEnv,
} from "@/delegation/use-delegation-env";
import { useCurveId } from "@/intuition/multivault";
import { askAgain, readOf } from "@/intuition/use-intuition-query";
import { questAdmins } from "@/lib/constants";
import { useNow } from "@/lib/use-now";

import { useQuestStandings } from "./standings";

const NO_VOTES: ReturnType<typeof memberVotes> = {
  byEntry: new Map(),
  voters: [],
};

const SESSION = {
  staleTime: Infinity,
  gcTime: Infinity,
  // for half a minute after a quest closed, while the chain gets past its end
  retry: (failures: number, error: Error) =>
    failures < (error instanceof EndNotReachedError ? 5 : 1),
  refetchOnWindowFocus: false,
  refetchInterval: askAgain(),
} as const;

export interface QuestToCount {
  questId: string | undefined;
  end: Date | null | undefined;
}

/**
 * The vote of an ended quest as it stood at its snapshot block, the last block
 * at or before its end second (ADR 0076). Positions stay open after the end, so
 * current positions would let the result drift. MultiVault alone holds that
 * vote, so it is read on every network, with `QuestVoteEnforcer` or without.
 *
 * It reuses the delegate signal's reads and cache keys (ADR 0021): an ended
 * quest's snapshot never changes, so it is read once per session. `canRead` is
 * false while the quest runs, and from when the read fails until it answers.
 */
export function useQuestAtClose({ questId, end }: QuestToCount) {
  const curveId = useCurveId();
  const { client, scanFrom } = useDelegationEnv();
  const endDate = end ? end.toISOString() : "";
  const now = useNow(60_000);
  const ended = !!end && end.getTime() < now;

  const deps: SnapshotDeps | null = useMemo(
    () =>
      client
        ? {
            client,
            gql: indexerRequest,
            multivault: INTUITION.multivault,
            admins: questAdmins()
              .filter((a) => isAddress(a))
              .map((a) => getAddress(a)),
            curveId: BigInt(curveId),
            deployBlock: scanFrom ?? 0n,
          }
        : null,
    [client, scanFrom, curveId],
  );
  const wanted = ended && !!questId && !!deps;

  const claims = readOf(
    useQuery({
      queryKey: ["delegate-signal", "claims"],
      queryFn: () => readMembershipClaims(indexerRequest),
      enabled: wanted,
      ...SESSION,
    }),
  );
  const snapshot = readOf(
    useQuery({
      queryKey: ["delegate-signal", "snapshot", curveId, questId, endDate],
      queryFn: () =>
        readQuestSnapshot(deps!, { id: questId!, endDate }, claims.data!),
      enabled: wanted && !!claims.data,
      ...SESSION,
    }),
  );
  const error = claims.error ?? snapshot.error;

  const closed = useMemo(() => {
    if (!snapshot.data || !questId) return null;
    const { triples, members } = signalQuestData(
      { id: questId, title: "" },
      snapshot.data,
      [],
    );
    const { standings, totals } = scoreStandings([...triples]);
    return {
      standings,
      votes: memberVotes(triples),
      members: [...members],
      memberCount: members.length,
      memberVoters: [...totals.values()].filter((v) => v > 0).length,
      block: snapshot.data.block,
    };
  }, [snapshot.data, questId]);

  const canRead = wanted && !error;
  return { ended, closed, canRead, isLoading: canRead && !closed, error };
}

/**
 * The standings of a quest: live from the members' current positions while it
 * runs, and as they stood at its close once it has ended (`useQuestAtClose`).
 * Where the close cannot be read, the standings fall back to current positions
 * and say so with `source: 'live'`.
 */
export function useQuestOutcome({ questId, end }: QuestToCount) {
  const {
    ended,
    closed,
    canRead,
    isLoading,
    error: snapshotError,
  } = useQuestAtClose({ questId, end });
  // current positions: a running quest, or an ended one whose snapshot cannot be read
  const live = useQuestStandings(canRead ? undefined : questId);
  const liveVotes = useMemo(() => memberVotes(live.triples), [live.triples]);

  if (canRead) {
    return {
      source: "snapshot" as const,
      ended,
      standings: closed?.standings ?? [],
      /** how each member split its vote, per entry */
      votes: closed?.votes ?? NO_VOTES,
      members: closed?.members ?? [],
      memberCount: closed?.memberCount ?? 0,
      memberVoters: closed?.memberVoters ?? 0,
      block: closed?.block ?? null,
      isLoading,
      error: null,
      snapshotError: null,
    };
  }
  return {
    source: "live" as const,
    ended,
    standings: live.standings,
    votes: liveVotes,
    members: live.members as string[],
    memberCount: live.members.length,
    memberVoters: live.memberVoters,
    block: null,
    isLoading: live.isLoading,
    error: live.error,
    /** why an ended quest shows current positions, when a read failed */
    snapshotError,
  };
}

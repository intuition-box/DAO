import { useCallback, useRef } from "react";

import { findCanonicalAtomByLabel } from "@intuition-box/core/intuition/atoms";
import { gqlRequest } from "@intuition-box/core/intuition/graphql";
import { INTUITION } from "@intuition-box/core/intuition/network";
import type { SubjectTriple } from "@intuition-box/core/intuition/queries";
import {
  BEST_OF,
  META,
  QUEST_COLLECTION,
} from "@intuition-box/core/quests/constants";
import type { QuestDays } from "@intuition-box/core/quests/quest-days";
import {
  findHeldScheduleTriples,
  planDateSchedule,
} from "@intuition-box/core/quests/schedule";
import { useQuery } from "@tanstack/react-query";
import type { Hex, PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import { hashDataToIPFS, type PinnableThing } from "@/intuition/ipfs-utils";
import { useMultivault } from "@/intuition/multivault";
import { questAdmins } from "@/lib/constants";

import { isAdmin } from "./admins";

/**
 * Intuition.box Quest ontology (see spec/plan/quest-ontology.md):
 *
 *   (entry, "best of", quest)                   anyone, while the quest is live
 *   (quest, "best of", "Intuition.box Quest")   anyone: a quest proposal
 *   (quest, starts_on | ends_on, <unix time>)   admins: the schedule, held (ADR 0002)
 *   (quest, total cash prize, <amount ticker>)  admins: the reward
 *
 * The winner split is not stored: it comes from member votes (standings.ts).
 *
 * Quests and entries are schema.org Things with a `url` (brief / deliverable).
 */

// ------------------------------------------------------------------ reads

// in the browser only, where the network is the page's until it reloads
if (typeof window !== "undefined" && questAdmins().length === 0) {
  console.warn(
    `[quest] VITE_QUEST_ADMINS_${INTUITION.key.toUpperCase()} is empty: no quest can be scheduled, every quest shows as a proposal`,
  );
}

/** The quest's schedule / reward triples created by an admin. */
export const adminMeta = (triples: SubjectTriple[] | null | undefined) =>
  (triples ?? []).filter((t) => isAdmin(t.creator_id));

/** Object label of the first admin triple with this predicate label. */
export const adminMetaValue = (
  triples: SubjectTriple[] | null | undefined,
  predicateLabel: string,
): string | undefined =>
  adminMeta(triples).find((t) => t.predicate?.label === predicateLabel)?.object
    ?.label ?? undefined;

/** Term id of an atom by label (null until someone creates it). */
export function useAtomIdByLabel(label: string) {
  return useQuery({
    queryKey: ["atom-by-label", label],
    queryFn: async () =>
      (await findCanonicalAtomByLabel(label))?.term_id ?? null,
    staleTime: 5 * 60_000,
  });
}

// ------------------------------------------------------------------ writes

export type ThingInput = Required<Pick<PinnableThing, "name" | "url">> &
  Pick<PinnableThing, "description" | "image">;

const pin = async (thing: PinnableThing) =>
  (await hashDataToIPFS(thing)).ipfsHash;

/** URI of the canonical atom for a label: the existing one, or a newly pinned Thing. */
async function labelUri(label: string): Promise<{ id?: Hex; uri?: string }> {
  const atom = await findCanonicalAtomByLabel(label);
  if (atom) return { id: atom.term_id as Hex };
  return { uri: await pin({ name: label }) };
}

export function useQuestWrites() {
  const {
    ensureAtoms: ensureAtomsTx,
    ensureTriples: ensureTriplesTx,
    requireAccount,
    atomIdFromUri,
    depositBatch,
    redeemBatch,
  } = useMultivault();
  // wagmi's chain-generic client type; the reads are plain eth_calls
  const client = usePublicClient({ chainId: INTUITION.chain.id }) as
    | PublicClient
    | undefined;
  // last transaction sent, so callers can wait for the indexer to have it
  const lastHash = useRef<Hex | undefined>(undefined);
  const ensureAtoms = useCallback(
    async (uris: string[]) => {
      const r = await ensureAtomsTx(uris);
      if (r.hash) lastHash.current = r.hash;
      return r;
    },
    [ensureAtomsTx],
  );
  const ensureTriples = useCallback(
    async (...args: Parameters<typeof ensureTriplesTx>) => {
      const r = await ensureTriplesTx(...args);
      if (r.hash) lastHash.current = r.hash;
      return r;
    },
    [ensureTriplesTx],
  );

  /**
   * Resolves labels and pinned things to atom ids, creating every missing atom
   * in one transaction. Returns the ids in input order.
   */
  const atomIds = useCallback(
    async (items: Array<{ label: string } | { thing: PinnableThing }>) => {
      const resolved: Array<{ id?: Hex; uri?: string }> = await Promise.all(
        items.map(async (item) =>
          "label" in item
            ? labelUri(item.label)
            : { uri: await pin(item.thing) },
        ),
      );
      const uris = resolved.filter((r) => r.uri).map((r) => r.uri!);
      const { ids } = uris.length
        ? await ensureAtoms(uris)
        : { ids: [] as Hex[] };
      let next = 0;
      return resolved.map((r) => r.id ?? ids[next++]);
    },
    [ensureAtoms],
  );

  /** Anyone: pins the quest and claims (quest, best of, Intuition.box Quest). */
  const proposeQuest = useCallback(
    async (quest: ThingInput) => {
      const [questId, bestOf, collection] = await atomIds([
        { thing: quest },
        { label: BEST_OF },
        { label: QUEST_COLLECTION },
      ]);
      await ensureTriples([
        { subjectId: questId, predicateId: bestOf, objectId: collection },
      ]);
      return questId;
    },
    [atomIds, ensureTriples],
  );

  /** Anyone: pins the entry and claims (entry, best of, quest). */
  const submitEntry = useCallback(
    async (questId: Hex, entry: ThingInput) => {
      const [entryId, bestOf] = await atomIds([
        { thing: entry },
        { label: BEST_OF },
      ]);
      const { ids } = await ensureTriples([
        { subjectId: entryId, predicateId: bestOf, objectId: questId },
      ]);
      return ids[0];
    },
    [atomIds, ensureTriples],
  );

  /**
   * Admins: schedule + reward claims on a quest (ADRs 0002, 0009-0011).
   * The dates are plain-text timestamp atoms; the admin deposits the vault's
   * minimum FOR on both schedule triples, so they count, and redeems an earlier
   * schedule of the quest, so only one does. Four transactions at most: the
   * missing atoms, the missing triples, the FOR deposits, the redemption.
   * `reward` is null when an admin has already set it.
   */
  const scheduleQuest = useCallback(
    async (
      questId: Hex,
      s: QuestDays & { reward: { amount: number; unit: string } | null },
    ): Promise<void> => {
      if (!client) throw new Error(`No connection to ${INTUITION.chain.name}`);
      const admin = await requireAccount();
      const labels = await Promise.all(
        [
          META.startsOn,
          META.endsOn,
          ...(s.reward
            ? [META.reward, `${s.reward.amount} ${s.reward.unit}`]
            : []),
        ].map(labelUri),
      );
      const [startsOnId, endsOnId, rewardId, amountId] = await Promise.all(
        labels.map(async (l) => l.id ?? atomIdFromUri(l.uri!)),
      );
      const previous = await findHeldScheduleTriples(gqlRequest, {
        questId,
        predicateIds: [startsOnId, endsOnId],
        admin,
      });
      const plan = await planDateSchedule(client, {
        multivault: INTUITION.multivault,
        questId,
        admin,
        startsOnId,
        endsOnId,
        startDay: s.start,
        endDay: s.end,
        previous,
      });
      await ensureAtoms([
        ...labels.flatMap((l) => (l.uri ? [l.uri] : [])),
        ...plan.atoms,
      ]);
      await ensureTriples([
        ...plan.create,
        ...(s.reward
          ? [{ subjectId: questId, predicateId: rewardId, objectId: amountId }]
          : []),
      ]);
      if (plan.stakes.length) {
        const r = await depositBatch(
          plan.stakes.map((termId) => ({ termId, assets: plan.stake })),
        );
        lastHash.current = r.hash;
      }
      if (plan.redeem.length) {
        const r = await redeemBatch(
          plan.redeem.map((termId) => ({ termId, shares: "max" as const })),
        );
        lastHash.current = r.hash;
      }
    },
    [
      client,
      requireAccount,
      atomIdFromUri,
      depositBatch,
      redeemBatch,
      ensureAtoms,
      ensureTriples,
    ],
  );

  return {
    proposeQuest,
    submitEntry,
    scheduleQuest,
    lastHash: () => lastHash.current,
  };
}

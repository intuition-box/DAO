import { useEffect, useMemo, useRef, useState } from "react";

import {
  claimActivity,
  daoActivity,
  datesOf,
  isDateClaim,
  ITEM_KINDS,
  itemKindOf,
  questActivity,
  type ActivityRead,
  type ItemClaim,
  type ItemKind,
  type QuestDates,
} from "@intuition-box/core/dao/activity";
import {
  castByOf,
  isDelegatedVote,
  ownerWallets,
  signalAccount,
  votingAccountTxHashes,
  type Redemption,
} from "@intuition-box/core/delegation/delegated-votes";
import type { ManagerOf } from "@intuition-box/core/delegation/manager-attribution";
import {
  gqlRequest,
  gqlSubscribe,
} from "@intuition-box/core/intuition/graphql";
import {
  SUB_ACTIVITY_SIGNALS,
  SUB_ACTIVITY_TRIPLES,
  type ActivityClaim,
  type ActivitySignal,
  type ActivitySignalsData,
  type ActivityTriple,
  type ActivityTriplesData,
  type ActivityVars,
} from "@intuition-box/core/intuition/queries";
import { getAddress, isAddress, type Address } from "viem";

import { useCurveId } from "@/intuition/multivault";
import { isAdmin } from "@/quests/admins";

import { useItemClaims } from "./use-item-claims";
import { useRedeemedTxs } from "./use-redeemed-txs";
import { useManagers, useRedemptions } from "./use-redeemers";

/** What an event is about. */
export interface ActivityItem {
  kind: ItemKind;
  /** its atom's term ID, in its page's address, except a person's */
  id: string;
  label: string;
  /** the account a membership is about */
  address: string | null;
}

/** What an account did to something members decide. */
interface Act {
  id: string;
  /** the claim it is on */
  claimId: string;
  item: ActivityItem;
  at: Date;
  txHash: string;
  account: { id: string; label: string; image: string | null };
  /** a deposit a delegate cast from the owner's voting account (ADR 0020): `account` is the owner */
  delegated: boolean;
  /** the quest an entry is for; null for everything else */
  quest: { id: string; label: string } | null;
  /** assets moved, in wei (initial stake for a submission) */
  amount: bigint;
}

/** Something proposed, or a stake placed, moved or withdrawn. */
export interface StakeEvent extends Act {
  kind: "submitted" | "voted" | "withdrew" | "flipped";
  /** FOR / AGAINST for votes and withdrawals; the new side for a flip */
  side?: "for" | "against";
  /** flips only: the side that was withdrawn */
  fromSide?: "for" | "against";
  /** flips only: assets withdrawn from the old side (wei) */
  withdrawnAmount?: bigint;
}

/** The dates an admin gave a quest, which schedules it (glossary, Scheduled quest), or took back. */
export interface DatesEvent extends Act {
  kind: "scheduled" | "unscheduled";
  dates: QuestDates;
}

export type ActivityEvent = StakeEvent | DatesEvent;

export const isStake = (event: ActivityEvent): event is StakeEvent =>
  event.kind !== "scheduled" && event.kind !== "unscheduled";

export type FeedStatus = "connecting" | "live" | "polling" | "error";

const POLL_MS = 10_000;
/** How long what just came in stands out. */
const FRESH_MS = 6000;

const asQuery = (doc: string) => doc.replace(/^\s*subscription/, "query");

const accountOf = (a: ActivitySignal["account"]) =>
  a ?? {
    id: "0x0000000000000000000000000000000000000000",
    label: "",
    image: null,
  };

/** What a claim is about, among the kinds a feed shows; null for any other claim. */
function subjectOf(
  claim: ActivityClaim | null | undefined,
  kinds: readonly ItemKind[],
): Pick<ActivityEvent, "claimId" | "item" | "quest"> | null {
  if (!claim?.subject || !claim.object) return null;
  const kind = itemKindOf(claim);
  if (!kind || !kinds.includes(kind)) return null;
  const { term_id: id, label, data } = claim.subject;
  return {
    claimId: claim.term_id,
    item: {
      kind,
      id,
      label,
      address:
        kind === "member" && data && isAddress(data) ? getAddress(data) : null,
    },
    quest:
      kind === "entry"
        ? { id: claim.object.term_id, label: claim.object.label }
        : null,
  };
}

/**
 * Merge both feeds into one timeline. A submission's creation also emits a
 * deposit signal (the proposer's initial stake) in the same transaction: fold
 * it into the "submitted" event instead of listing it twice. An admin's stakes
 * on a quest's two dates are one event.
 */
function merge(
  signals: ActivitySignal[],
  triples: ActivityTriple[],
  kinds: readonly ItemKind[],
  limit: number,
  redemptions: Readonly<Record<string, readonly Redemption[]>>,
  managers: readonly ManagerOf[],
): ActivityEvent[] {
  const created = new Map(
    triples.map((t) => [`${t.transaction_hash}:${t.term_id}`, t]),
  );
  const initialStake = new Map<string, bigint>();
  const dated = new Map<string, DatesEvent>();
  const events: ActivityEvent[] = [];

  for (const s of signals) {
    const claim = s.term?.triple;
    const subject = subjectOf(claim, kinds);
    if (!claim || !subject) continue;
    const side = s.term?.type === "CounterTriple" ? "against" : "for";
    if (isDateClaim(claim)) {
      const account = accountOf(signalAccount(s));
      const dates = datesOf(claim);
      // only an admin's stake FOR a date gives it to the quest
      if (!dates || side === "against" || !isAdmin(account.id)) continue;
      const kind = s.redemption_id ? "unscheduled" : "scheduled";
      const id = [kind, s.transaction_hash, account.id, subject.item.id].join(
        ":",
      );
      const other = dated.get(id);
      if (other) {
        other.dates = { ...other.dates, ...dates };
        continue;
      }
      const event: DatesEvent = {
        id,
        kind,
        dates,
        at: new Date(s.created_at),
        txHash: s.transaction_hash,
        account,
        delegated: false,
        ...subject,
        // the minimum a stake takes: it says nothing of the quest
        amount: 0n,
      };
      dated.set(id, event);
      events.push(event);
      continue;
    }
    const key = `${s.transaction_hash}:${subject.claimId}`;
    if (s.deposit_id && side === "for" && created.has(key)) {
      initialStake.set(key, (initialStake.get(key) ?? 0n) + BigInt(s.delta));
      continue;
    }
    events.push({
      id: s.id,
      kind: s.redemption_id ? "withdrew" : "voted",
      side,
      at: new Date(s.created_at),
      txHash: s.transaction_hash,
      account: accountOf(signalAccount(s)),
      // a delegation covers quests' entries only: elsewhere, whoever paid, the stake is its receiver's
      delegated:
        subject.item.kind === "entry" &&
        isDelegatedVote(
          s,
          redemptions[s.transaction_hash.toLowerCase()],
          managers,
        ),
      ...subject,
      amount: BigInt(s.delta),
    });
  }

  for (const t of triples) {
    const subject = subjectOf(t, kinds);
    // a date someone claimed: it counts once an admin holds it
    if (!subject || isDateClaim(t)) continue;
    events.push({
      id: `submitted:${t.term_id}`,
      kind: "submitted",
      at: new Date(t.created_at),
      txHash: t.transaction_hash,
      account: accountOf(t.creator),
      delegated: false,
      ...subject,
      amount: initialStake.get(`${t.transaction_hash}:${t.term_id}`) ?? 0n,
    });
  }

  return groupFlips(
    events.sort((a, b) => b.at.getTime() - a.at.getTime()),
  ).slice(0, limit);
}

/** Max gap between the withdrawal and the vote of one flip (two transactions). */
const FLIP_WINDOW_MS = 10 * 60 * 1000;

/**
 * A flip is sent as two transactions: withdraw side A, then vote side B on the
 * same claim. Show the pair as one "flipped" event. Input/output are newest
 * first.
 */
function groupFlips(events: ActivityEvent[]): ActivityEvent[] {
  const used = new Set<string>();
  const out: ActivityEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const vote = events[i];
    if (used.has(vote.id)) continue;
    if (vote.kind !== "voted") {
      out.push(vote);
      continue;
    }
    // the matching withdrawal is older (later in the list), within the window
    const w = events
      .slice(i + 1)
      .find(
        (e): e is StakeEvent =>
          !used.has(e.id) &&
          e.kind === "withdrew" &&
          e.account.id.toLowerCase() === vote.account.id.toLowerCase() &&
          e.claimId === vote.claimId &&
          e.side !== vote.side &&
          vote.at.getTime() - e.at.getTime() >= 0 &&
          vote.at.getTime() - e.at.getTime() <= FLIP_WINDOW_MS,
      );
    if (!w) {
      out.push(vote);
      continue;
    }
    used.add(w.id);
    out.push({
      ...vote,
      id: `flip:${vote.id}`,
      kind: "flipped",
      fromSide: w.side,
      withdrawnAmount: w.amount,
    });
  }
  return out;
}

/** One row once: two reads of a feed may answer with the same one. */
const once = <T>(rows: readonly T[], idOf: (row: T) => string): T[] => [
  ...new Map(rows.map((row) => [idOf(row), row])).values(),
];

export interface ActivityFeedOptions {
  /** one quest: its entries and their votes */
  questId?: string;
  /** with a quest: the claim that proposed it, the stakes on it and its dates, besides its entries */
  isWholeQuest?: boolean;
  /** one claim, a value's, a budget line's or a membership's: its own, or besides the `account`'s */
  claimId?: string;
  /** a wallet address: only what it did (spec/plan/profile.md "Decided" 7) */
  account?: string;
  /** only these kinds of items, a list that stays the same from render to render */
  kinds?: readonly ItemKind[];
  limit?: number;
  /** candidate wallets whose DAs resolve a redeeming DA to its delegate wallet */
  candidates?: readonly Address[];
}

/**
 * Live activity, newest first: what was proposed, submitted or nominated,
 * the stakes placed, moved and withdrawn, and the dates admins gave the
 * quests. It is the whole DAO's, or one quest's (`questId`), one claim's
 * (`claimId`), one wallet's (`account`). A wallet's holds the deposits a
 * delegate cast for it, read as its own (ADR 0020), and the votes it cast for
 * others as a delegate (ADR 0023). A wallet and a claim together are what
 * someone did, and what was done about them.
 * A plain request brings the first rows, then GraphQL subscriptions over
 * websocket keep them current (Hasura live queries re-send the result on every
 * change); falls back to polling if the socket fails.
 * `freshIds` = events that arrived after the first load (for highlighting).
 */
export function useActivityFeed({
  questId,
  isWholeQuest = false,
  claimId,
  account,
  kinds = ITEM_KINDS,
  limit = 50,
  candidates,
}: ActivityFeedOptions) {
  /** The last full answer, and the kinds it was for. */
  const [rows, setRows] = useState<{
    kinds: readonly ItemKind[];
    signals: ActivitySignal[];
    triples: ActivityTriple[];
  } | null>(null);
  const [status, setStatus] = useState<FeedStatus>("connecting");
  const [error, setError] = useState<unknown>(null);

  const curveId = useCurveId();
  // the indexer's account ids are checksummed
  const who = useMemo(
    () => (account && isAddress(account) ? getAddress(account) : null),
    [account],
  );
  // the History waits for the transactions the wallet redeemed, so their votes come with the first load
  const redeemed = useRedeemedTxs(who);

  // one quest and one claim are asked for by their IDs, everything else by its claims'
  const isWide = !questId && (!claimId || !!who);
  const known = useItemClaims(isWide);
  // a claim made since that read is in the feed before it is in its list
  const made = (isWide ? (rows?.triples ?? []) : []).flatMap(
    (t): ItemClaim[] => {
      const kind = itemKindOf(t);
      return kind ? [{ kind, id: t.term_id }] : [];
    },
  );
  const wide = once([...known.claims, ...made], (claim) => claim.id).filter(
    (claim) => kinds.includes(claim.kind),
  );
  const wideKey = wide
    .map((claim) => claim.id)
    .sort()
    .join(",");
  // the list is rebuilt each render; its content is the key
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const claims = useMemo(() => wide, [wideKey]);

  const isSettled = redeemed.settled && (!isWide || known.settled);
  const reads = useMemo((): ActivityRead[] | null => {
    if (!isSettled) return null;
    if (questId)
      return [questActivity(questId, { curveId, isWhole: isWholeQuest })];
    return [
      ...(isWide
        ? daoActivity({
            curveId,
            kinds,
            claims,
            wallet: who,
            redeemedTxs: redeemed.hashes,
          })
        : []),
      ...(claimId ? [claimActivity(claimId, { curveId })] : []),
    ];
  }, [
    isSettled,
    isWide,
    questId,
    isWholeQuest,
    claimId,
    kinds,
    curveId,
    who,
    claims,
    redeemed.hashes,
  ]);

  // another quest, claim, wallet or page size starts the feed again: the rows clear at once,
  // so another wallet's rows never show while this one's hashes load
  const [feedFor, setFeedFor] = useState({
    questId,
    claimId,
    who,
    limit,
    settled: redeemed.settled,
    hashes: redeemed.hashes,
  });
  if (
    feedFor.questId !== questId ||
    feedFor.claimId !== claimId ||
    feedFor.who !== who ||
    feedFor.limit !== limit ||
    feedFor.settled !== redeemed.settled ||
    feedFor.hashes !== redeemed.hashes
  ) {
    setFeedFor({
      questId,
      claimId,
      who,
      limit,
      settled: redeemed.settled,
      hashes: redeemed.hashes,
    });
    setRows(null);
    setStatus("connecting");
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!reads) return;
    const asked = reads.map((read) => ({
      // Over-fetch each source a little: the merge folds and re-slices.
      sigVars: { where: read.stakes, limit: limit * 2 },
      triVars: { where: read.claims, limit },
    }));
    // shown once every read has answered: until then, what was there stays
    const answers: Array<Partial<ActivitySignalsData & ActivityTriplesData>> =
      reads.map(() => ({}));
    const show = () => {
      if (answers.some((a) => !a.signals || !a.triples)) return;
      setRows({
        kinds,
        signals: once(
          answers.flatMap((a) => a.signals ?? []),
          (s) => s.id,
        ),
        triples: once(
          answers.flatMap((a) => a.triples ?? []),
          (t) => t.term_id,
        ),
      });
    };
    const answer = (i: number, part: (typeof answers)[number]) => {
      answers[i] = { ...answers[i], ...part };
      show();
    };

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let disposed = false;
    const unsubs: Array<() => void> = [];

    const ask = () =>
      Promise.all(
        asked.map(async ({ sigVars, triVars }) => {
          const [{ signals }, { triples }] = await Promise.all([
            gqlRequest<ActivitySignalsData, ActivityVars>(
              asQuery(SUB_ACTIVITY_SIGNALS),
              sigVars,
            ),
            gqlRequest<ActivityTriplesData, ActivityVars>(
              asQuery(SUB_ACTIVITY_TRIPLES),
              triVars,
            ),
          ]);
          return { signals, triples };
        }),
      );

    const poll = async () => {
      try {
        const polled = await ask();
        if (disposed) return;
        polled.forEach((part, i) => {
          answers[i] = part;
        });
        show();
        setStatus("polling");
      } catch (e) {
        if (!disposed) {
          setError(e);
          setStatus("error");
        }
      }
    };

    const fallback = (e: unknown) => {
      if (disposed || pollTimer) return;
      console.warn("[activity] subscription failed, polling instead", e);
      unsubs.forEach((u) => u());
      void poll();
      pollTimer = setInterval(poll, POLL_MS);
    };

    try {
      asked.forEach(({ sigVars, triVars }, i) => {
        unsubs.push(
          gqlSubscribe<ActivitySignalsData, ActivityVars>(
            SUB_ACTIVITY_SIGNALS,
            sigVars,
            {
              next: ({ signals }) => {
                answer(i, { signals });
                setStatus((st) => (st === "connecting" ? "live" : st));
              },
              error: fallback,
            },
          ),
          gqlSubscribe<ActivityTriplesData, ActivityVars>(
            SUB_ACTIVITY_TRIPLES,
            triVars,
            {
              next: ({ triples }) => answer(i, { triples }),
              error: fallback,
            },
          ),
        );
      });
    } catch (e) {
      fallback(e);
    }

    // a request answers in half the time a subscription takes to start: it
    // fills in what the socket has not said yet, which then keeps it current
    void ask().then(
      (first) => {
        if (disposed || pollTimer) return;
        first.forEach((part, i) => {
          answers[i] = { ...part, ...answers[i] };
        });
        show();
      },
      () => undefined, // the socket answers, or falls back to polling
    );

    return () => {
      disposed = true;
      unsubs.forEach((u) => u());
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [reads, kinds, limit]);

  const vaTxHashes = useMemo(
    () => (rows ? votingAccountTxHashes(rows.signals) : []),
    [rows],
  );
  const redemptions = useRedemptions(vaTxHashes);
  const candidateWallets = useMemo(
    () => [
      ...(rows ? ownerWallets(rows.signals) : []),
      ...(who ? [who] : []),
      ...(candidates ?? []),
    ],
    [rows, who, candidates],
  );
  const managers = useManagers(candidateWallets);

  // the kinds just picked show at once from what is there, then in full
  const events = useMemo(
    () =>
      rows
        ? merge(rows.signals, rows.triples, kinds, limit, redemptions, managers)
        : null,
    [rows, kinds, limit, redemptions, managers],
  );
  const castBy = useMemo(
    () => (rows ? castByOf(rows.signals, redemptions, managers) : {}),
    [rows, redemptions, managers],
  );
  const isBehind = !!rows && rows.kinds !== kinds;

  // Remember what was there at first load so newer events can be highlighted.
  const seen = useRef<Set<string> | null>(null);
  const [freshIds, setFreshIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    // another wallet, or other kinds: their first load is not news either
    if (!events || isBehind) {
      seen.current = null;
      return;
    }
    const known = seen.current;
    if (!known) {
      seen.current = new Set(events.map((e) => e.id));
      return;
    }
    const fresh = events.filter((e) => !known.has(e.id)).map((e) => e.id);
    if (fresh.length === 0) return;
    fresh.forEach((id) => known.add(id));
    setFreshIds((prev) => new Set([...prev, ...fresh]));
  }, [events, isBehind]);
  // the highlight fades a few seconds after the last one came
  useEffect(() => {
    if (freshIds.size === 0) return;
    const fade = setTimeout(() => setFreshIds(new Set()), FRESH_MS);
    return () => clearTimeout(fade);
  }, [freshIds]);

  const isFailed = status === "error" || !!known.error;
  return {
    events: events ?? [],
    loading: !isFailed && (!events || (isBehind && events.length === 0)),
    status: isFailed
      ? ("error" as const)
      : isBehind && status === "live"
        ? ("connecting" as const)
        : status,
    error: error ?? known.error,
    freshIds,
    /** the transactions the wallet redeemed as a delegate (ADR 0023), for the History's chips (ADR 0024) */
    redeemedTxs: redeemed.hashes,
    /** transaction hash (lowercase) → the delegate who cast it, from `RedeemedDelegation` logs (ADR 0025) */
    castBy,
  };
}

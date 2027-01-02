import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  vaultOf,
  type GetTriplesWithPositionsData,
} from "@intuition-box/core/intuition/queries";
import { useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@waveso/ui/dialog";
import { Subject } from "rxjs";
import { distinctUntilChanged } from "rxjs/operators";
import { formatEther, formatUnits, type Hex } from "viem";

import { DEFAULT_FLOAT, fmtTrust, parseAmount } from "@/components/amount";
import { AmountForm } from "@/components/amount-form";
import { AccountSetup } from "@/delegation/account-setup";
import { BrowserKeys } from "@/delegation/manager-security";
import { useAccountSetup } from "@/delegation/use-account-setup";
import { needsRecovery } from "@/delegation/use-manager-security";
import { useManagerSecurity } from "@/delegation/use-manager-security";
import { readHeldAgain } from "@/intuition/indexer";
import {
  unconfirmed,
  useMultivault,
  useProtocolConfig,
} from "@/intuition/multivault";
import { useAuth } from "@/lib/use-auth";
import { useQuestAtom } from "@/quests/use-quests";

import {
  handleSliderChange as handleSliderChangeWithValidation,
  resetAllSliders as resetAllSlidersWithValidation,
  resetSingleSlider as resetSingleSliderWithValidation,
} from "./handle-slider-change";
import { heldOn } from "./held-stake";
import { OneClaimForm } from "./one-claim-form";
import {
  PendingOperationsPanel,
  type OpRun,
  type OpStep,
} from "./pending-operations-panel";
import {
  carryOver,
  heldShares,
  heldVote,
  isSameVote,
  leaveAlone,
  planVote,
  type HeldVote,
  type Vote,
} from "./plan-vote";
import { sortItems } from "./sort-items";
import { StillSyncing } from "./still-syncing";
import {
  type ClaimHint,
  ClaimPosition,
  type ClaimSide,
  type VoteItem,
} from "./types";
import { UnderMinimum } from "./under-minimum";
import { useCatchUp } from "./use-catch-up";
import { useHeldCheck } from "./use-held-check";
import { castOutcome, useOwnVote, type OwnVotePrep } from "./use-own-vote";
import { VotingPageView } from "./voting-page-view";

/** Per-claim figures shown instead of the global ones (e.g. members only). */
export type RowStats = {
  tvlFor: bigint;
  tvlAgainst: bigint;
  numFor: number;
  numAgainst: number;
};

interface VotingPageProps {
  triplesData: GetTriplesWithPositionsData | undefined;
  userAddress: string | undefined;
  /**
   * Ranking perspective: claim ids in display order, and optionally the figures
   * to show per claim. Without it, rows follow the user's sliders, then TVL.
   */
  ranking?: {
    /** identifies the perspective: the sliders are re-filled when it changes */
    key: string;
    order: string[];
    stats?: Map<string, RowStats>;
    /**
     * Slider values (−100…100) to start from in this perspective, e.g. how
     * everyone voted. Still editable: they are a suggested vote. Omitted: the
     * user's own positions.
     */
    preset?: Record<string, number>;
  };
  /** shared-claim line above the list (default: quest entries) */
  claimHint?: ClaimHint;
  /** The vote has ended: the cards show the percentages, nothing can be moved or submitted. */
  closed?: boolean;
  /** Extra content at the bottom of each card, by the claim's triple id. */
  renderExtra?: (tripleId: string) => React.ReactNode;
  /** Closed only: content beside each card's percentage, by the claim's triple id. */
  renderBeside?: (tripleId: string) => React.ReactNode;
  /** The quest's atom: votes go through this browser's key when the account is set up (ADR 0070). */
  questId?: string;
  /** One claim, on its item's own page: a side and an amount instead of the sliders. */
  isSingle?: boolean;
}

export const StakeDistribution = ({
  isSingle = false,
  triplesData,
  userAddress,
  ranking,
  claimHint,
  closed = false,
  renderExtra,
  renderBeside,
  questId,
}: VotingPageProps) => {
  const [selectedTab, setSelectedTab] = useState("voting");
  const [pickedPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const currency = INTUITION.currencySymbol;

  const queryClient = useQueryClient();
  const { depositBatch, redeemBatch, isPending } = useMultivault();
  const { authenticated, login } = useAuth();
  const { data: protocolConfig } = useProtocolConfig();
  // the own vote through the delegation account (ADR 0070): its key casts it, the setup first opens at a first vote (ADR 0072)
  const { atom: questAtom } = useQuestAtom(questId);
  const ownVote = useOwnVote({
    questId: questId as
      | Hex
      | undefined /* the route's quest id: a 32-byte term id */,
    meta: questAtom?.as_subject_triples,
  });
  const setup = useAccountSetup();
  const [showSetup, setShowSetup] = useState(false);
  const [topUp, setTopUp] = useState<{ need: bigint; have: bigint } | null>(
    null,
  );

  // Transform the GraphQL data into our VoteItem format
  const data: VoteItem[] = useMemo(() => {
    if (!triplesData?.triples) return [];

    return triplesData.triples.map((triple) => {
      const forVault = vaultOf(triple.term);
      const againstVault = vaultOf(triple.counter_term);
      const stake = heldOn(triple);

      const override = ranking?.stats?.get(triple.term_id);
      const tvlFor = override?.tvlFor ?? BigInt(forVault?.total_assets ?? "0");
      const tvlAgainst =
        override?.tvlAgainst ?? BigInt(againstVault?.total_assets ?? "0");
      const numFor = override?.numFor ?? forVault?.position_count ?? 0;
      const numAgainst =
        override?.numAgainst ?? againstVault?.position_count ?? 0;

      return {
        id: triple.term_id as Hex,
        counterTermId: triple.counter_term_id as Hex,
        numPositionsFor: numFor,
        numPositionsAgainst: numAgainst,
        totalTVL: (tvlFor + tvlAgainst).toString(),
        tvlFor: tvlFor.toString(),
        tvlAgainst: tvlAgainst.toString(),
        currency,
        subject: triple.subject?.label ?? "",
        subjectDescription:
          triple.subject?.value?.thing?.description || undefined,
        subjectUrl: triple.subject?.value?.thing?.url || undefined,
        predicate: triple.predicate?.label ?? "",
        object: triple.object?.label ?? "",
        votesCount: numFor + numAgainst,
        userShares: stake?.shares.toString(),
        userPosition: stake?.wei.toString(),
        positionDirection: stake?.side,
        forSharePrice: forVault?.current_share_price ?? "0",
        againstSharePrice: againstVault?.current_share_price ?? "0",
      };
    });
  }, [triplesData, currency, ranking?.stats]);

  // The total (in TRUST) the visitor wants staked on the list, as typed, and
  // each claim's share of it. The shares are the vote: a new total keeps them.
  const held = useMemo(() => heldVote(data), [data]);
  const [ethAmount, setEthAmount] = useState(held.total);
  const [sliderValues, setSliderValues] = useState(held.split);
  const [debouncedSliderValues, setDebouncedSliderValues] = useState(
    held.split,
  );
  const set: Vote = { total: ethAmount, split: sliderValues };

  // whose vote it is: another account opens on its own, and one who connects
  // keeps what they set before
  const [account, setAccount] = useState(userAddress);
  const isAnother = !!account && !!userAddress && account !== userAddress;
  if (userAddress && account !== userAddress) setAccount(userAddress);

  // A perspective fills the sliders with its votes, once they are read; the
  // visitor then adjusts and submits. One's own vote also fills the total, and
  // follows what is held: a stake that landed, less its fee, leaves nothing to
  // add, and one redeemed isn't staked again. A vote the visitor is setting
  // stays, in any perspective, and follows it on the claims they didn't touch.
  const presetKey = ranking?.key ?? "mine";
  const isOwnVote = presetKey === "mine";
  const split = isOwnVote ? held.split : ranking?.preset;
  const [filled, setFilled] = useState<{
    perspective: string;
    /** The vote the form was given, which the visitor's own is told by. */
    vote: Vote;
    from: HeldVote;
  } | null>(null);
  const fill = (vote: Vote, from: HeldVote, given = vote) => {
    setFilled({ perspective: presetKey, vote: given, from });
    setEthAmount(vote.total);
    setSliderValues(vote.split);
    setDebouncedSliderValues(vote.split);
  };
  const isNew = filled?.perspective !== presetKey || isAnother;
  const hasMoved = !!filled && filled.from.key !== held.key;
  // whether the vote is the visitor's, not sent or not all of it. On an item's
  // own page, an amount is no vote until a side is picked
  const isBlank = isSingle && !Object.values(sliderValues).some(Boolean);
  const isSet = !!filled && !isBlank && !isSameVote(set, filled.vote);
  // the claim "Redeem now" has just taken a stake out of
  const [redeemed, setRedeemed] = useState<string>();
  const { problem } = parseAmount(ethAmount);
  if (filled && redeemed) {
    // it isn't the vote's any more, whatever was set on it
    setRedeemed(undefined);
    if (isSingle) fill(held, held);
    else if (isSet && !problem)
      fill(leaveAlone(set, filled.from, redeemed), filled.from, filled.vote);
  } else if (filled && hasMoved && isSet && !isAnother) {
    // not off a total that is being typed
    if (!problem) {
      const { vote, from } = carryOver(set, filled.from, held);
      fill(vote, from, held);
    }
  } else if (split && (isNew || (isOwnVote && hasMoved))) {
    // a perspective keeps the visitor's total
    const total = isOwnVote || isAnother ? held.total : ethAmount;
    fill({ total, split }, held);
  } else if (hasMoved) {
    setFilled({ ...filled, from: held });
  }

  const sliderSubject = useRef(new Subject<{ id: string; value: number }>());

  const itemsById = useMemo(
    () => new Map(data.map((item) => [item.id as string, item])),
    [data],
  );

  useEffect(() => {
    const subscription = sliderSubject.current
      .pipe(
        distinctUntilChanged(
          (prev, curr) => prev.id === curr.id && prev.value === curr.value,
        ),
      )
      .subscribe(({ id, value }) => {
        setDebouncedSliderValues((prev) => ({
          ...prev,
          [id]: value,
        }));
      });

    return () => subscription.unsubscribe();
  }, []);

  // Order set by drag and drop; cleared when the perspective changes.
  const [manualOrder, setManualOrder] = useState<string[] | null>(null);
  const [orderFor, setOrderFor] = useState(presetKey);
  if (orderFor !== presetKey) {
    setOrderFor(presetKey);
    setManualOrder(null);
  }

  // the claims in the order shown: dragged, else the perspective's ranking, else by the votes being set
  const rankingOrder = ranking?.order;
  const sortedItemIds = useMemo(() => {
    if (manualOrder) {
      const known = new Set(manualOrder);
      return [
        ...manualOrder.filter((id) => itemsById.has(id)),
        ...data.filter((d) => !known.has(d.id)).map((d) => d.id),
      ];
    }
    if (rankingOrder?.length) {
      const index = new Map(rankingOrder.map((id, i) => [id, i]));
      return [...data]
        .sort(
          (a, b) =>
            (index.get(a.id) ?? Infinity) - (index.get(b.id) ?? Infinity),
        )
        .map((item) => item.id);
    }
    return sortItems(data, debouncedSliderValues).map((item) => item.id);
  }, [manualOrder, itemsById, data, rankingOrder, debouncedSliderValues]);

  const sortedItems = useMemo(() => {
    return sortedItemIds
      .map((id) => itemsById.get(id))
      .filter(Boolean) as VoteItem[];
  }, [itemsById, sortedItemIds]);

  const totalPages = Math.max(1, Math.ceil(sortedItems.length / rowsPerPage));
  // longer pages, or fewer claims, can leave fewer pages than the one picked
  const currentPage = Math.min(pickedPage, totalPages);

  const paginatedItems = useMemo(() => {
    const startIndex = (currentPage - 1) * rowsPerPage;
    return sortedItems.slice(startIndex, startIndex + rowsPerPage);
  }, [sortedItems, currentPage, rowsPerPage]);

  /**
   * Drag and drop: move a claim to another position (index within the page).
   * Each position keeps its share and the claims trade places: moving #3 to
   * the top gives it #1's share, and #1, #2 move down one slot with theirs.
   */
  const moveItem = (id: string, toIndexInPage: number) => {
    const order = sortedItemIds;
    const from = order.indexOf(id);
    const to = Math.max(
      0,
      Math.min(
        order.length - 1,
        (currentPage - 1) * rowsPerPage + toIndexInPage,
      ),
    );
    if (from < 0 || from === to) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, id);
    const shares = order.map((oid) => sliderValues[oid] ?? 0);
    const values = Object.fromEntries(
      next
        .map((nid, i) => [nid, shares[i]] as const)
        .filter(([, v]) => v !== 0),
    );
    setManualOrder(next);
    setSliderValues(values);
    setDebouncedSliderValues(values);
  };

  const tabs = [
    { value: "overview", label: "Overview" },
    { value: "voting", label: "Voting" },
    { value: "results", label: "Results" },
  ];

  const totalAbsoluteValue = useMemo(() => {
    const total = Object.values(sliderValues).reduce(
      (sum, value) => sum + Math.abs(value),
      0,
    );
    return Math.round(total * 100) / 100;
  }, [sliderValues]);

  const minDeposit = protocolConfig?.minDeposit ?? 0n;
  const from = isOwnVote ? filled?.from : undefined;
  const plan = useMemo(
    () =>
      planVote({
        items: data,
        vote: { total: ethAmount, split: sliderValues },
        from,
        minDeposit,
      }),
    [data, ethAmount, sliderValues, from, minDeposit],
  );
  const { isAmountMissing } = plan;

  const hasChanges = plan.redeems.length > 0 || plan.deposits.length > 0;
  const isTooSmall = plan.tooSmall.length > 0;
  const [run, setRun] = useState<OpRun | null>(null);
  const closeRun = useCallback(() => setRun(null), []);
  const running = run?.status === "running";
  // Until the page shows what was sent, the plan would offer it once more.
  const { behind, follow, unfollow } = useCatchUp();
  const isBehind = data.some(
    ({ id, counterTermId }) => behind.has(id) || behind.has(counterTermId),
  );
  const checkHeld = useHeldCheck();
  // Not connected: the button opens the wallet modal instead of submitting.
  const needsWallet = !authenticated || !userAddress;
  const canSubmit = needsWallet
    ? true
    : hasChanges &&
      !isTooSmall &&
      totalAbsoluteValue <= 100 &&
      !isPending &&
      !running &&
      !isBehind;
  const hasPositions = data.some((item) => !!item.userShares);

  const submitLabel = (() => {
    if (needsWallet) return "Connect wallet to vote";
    if (isBehind) return "Syncing your new positions…";
    if (isAmountMissing) return "Enter an amount";
    if (totalAbsoluteValue > 100)
      return `${totalAbsoluteValue}% allocated (max 100%)`;
    const action = hasPositions ? "Update vote" : "Submit vote";
    // what holds it back is said beside the button, with the ways out
    if (isTooSmall) return action;
    if (!hasChanges) return "No changes to submit";
    const parts: string[] = [];
    const newVotes = plan.deposits.length - plan.flips;
    if (newVotes > 0) parts.push(`${newVotes} vote${newVotes > 1 ? "s" : ""}`);
    if (plan.flips > 0)
      parts.push(`${plan.flips} flip${plan.flips > 1 ? "s" : ""}`);
    if (plan.withdrawals > 0)
      parts.push(
        `${plan.withdrawals} withdrawal${plan.withdrawals > 1 ? "s" : ""}`,
      );
    return `${action} (${parts.join(", ")})`;
  })();

  const guardedSliderChange = (id: string, value: number) => {
    handleSliderChangeWithValidation(id, value, sliderValues, setSliderValues);
    return true;
  };

  const handleSubmit = async () => {
    if (needsWallet) {
      login();
      return;
    }
    if (!userAddress || !canSubmit) return;
    // the setup is blocking: a first vote opens it, and cancelling it sends nothing (ADRs 0034, 0072)
    if (questId && setup.status.kind === "read" && !setup.status.setup.ready) {
      setShowSetup(true);
      return;
    }
    setTopUp(null);

    // Snapshot the plan: positions refetch while this runs.
    const snapshot = plan;
    const steps: OpStep[] = [];
    if (snapshot.redeems.length > 0) {
      steps.push({
        key: "withdraw",
        title: `Withdraw from ${snapshot.redeems.length} claim${snapshot.redeems.length > 1 ? "s" : ""}`,
        lines: snapshot.redeems.map((r) => ({ label: r.label, ...r.line })),
        status: "queued",
      });
    }
    if (snapshot.deposits.length > 0) {
      steps.push({
        key: "deposit",
        title: `Stake on ${snapshot.deposits.length} claim${snapshot.deposits.length > 1 ? "s" : ""}`,
        lines: snapshot.deposits.map((d) => ({ label: d.label, ...d.line })),
        status: "queued",
      });
    }
    setRun({ steps, status: "running" });
    const patch = (key: OpStep["key"], update: Partial<OpStep>) =>
      setRun(
        (prev) =>
          prev && {
            ...prev,
            steps: prev.steps.map((st) =>
              st.key === key ? { ...st, ...update } : st,
            ),
          },
      );

    // what the vote was planned from
    const before = heldShares(data);
    /** Closes the claims a part of the vote is on until the page shows it. */
    const followOn = (hash: Hex, lines: ReadonlyArray<{ termId: Hex }>) =>
      follow({
        hash,
        before: before.filter((held) =>
          lines.some(({ termId }) => termId === held.termId),
        ),
      });

    const lines = snapshot.deposits.map(({ termId, assets }) => ({
      termId,
      assets,
    }));
    let current: OpStep["key"] = steps[0].key;
    try {
      patch(current, { status: "signing", detail: "Checking what you hold…" });
      await checkHeld(before);
      // the new votes are planned before anything is sent: a stake that cannot go through leaves what is held where it is (ADR 0191)
      let prep: OwnVotePrep | null = null;
      if (snapshot.deposits.length > 0) {
        patch(current, { status: "queued", detail: undefined });
        current = "deposit";
        patch("deposit", { status: "signing", detail: "Planning…" });
        prep = questId
          ? await ownVote.prepare(
              snapshot.deposits.map(({ termId, side, assets }) => ({
                termId,
                side,
                amount: assets,
              })),
              // a side withdrawn whole is not held any more when the stake lands
              snapshot.redeems.flatMap(({ termId, shares }) =>
                shares === "max" ? [termId] : [],
              ),
            )
          : { kind: "wallet", reason: "" };
        if (prep.kind === "top-up") {
          // the key pays the operation's gas: topped up first, then the same vote goes through it (ADR 0072)
          setTopUp({ need: prep.need, have: prep.have });
          throw new Error(
            "Browser key low on gas: close this, top it up, then vote again",
          );
        }
        if (prep.kind === "blocked") {
          const named = prep.blocked.map((b) => {
            const label =
              snapshot.deposits.find(
                (d) => d.termId.toLowerCase() === b.termId.toLowerCase(),
              )?.label ?? b.termId;
            return b.reason === "holds-other-side"
              ? `You hold ${b.stake.holds === "for" ? "FOR" : "AGAINST"} on ${label}: withdraw it first`
              : `${label} is under the ${formatUnits(b.minDeposit, 18)} ${currency} minimum`;
          });
          throw new Error(
            `${named.join(". ")}.${prep.carriedWait ? " The voices you carry wait: cast them alone below." : ""}`,
          );
        }
        patch("deposit", { status: "queued", detail: undefined });
        current = steps[0].key;
      }
      // 1) withdrawals first: frees funds and clears the old side of a flip
      if (snapshot.redeems.length > 0) {
        patch("withdraw", { status: "signing", detail: undefined });
        const { hash } = await redeemBatch(
          snapshot.redeems.map(({ termId, shares }) => ({ termId, shares })),
          undefined,
          {
            onSubmitted: (h) => {
              followOn(h, snapshot.redeems);
              patch("withdraw", { status: "confirming", hash: h });
            },
          },
        );
        patch("withdraw", { status: "done", hash });
      }
      // 2) then the new / increased votes, as planned: through this browser's key when it can (ADR 0070)
      if (prep) {
        current = "deposit";
        const byWallet = async (reason: string) => {
          patch("deposit", { status: "signing", detail: reason || undefined });
          const { hash } = await depositBatch(lines, undefined, {
            onSubmitted: (h) => {
              followOn(h, lines);
              patch("deposit", { status: "confirming", hash: h });
            },
          });
          return hash;
        };
        if (prep.kind === "wallet") {
          patch("deposit", {
            status: "done",
            hash: await byWallet(prep.reason),
          });
        } else {
          patch("deposit", {
            status: "signing",
            detail:
              prep.carried > 0
                ? `Your browser key casts it with ${prep.carried} carried voices · no popup`
                : "Your browser key casts it · no popup",
          });
          let isSent = false;
          const result = await prep
            .cast({
              submitted: (h) => {
                isSent = true;
                // with a reason, none of one's own lines are in it: they come next
                followOn(h, prep.walletReason ? [] : lines);
                patch("deposit", {
                  status: "confirming",
                  detail: undefined,
                  hash: h,
                });
              },
            })
            .catch((cause: unknown) => {
              if (!isSent) throw cause;
              throw prep.walletReason
                ? new Error(
                    "The voices you carry were sent, but the network hasn’t confirmed them yet. Your own stake wasn’t sent. Vote again to send it.",
                    { cause },
                  )
                : unconfirmed(cause);
            });
          const outcome = castOutcome(result);
          if (!outcome.ok) {
            if (result.hash) unfollow(result.hash);
            throw new Error(outcome.message);
          }
          // a carrier's own lines its budget cannot pay go from the wallet (ADR 0061)
          patch("deposit", {
            status: "done",
            hash: prep.walletReason
              ? await byWallet(prep.walletReason)
              : outcome.hash,
          });
        }
      }
      setRun((prev) => prev && { ...prev, status: "done" });
      // it isn't being set any more, and gives way to what is held
      setFilled((prev) => prev && { ...prev, vote: set });
    } catch (error) {
      console.error("Error in handleSubmit:", error);
      const e = error as {
        shortMessage?: string;
        details?: string;
        message?: string;
      };
      const msg = e?.shortMessage ?? e?.message ?? "Vote failed";
      const text =
        e?.details && !msg.includes(e.details) ? `${msg} (${e.details})` : msg;
      setRun(
        (prev) =>
          prev && {
            status: "failed",
            // a step still waiting was not sent, the withdrawal before a stake that could not be planned included
            steps: prev.steps.map((st) =>
              st.key === current
                ? { ...st, status: "failed", error: text }
                : st.status === "queued"
                  ? { ...st, status: "skipped" }
                  : st,
            ),
          },
      );
      // it may be the page that is behind
      await readHeldAgain(queryClient);
    }
  };

  const handleResetSlider = (id: string) => {
    resetSingleSliderWithValidation(id, setSliderValues);
    sliderSubject.current.next({ id, value: 0 });
  };

  // what is left of the vote without its small stakes. One on a claim held
  // stays: out of the vote, it would withdraw what is there
  const small = new Set(plan.tooSmall.map((stake) => stake.id));
  const rest = Object.entries(sliderValues).filter(([id]) => !small.has(id));
  const canLeaveOut =
    plan.tooSmall.every((stake) => !stake.isHeld) &&
    rest.some(([, share]) => share !== 0);
  const leaveOut = () => {
    setSliderValues(Object.fromEntries(rest));
    setDebouncedSliderValues(Object.fromEntries(rest));
  };

  const operationsPanel = (
    <>
      {isTooSmall && !isSingle && !needsWallet && !running && !isBehind && (
        <UnderMinimum
          count={plan.tooSmall.length}
          minimum={minDeposit}
          needed={plan.needed}
          onRaise={() => setEthAmount(formatEther(plan.needed))}
          onLeaveOut={canLeaveOut ? leaveOut : undefined}
        />
      )}
      {isBehind && <StillSyncing isCentered={!isSingle} />}
      {run && <PendingOperationsPanel run={run} onClose={closeRun} />}
      {topUp && (
        <KeyTopUp
          need={topUp.need}
          have={topUp.have}
          topUp={ownVote.topUpKey}
          onDone={() => setTopUp(null)}
        />
      )}
      {showSetup && (
        <SetupDialog hook={setup} onClose={() => setShowSetup(false)} />
      )}
    </>
  );

  const single = isSingle ? data[0] : undefined;
  // the whole amount goes to the side picked, as a slider pushed to its end
  const pick = (id: string, side: ClaimSide | null) =>
    setSliderValues(
      side ? { [id]: side === ClaimPosition.claimFor ? 100 : -100 } : {},
    );

  if (single) {
    const slider = sliderValues[single.id] ?? 0;
    const side: ClaimSide | null =
      slider > 0
        ? ClaimPosition.claimFor
        : slider < 0
          ? ClaimPosition.claimAgainst
          : null;
    const [deposit] = plan.deposits;
    const [redeem] = plan.redeems;
    const isBlocked = !!problem || isTooSmall;
    // what the button does: with one claim there is one change at most
    const label = (() => {
      if (needsWallet) return "Connect wallet to stake";
      if (isBehind) return "Syncing your stake…";
      if (problem) return "Enter an amount";
      if (isTooSmall) return `At least ${fmtTrust(plan.needed)}`;
      if (redeem && !deposit) return `Withdraw ${fmtTrust(redeem.assets)}`;
      if (!deposit) return hasPositions ? "No change to make" : "Pick a side";
      const to = deposit.side.toUpperCase();
      if (redeem) return `Switch to ${to}`;
      return `${hasPositions ? "Add" : "Stake"} ${fmtTrust(deposit.assets)} ${to}`;
    })();
    return (
      <OneClaimForm
        item={single}
        held={triplesData ? heldOn(triplesData.triples[0]) : null}
        side={side}
        onSideChange={(next) => pick(single.id, next)}
        amount={ethAmount}
        problem={problem}
        onAmountChange={(next) => {
          setEthAmount(next);
          pick(single.id, side);
        }}
        submitLabel={label}
        canSubmit={canSubmit && (needsWallet || !isBlocked)}
        isSubmitting={running}
        onSubmit={() => void handleSubmit()}
        // the button says a first stake in full
        note={
          running || isBehind || isBlocked || !hasPositions
            ? undefined
            : plan.notes[single.id]?.text
        }
        operations={operationsPanel}
        userAddress={userAddress || ""}
        onRedeemed={() => setRedeemed(single.id)}
      />
    );
  }

  return (
    <VotingPageView
      selectedTab={selectedTab}
      setSelectedTab={setSelectedTab}
      tabs={tabs}
      ethAmount={ethAmount}
      setEthAmount={setEthAmount}
      isAmountMissing={isAmountMissing}
      totalAbsoluteValue={totalAbsoluteValue}
      resetAllSliders={() => resetAllSlidersWithValidation(setSliderValues)}
      sortedItems={paginatedItems}
      onMoveItem={moveItem}
      claimHint={claimHint}
      sliderValues={sliderValues}
      resetSingleSlider={handleResetSlider}
      handleSliderChange={(id, value) => {
        guardedSliderChange(id, value);
      }}
      handleSliderCommit={(id, value) => {
        if (guardedSliderChange(id, value)) {
          sliderSubject.current.next({ id, value });
        }
      }}
      canSubmit={canSubmit}
      submitLabel={submitLabel}
      // what one's own vote is about to do: nothing for a visitor yet
      pendingNotes={running || isBehind || needsWallet ? {} : plan.notes}
      operationsPanel={operationsPanel}
      isSubmitting={running}
      handleSubmit={handleSubmit}
      currentPage={currentPage}
      totalPages={totalPages}
      rowsPerPage={rowsPerPage.toString()}
      setRowsPerPage={(value: string) => setRowsPerPage(Number(value))}
      setCurrentPage={setCurrentPage}
      data={data}
      currency={currency}
      setDebouncedSliderValues={setDebouncedSliderValues}
      userAddress={userAddress || ""}
      onRedeemed={setRedeemed}
      readOnly={closed}
      renderExtra={renderExtra ? (item) => renderExtra(item.id) : undefined}
      renderBeside={renderBeside ? (item) => renderBeside(item.id) : undefined}
    />
  );
};

/**
 * The key's top-up a vote asks for when its gas runs low (ADR 0072): an
 * editable amount, 1 TRUST to start, sent by the wallet in one popup. The
 * stake then goes through the key with no popup; a withdrawal the vote starts
 * with is the wallet's, as always.
 */
function KeyTopUp({
  need,
  have,
  topUp,
  onDone,
}: {
  need: bigint;
  have: bigint;
  topUp: (amount: bigint) => Promise<Hex>;
  onDone: () => void;
}) {
  return (
    <div className="mx-auto mb-4 max-w-xl rounded-lg border border-warning/30 bg-surface p-4 text-sm text-contrast">
      <p className="text-contrast">
        Browser key low on gas: it holds{" "}
        <span className="font-mono tabular-nums">{fmtTrust(have)}</span>, this
        vote needs{" "}
        <span className="font-mono tabular-nums">{fmtTrust(need)}</span>. Top it
        up from your wallet (one popup), then vote again: the key casts the
        stake with no popup.
      </p>
      <AmountForm
        id="key-topup-vote"
        label={`Key gas (${INTUITION.currencySymbol})`}
        defaultAmount={DEFAULT_FLOAT}
        cta="Top up key"
        action={async (wei) => {
          await topUp(wei);
          onDone();
        }}
      />
    </div>
  );
}

/**
 * The setup, opened by a first vote (ADRs 0034, 0042): closing it sends
 * nothing (ADR 0072). A browser that lost its key recovers here, as in the
 * profile's browser account card (ADR 0080).
 */
function SetupDialog({
  hook,
  onClose,
}: {
  hook: ReturnType<typeof useAccountSetup>;
  onClose: () => void;
}) {
  const security = useManagerSecurity();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Set up your account to vote</DialogTitle>
        </DialogHeader>
        <AccountSetup hook={hook} security={security} />
        {needsRecovery(security) && <BrowserKeys security={security} />}
      </DialogContent>
    </Dialog>
  );
}

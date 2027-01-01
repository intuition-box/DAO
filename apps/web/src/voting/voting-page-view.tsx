import { useState, type ReactNode } from "react";

import { Triple } from "@intuition-box/ui/triple";
import { Button } from "@waveso/ui/button";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
} from "@waveso/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@waveso/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@waveso/ui/tooltip";
import { ArrowUpFromLine, ChevronLeft, ChevronRight, X } from "lucide-react";
import { formatUnits, type Hex } from "viem";

import { cn } from "@/lib/misc";
import { useReorder } from "@/lib/use-reorder";

import { calculateStakeValue } from "./calculate-stake-value";
import { ClaimRow } from "./claim-row";
import { CurrencyToggle } from "./currency-toggle";
import type { VoteNoteKind, VotePlan } from "./plan-vote";
import { RedeemStakeModal } from "./redeem-stake-modal";
import { StakeSlider } from "./stake-slider";
import { SubjectDescription } from "./subject-description";
import {
  type ClaimHint,
  ClaimPosition,
  type SupportedCurrency,
  type VoteItem,
} from "./types";

/** wei string -> display string in TRUST (6 decimals). */
const formatTVL = (value: string | undefined) => {
  if (!value) return "0";
  try {
    return Number(formatUnits(BigInt(value), 18)).toFixed(6);
  } catch (error) {
    console.warn("Error formatting TVL:", error, value);
    return "0";
  }
};

interface VotingPageViewProps {
  selectedTab: string;
  setSelectedTab: (tab: string) => void;
  tabs: { value: string; label: string }[];
  ethAmount: string;
  setEthAmount: (amount: string) => void;
  /** Shares are set, of a total that can't be read. */
  isAmountMissing: boolean;
  totalAbsoluteValue: number;
  resetAllSliders: () => void;
  sortedItems: VoteItem[];
  /** shared-claim line above the list: what a subject is, what FOR / AGAINST mean */
  claimHint?: ClaimHint;
  /** drag and drop: move a claim to another position on the page */
  onMoveItem?: (id: string, toIndex: number) => void;
  sliderValues: { [key: string]: number };
  resetSingleSlider: (id: string) => void;
  handleSliderChange: (id: string, value: number) => void;
  handleSliderCommit: (id: string, value: number) => void;
  canSubmit: boolean;
  /** button text describing the pending changes */
  submitLabel?: string;
  /** live list of the operations being sent (shown above the button) */
  operationsPanel?: ReactNode;
  /** per-claim description of the pending change (withdrawal, flip, stake), or of a stake too small to send */
  pendingNotes?: VotePlan["notes"];
  handleSubmit: () => void;
  currentPage: number;
  totalPages: number;
  rowsPerPage: string;
  setRowsPerPage: (value: string) => void;
  setCurrentPage: (page: number) => void;
  data: VoteItem[];
  currency: SupportedCurrency;
  setDebouncedSliderValues: (values: { [key: string]: number }) => void;
  userAddress: string;
  /** "Redeem now" took out some of a claim's stake, or all of it. */
  onRedeemed: (id: string) => void;
  isSubmitting?: boolean;
  /** The vote has ended: same cards and percentages, nothing to move or submit. */
  readOnly?: boolean;
  /** Extra content at the bottom of each card (e.g. the members' breakdown). */
  renderExtra?: (item: VoteItem) => ReactNode;
  /** Read-only cards: content beside the percentage (e.g. the entry's reward). */
  renderBeside?: (item: VoteItem) => ReactNode;
}

export const VotingPageView = ({
  ethAmount,
  setEthAmount,
  isAmountMissing,
  totalAbsoluteValue,
  resetAllSliders,
  sortedItems,
  onMoveItem,
  claimHint,
  sliderValues,
  resetSingleSlider,
  handleSliderChange,
  handleSliderCommit,
  canSubmit,
  submitLabel,
  operationsPanel,
  pendingNotes = {},
  handleSubmit,
  currentPage,
  totalPages,
  rowsPerPage,
  setRowsPerPage,
  setCurrentPage,
  data,
  currency,
  userAddress,
  onRedeemed,
  isSubmitting = false,
  readOnly = false,
  renderExtra,
  renderBeside,
}: VotingPageViewProps) => {
  // Same "predicate → object" on every claim (e.g. all entries of one quest):
  // say it once above the list instead of on each card.
  const shared =
    data.length > 0 &&
    data.every(
      (d) => d.predicate === data[0].predicate && d.object === data[0].object,
    )
      ? { predicate: data[0].predicate, object: data[0].object }
      : null;
  const reorder = useReorder(sortedItems.length, (from, to) => {
    const item = sortedItems[from];
    if (item) onMoveItem?.(item.id, to);
  });

  const openRedeem = (item: VoteItem) => {
    const isFor = item.positionDirection === ClaimPosition.claimFor;
    const shares = item.userShares ?? "0";
    setRedeemModalState({
      isOpen: true,
      id: item.id,
      termId: isFor ? item.id : item.counterTermId,
      shares,
      maxStakeWei: BigInt(
        calculateStakeValue(
          shares,
          isFor ? item.forSharePrice : item.againstSharePrice,
        ),
      ),
    });
  };

  const closedRedeemState = {
    isOpen: false,
    id: "",
    termId: "0x" as Hex,
    shares: "0",
    maxStakeWei: 0n,
  };
  const [redeemModalState, setRedeemModalState] = useState<{
    isOpen: boolean;
    /** the claim's */
    id: string;
    /** term the user holds shares in (triple or counter-triple) */
    termId: Hex;
    /** user's shares in that term (wei string) */
    shares: string;
    /** value of those shares, in wei */
    maxStakeWei: bigint;
  }>(closedRedeemState);

  // Calculer les pages à afficher
  const getVisiblePages = (current: number, total: number) => {
    if (total <= 3) return Array.from({ length: total }, (_, i) => i + 1);

    if (current === 1) {
      // Première page : afficher 1, 2, 3, ..., total
      return [1, 2, 3, null, total];
    }

    if (current === total) {
      // Dernière page : afficher 1, ..., total-2, total-1, total
      return [1, null, total - 2, total - 1, total];
    }

    if (current === 2) {
      // Deuxième page : afficher 1, 2, 3, ..., total
      return [1, 2, 3, null, total];
    }

    if (current === total - 1) {
      // Avant-dernière page : afficher 1, ..., total-2, total-1, total
      return [1, null, total - 2, total - 1, total];
    }

    // Pages du milieu : afficher 1, ..., current-1, current, current+1, ..., total
    return [1, null, current - 1, current, current + 1, null, total];
  };

  const visiblePages = getVisiblePages(currentPage, totalPages);
  // a page of the smallest size holds them all: nothing to page through
  const hasPages = data.length > Number(ROWS_PER_PAGE[0]);

  return (
    <div className="min-w-0 flex-1">
      {/* as tall as its claims: the submit bar below sticks to the screen's
          bottom while the list runs past it, and sits under the last claim
          when it doesn't */}
      <div className="relative mx-auto max-w-4xl min-w-0">
        {/* Main content */}
        <div className="space-y-6 py-4">
          {/* Currency Toggle et Reset */}
          {!readOnly && (
            <CurrencyToggle
              currency={currency}
              ethAmount={ethAmount}
              setEthAmount={setEthAmount}
              isAmountMissing={isAmountMissing}
              totalAbsoluteValue={totalAbsoluteValue}
              resetAllSliders={resetAllSliders}
            />
          )}

          {shared && (
            <SharedClaim
              predicate={shared.predicate}
              object={shared.object}
              hint={claimHint}
            />
          )}

          {/* Liste des Claims */}
          <div className="space-y-4">
            {sortedItems.map((item, index) => {
              const hasPosition = !!item.userPosition;
              const hasSlider = !readOnly && (sliderValues[item.id] || 0) !== 0;
              const canDrag =
                !readOnly && !!onMoveItem && sortedItems.length > 1;
              return (
                <div
                  key={item.id}
                  ref={(el) => {
                    reorder.rows.current[index] = el;
                  }}
                  style={reorder.style(index)}
                  className={`relative ${canDrag ? "pl-8 @5xl:pl-0" : ""} ${
                    reorder.dragging === index
                      ? "z-20 cursor-grabbing"
                      : reorder.dragging !== null
                        ? "transition-transform duration-(--duration-md) ease-(--ease)"
                        : ""
                  }`}
                >
                  {canDrag && (
                    <button
                      type="button"
                      {...reorder.handleProps(index)}
                      aria-label={`Move “${item.subject}”: drag, or use the arrow keys (position ${index + 1})`}
                      title="Drag to reorder"
                      className="drag-handle absolute top-1/2 left-0 z-10 grid h-10 w-7 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-lg text-subtle motion-color hover:bg-highlighted hover:text-contrast focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden active:cursor-grabbing @5xl:-left-9"
                    >
                      <svg
                        aria-hidden
                        viewBox="0 0 10 16"
                        className="h-4 w-2.5"
                        fill="currentColor"
                      >
                        <circle cx="2" cy="2" r="1.4" />
                        <circle cx="8" cy="2" r="1.4" />
                        <circle cx="2" cy="8" r="1.4" />
                        <circle cx="8" cy="8" r="1.4" />
                        <circle cx="2" cy="14" r="1.4" />
                        <circle cx="8" cy="14" r="1.4" />
                      </svg>
                    </button>
                  )}
                  <ClaimRow
                    lifted={reorder.dragging === index}
                    // Redeem now / clear: top right, above the stake buttons
                    actions={
                      <ClaimActions
                        hasPosition={hasPosition}
                        hasSlider={hasSlider}
                        onRedeem={() => openRedeem(item)}
                        onClear={() => resetSingleSlider(item.id)}
                      />
                    }
                    numPositionsFor={item.numPositionsFor}
                    numPositionsAgainst={item.numPositionsAgainst}
                    totalTVL={formatTVL(item.totalTVL)}
                    tvlFor={formatTVL(item.tvlFor)}
                    tvlAgainst={formatTVL(item.tvlAgainst)}
                    currency={currency}
                    userPosition={
                      item.userPosition
                        ? formatTVL(item.userPosition)
                        : undefined
                    }
                    positionDirection={item.positionDirection}
                  >
                    <div className="flex w-full min-w-0 flex-col gap-4">
                      <EntryHeading item={item} showRelation={!shared} />
                      <div className="flex items-center gap-4">
                        <div className="flex-1">
                          {readOnly ? (
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                              <ShareBar value={sliderValues[item.id] ?? 0} />
                              {renderBeside?.(item)}
                            </div>
                          ) : (
                            <>
                              <StakeSlider
                                value={sliderValues[item.id] ?? 0}
                                onChange={(value) =>
                                  handleSliderChange(item.id, value)
                                }
                                onCommit={(value) =>
                                  handleSliderCommit(item.id, value)
                                }
                                label={item.subject}
                              />
                              {pendingNotes[item.id] && (
                                <div
                                  className={cn(
                                    "mt-1 ml-2 text-sm",
                                    TAKES_OUT.has(pendingNotes[item.id].kind)
                                      ? "text-warning"
                                      : "text-muted",
                                  )}
                                >
                                  {pendingNotes[item.id].text}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                      {renderExtra?.(item)}
                    </div>
                  </ClaimRow>
                </div>
              );
            })}
          </div>
        </div>

        {/* the vote and the pages, at the bottom of the screen while the list runs past it */}
        <div
          className={cn(
            "sticky bottom-0 z-30 space-y-4 bg-foundation p-4",
            // the cards fade out above it, never behind what it says
            "before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-10 before:bg-linear-to-t before:from-foundation before:to-transparent",
            readOnly && !hasPages && "hidden",
          )}
        >
          {!readOnly && operationsPanel}
          {!readOnly && (
            <div className="flex justify-center">
              <Button
                size="lg"
                disabled={!canSubmit || isSubmitting}
                onClick={handleSubmit}
                // all it will do is said in full, on two lines if it takes them
                className="h-auto min-h-11 w-full max-w-sm py-2 text-balance whitespace-normal sm:w-auto sm:max-w-full sm:min-w-64"
              >
                {isSubmitting
                  ? "Updating…"
                  : (submitLabel ??
                    (canSubmit
                      ? "Submit vote"
                      : `${totalAbsoluteValue}% of 100% allocated`))}
              </Button>
            </div>
          )}

          {hasPages && (
            <div className="flex items-center justify-center text-sm text-muted sm:justify-between">
              <div className="hidden sm:block">{data.length} claims found</div>
              <div className="flex items-center">
                <span className="mr-4 hidden sm:inline">Rows per page</span>
                <Select
                  items={ROWS_PER_PAGE.map((n) => ({ value: n, label: n }))}
                  value={rowsPerPage}
                  onValueChange={(next) => next && setRowsPerPage(next)}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label="Rows per page"
                    className="mr-4 hidden sm:flex"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROWS_PER_PAGE.map((n) => (
                      <SelectItem key={n} value={n}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="mr-4">
                  Page {currentPage} of {totalPages}
                </span>
                {/* Wave UI's page links are anchors for URL paging; this list pages in
                    state, so its controls are buttons with the same look */}
                <Pagination className="mx-0 w-auto" aria-label="Claims pages">
                  <PaginationContent>
                    <PaginationItem>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Previous page"
                        disabled={currentPage === 1}
                        onClick={() => setCurrentPage(currentPage - 1)}
                      >
                        <ChevronLeft aria-hidden />
                      </Button>
                    </PaginationItem>
                    {visiblePages.map((pageNum, idx) =>
                      pageNum === null ? (
                        <PaginationItem key={`gap-${idx}`}>
                          <PaginationEllipsis />
                        </PaginationItem>
                      ) : (
                        <PaginationItem key={pageNum}>
                          <Button
                            variant={
                              pageNum === currentPage ? "default" : "ghost"
                            }
                            size="icon"
                            aria-current={
                              pageNum === currentPage ? "page" : undefined
                            }
                            onClick={() => setCurrentPage(pageNum)}
                          >
                            {pageNum}
                          </Button>
                        </PaginationItem>
                      ),
                    )}
                    <PaginationItem>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Next page"
                        disabled={currentPage === totalPages}
                        onClick={() => setCurrentPage(currentPage + 1)}
                      >
                        <ChevronRight aria-hidden />
                      </Button>
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              </div>
            </div>
          )}
        </div>
      </div>

      <RedeemStakeModal
        isOpen={redeemModalState.isOpen}
        onClose={() => setRedeemModalState(closedRedeemState)}
        termId={redeemModalState.termId}
        maxStakeWei={redeemModalState.maxStakeWei}
        userAddress={userAddress}
        totalShares={redeemModalState.shares}
        currency={currency}
        onRedeemed={() => onRedeemed(redeemModalState.id)}
      />
    </div>
  );
};

/** The pending changes that take a stake out, which stand out from the rest. */
const TAKES_OUT: ReadonlySet<VoteNoteKind> = new Set(["withdraw", "flip"]);

/** The page sizes the list offers. */
const ROWS_PER_PAGE = ["10", "20", "50"];

/** The percentage as the slider shows it, with nothing to move: the vote has ended. */
function ShareBar({ value }: { value: number }) {
  const shown = Math.round(value * 100) / 100;
  return (
    <div
      className={cn(
        "inline-flex min-w-21 items-center justify-center rounded px-2 py-1 text-sm font-semibold tabular-nums",
        shown === 0
          ? "bg-secondary text-contrast"
          : shown > 0
            ? "bg-primary text-white"
            : "bg-warning text-white",
      )}
    >
      {shown}
      <span className="ml-0.5 font-medium">%</span>
    </div>
  );
}

/**
 * Per-claim actions, grouped on the right of the claim header:
 *  - "Redeem now": withdraws immediately (opens the redeem dialog, own tx)
 *  - ✕: sets this claim to 0, a pending withdrawal (or clears a new vote)
 *       applied with the next vote update
 */
function ClaimActions({
  hasPosition,
  hasSlider,
  onRedeem,
  onClear,
}: {
  hasPosition: boolean;
  hasSlider: boolean;
  onRedeem: () => void;
  onClear: () => void;
}) {
  if (!hasPosition && !hasSlider) return null;
  return (
    <TooltipProvider delay={200}>
      <div className="flex shrink-0 items-center gap-1.5">
        {hasPosition && (
          <Tooltip>
            <TooltipTrigger>
              <Button variant="outline" size="xs" onClick={onRedeem}>
                <ArrowUpFromLine aria-hidden />
                Redeem now
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="px-2 py-1 text-xs">
              Withdraw this position right away (separate transaction)
            </TooltipContent>
          </Tooltip>
        )}
        {hasSlider && (
          <Tooltip>
            {/* the button inside it, whole: Wave UI's trigger becomes its one
                child, and an icon beside a render prop would be dropped */}
            <TooltipTrigger>
              <Button
                variant="outline"
                size="icon-xs"
                onClick={onClear}
                aria-label={
                  hasPosition
                    ? "Add withdrawal to pending changes"
                    : "Clear this vote"
                }
              >
                <X aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="px-2 py-1 text-xs">
              {hasPosition
                ? "Set to 0: withdrawn with your next vote update"
                : "Clear this vote"}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </TooltipProvider>
  );
}

/** "github.com/org/repo/issues/12" from a URL: host + path, no protocol. */
const prettyUrl = (url: string) => {
  try {
    const u = new URL(url);
    return (u.host.replace(/^www\./, "") + u.pathname + u.search).replace(
      /\/$/,
      "",
    );
  } catch {
    return url;
  }
};

/** Card heading: the subject in full, its description and link. */
function EntryHeading({
  item,
  showRelation,
}: {
  item: VoteItem;
  showRelation: boolean;
}) {
  return (
    <div className="min-w-0">
      <h3 className="text-lg leading-snug font-semibold text-contrast">
        {item.subject}
      </h3>
      {item.subjectDescription && (
        <SubjectDescription
          subject={item.subject}
          description={item.subjectDescription}
        />
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {item.subjectUrl && (
          <a
            href={item.subjectUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex max-w-full min-w-0 items-center gap-1 text-primary/90 hover:text-primary hover:underline"
          >
            <span className="truncate">{prettyUrl(item.subjectUrl)}</span>
            <span aria-hidden>↗</span>
          </a>
        )}
        {showRelation && (
          <span className="text-subtle">
            {item.predicate} <span aria-hidden>→</span>{" "}
            <span className="text-muted">{item.object}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/** The part of the claim every card shares, said once above the list. */
function SharedClaim({
  predicate,
  object,
  hint = {
    noun: "entry",
    stakes:
      "Staking FOR says the entry belongs there, AGAINST says it doesn’t.",
  },
}: {
  predicate: string;
  object: string;
  hint?: ClaimHint;
}) {
  return (
    <div className="rounded-lg border border-edge bg-surface px-4 py-3 text-sm text-muted">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span>Each card is a claim:</span>
        <Triple
          subject={hint.noun}
          predicate={predicate}
          object={object}
          subjectIsKind
        />
      </p>
      <p className="mt-1.5 text-sm text-subtle">{hint.stakes}</p>
    </div>
  );
}

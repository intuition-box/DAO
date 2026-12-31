import { useEffect, useId, useRef, type ReactNode } from "react";

import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { DANGER_ZONE_SLOT } from "@intuition-box/ui/modal-layout";
import { Badge } from "@waveso/ui/badge";
import { Button } from "@waveso/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@waveso/ui/dialog";
import { Skeleton } from "@waveso/ui/skeleton";
import type { Address } from "viem";

import { shortAddress } from "@/components/account";

import { usePoint } from "./use-point";

/** How a card reads: live, not created yet (dashed), needing the user (amber) or not built (greyed). */
export type CardState = "live" | "not-set-up" | "attention" | "coming-soon";

const FRAME: Record<CardState, string> = {
  live: "border-edge bg-surface",
  "not-set-up": "border-dashed border-line bg-transparent",
  attention: "border-warning/40 bg-surface",
  "coming-soon": "border-dashed border-edge bg-transparent",
};

/** The controls the Tab key reaches, in the page's order. */
const TABBABLE =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Where a card's modal puts the focus as it opens (ADR 0209): on its first
 * control outside the danger zone, its close button when the danger zone is
 * all it holds, so a key pressed on opening never lands on what cannot be
 * undone. On a touchscreen Base UI decides: it focuses the popup, and the
 * keyboard waits for a tap.
 */
function firstFocus(popup: HTMLElement | null, openType: string) {
  if (openType === "touch" || !popup) return true;
  return (
    Array.from(popup.querySelectorAll<HTMLElement>(TABBABLE)).find(
      (control) => !control.closest(`[data-slot="${DANGER_ZONE_SLOT}"]`),
    ) ?? true
  );
}

export interface FigureProps {
  value: ReactNode;
  /** What an amount is in, small beside it. */
  unit?: string;
  label: string;
  tone?: "warn";
}

/** One figure of a card closed: the value in mono, never cut, its label under it. */
export function Figure({ value, unit, label, tone }: FigureProps) {
  return (
    <div className="min-w-0 rounded-lg border border-edge bg-foundation px-3 py-2">
      <dt className="sr-only">{label}</dt>
      <dd
        className={`font-mono text-lg leading-none wrap-anywhere tabular-nums ${tone === "warn" ? "text-warning" : "text-contrast"}`}
      >
        {value}
        {/* no line height of its own, or the label under it would sit lower */}
        {unit && <span className="text-xs leading-0"> {unit}</span>}
      </dd>
      <dd aria-hidden className="mt-1 truncate text-xs text-muted">
        {label}
      </dd>
    </div>
  );
}

/** How a card stands while one account is pointed at: itself, one that controls it, or neither. */
export type CardEmphasis = "focus" | "related" | "dim";

const EMPHASIS: Record<CardEmphasis, string> = {
  focus: "ring-1 ring-contour",
  related: "shadow-md ring-2 shadow-primary/30 ring-primary/70",
  dim: "opacity-45",
};

export interface AccountCardProps {
  id?: string;
  title: string;
  account?: Address;
  /** The line under the title when it is not the account's address. */
  subtitle?: ReactNode;
  /** The subtitle's element id, for a control it describes. */
  subtitleId?: string;
  state: CardState;
  /** One line under the title: what the account is, or what it needs. */
  note: ReactNode;
  /** False when the settings already say what the note says, as the recovery does. */
  noteInModal?: boolean;
  figures?: ReactNode;
  /** A line under the figures. */
  summary?: ReactNode;
  /** Whether its settings' modal is open. */
  open?: boolean;
  /** Opens or closes the settings' modal; a card without settings needs none. */
  onToggle?: () => void;
  /** The settings, shown in the modal. */
  children?: ReactNode;
  /** A control in the footer instead of "Manage" (the agent's "Add"). */
  action?: ReactNode;
  /**
   * Its state is still being read: the title and the note stay, and grey
   * shapes hold the place of the address, the figures and "Manage", at the
   * size they take once read, so the card does not change height.
   */
  loading?: boolean;
  /** Its place in what the control band shows; none when no account is pointed at. */
  emphasis?: CardEmphasis;
  /** The pointer or the focus entered (true) or left (false) the card. */
  onPoint?: (on: boolean) => void;
  /** A short tag after the title: the delegation account's signing policy. */
  badge?: ReactNode;
}

/**
 * One account of the profile's dashboard (ADRs 0080, 0082), in the
 * onboarding's card style: its name and address and its figures; "Manage"
 * opens its settings in a modal. A card without settings has no "Manage".
 */
export function AccountCard({
  id,
  title,
  account,
  subtitle,
  subtitleId,
  state,
  note,
  noteInModal = true,
  figures,
  summary,
  open,
  onToggle,
  children,
  action,
  loading = false,
  emphasis,
  onPoint,
  badge,
}: AccountCardProps) {
  const titleId = useId();
  const frame = usePoint<HTMLElement>(onPoint);
  const popup = useRef<HTMLDivElement>(null);
  // the modal closed and the button that opened it went with what it managed: focus goes to the card
  const hasButton = !loading && !!(action ?? children);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open && !hasButton) frame.current?.focus();
    wasOpen.current = !!open;
  }, [open, hasButton, frame]);
  return (
    <section
      id={id}
      tabIndex={id || !hasButton ? -1 : undefined}
      aria-labelledby={titleId}
      aria-busy={loading || undefined}
      data-emphasis={emphasis}
      ref={frame}
      className={`flex min-w-0 scroll-mt-6 flex-col rounded-lg border motion-color focus-visible:outline-hidden ${FRAME[loading ? "live" : state]} ${emphasis ? EMPHASIS[emphasis] : ""}`}
    >
      <div className="flex items-center gap-3 px-4 pt-4">
        {loading ? (
          <Skeleton aria-hidden className="size-10 shrink-0 rounded-full" />
        ) : account ? (
          <AccountAvatar address={account} size="lg" />
        ) : (
          <span
            aria-hidden
            className="h-10 w-10 shrink-0 rounded-full border border-dashed border-line"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 id={titleId} className="truncate font-medium text-contrast">
              {title}
            </h3>
            {badge && !loading && <Badge variant="outline">{badge}</Badge>}
          </div>
          {loading ? (
            <div id={subtitleId} className="py-0.5">
              <span className="sr-only">Loading…</span>
              <Skeleton aria-hidden className="h-3 w-24" />
            </div>
          ) : (
            <p
              id={subtitleId}
              className={`truncate text-xs text-muted ${!subtitle && account ? "font-mono" : ""}`}
              title={account}
            >
              {subtitle ?? (account ? shortAddress(account) : "Not set up")}
            </p>
          )}
        </div>
      </div>
      <div className="space-y-3 px-4 pt-3 pb-3">
        <p
          className={`text-xs leading-relaxed ${state === "attention" && !loading ? "text-warning" : "text-muted"}`}
        >
          {note}
        </p>
        {loading ? (
          <div aria-hidden className="grid grid-cols-2 gap-2">
            <Skeleton className="h-13.5 rounded-lg" />
            <Skeleton className="h-13.5 rounded-lg" />
          </div>
        ) : (
          <>
            {figures && <dl className="grid grid-cols-2 gap-2">{figures}</dl>}
            {summary && <p className="text-xs text-muted">{summary}</p>}
          </>
        )}
      </div>
      <div className="mt-auto flex h-11 items-center justify-end gap-3 px-4 text-xs text-subtle">
        {loading ? (
          <Skeleton aria-hidden className="h-6 w-16 rounded-full" />
        ) : (
          (action ??
          (children && (
            <Button
              aria-haspopup="dialog"
              aria-label={`Manage ${title}`}
              onClick={onToggle}
              variant="outline"
              size="xs"
              className="shrink-0"
            >
              Manage
            </Button>
          )))
        )}
      </div>
      {children && !loading && (
        <Dialog open={!!open} onOpenChange={(next) => !next && onToggle?.()}>
          {/* the title, then the note right under it (ADR 0087); without the note, the settings' own alert describes the dialog */}
          <DialogContent
            ref={popup}
            initialFocus={(openType) => firstFocus(popup.current, openType)}
            className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              {noteInModal && (
                <DialogDescription
                  className={`text-sm leading-relaxed ${state === "attention" ? "text-warning" : "text-muted"}`}
                >
                  {note}
                </DialogDescription>
              )}
            </DialogHeader>
            <div className="mt-2 space-y-6">{children}</div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

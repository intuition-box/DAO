import type { ReactNode } from "react";
import { Link } from "react-router";

import type { ItemKind } from "@intuition-box/core/dao/activity";
import { DAO_CLAIMS } from "@intuition-box/core/dao/claims";
import type {
  HistoryCast,
  HistoryItem,
} from "@intuition-box/core/delegation/history-casts";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { winnersOf } from "@intuition-box/core/quests/score-standings";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@waveso/ui/collapsible";
import { Skeleton } from "@waveso/ui/skeleton";
import { ChevronDown } from "lucide-react";

import { accountName, shortAddress } from "@/components/account";
import { fmtTrust } from "@/components/amount";
import { PersonLink } from "@/components/person-link";
import { StageIcon } from "@/components/stage-icon";
import { claimHref } from "@/dao/claim-words";
import { LOCALE } from "@/lib/locale";
import { timeAgo } from "@/lib/relative-time";
import { isAdmin } from "@/quests/admins";
import { daysInWords } from "@/quests/quest-dates";
import { useQuestAtClose } from "@/quests/use-quest-outcome";
import type { EndedQuest } from "@/quests/use-quests";

import { SideWord } from "./side-word";
import {
  isStake,
  type ActivityEvent,
  type ActivityItem,
  type DatesEvent,
  type StakeEvent,
} from "./use-activity-feed";

/** Where a line is read, which decides how it says things. */
export interface ActivityPlace {
  /** The quest whose page it is on: its lines leave it out. */
  questId?: string;
  /** The claim whose page it is on, a value's or a membership's: its lines say "this value", "them". */
  claimId?: string;
  /** The visitor, in their own History: its lines say "You". */
  you?: string;
  isMember: (address: string) => boolean;
  /** The name of a delegate, which a cast knows by address only. */
  nameOf: (address: string) => string;
  /** The time, for how long ago a line was. Without it, under its day, a line says the hour. */
  now?: number;
}

/** What a line tells: what someone did, in one transaction, or that a quest ended. */
export type ActivityLine =
  | HistoryItem<ActivityEvent>
  | { kind: "end"; quest: EndedQuest };

export interface ActivityRowProps {
  item: ActivityLine;
  place: ActivityPlace;
  /** It just came in. */
  isFresh: boolean;
}

/**
 * One line of the activity, as in Linear: who, what they did and when. What
 * someone did to several items at once is one line, and so is what a delegate
 * cast for others; both open onto the detail. The end of a quest is the one
 * line that is nobody's action.
 */
export function ActivityRow({ item, place, isFresh }: ActivityRowProps) {
  if (item.kind === "end") return <EndRow quest={item.quest} place={place} />;
  if (item.kind === "cast")
    return <CastRow cast={item} place={place} isFresh={isFresh} />;
  const acts = item.kind === "batch" ? item.events : [item.event];
  // what one line tells is of one kind throughout
  const events = acts.filter(isStake);
  if (events.length === 0)
    return (
      <DatesRow
        events={acts.filter((act) => !isStake(act))}
        place={place}
        isFresh={isFresh}
      />
    );
  const [first] = events;
  const isMade = first.kind === "submitted";
  return (
    <Line
      mark={<Face address={first.account.id} place={place} />}
      isFresh={isFresh}
      amount={item.kind === "batch" ? item.total : first.amount}
      when={<When event={first} now={place.now} />}
      detail={
        item.kind === "batch" &&
        events.map((event) => (
          <DetailLine key={event.id} amount={event.amount}>
            {!isMade && (
              <>
                <Sides event={event} />{" "}
              </>
            )}
            <ItemName item={event.item} />
          </DetailLine>
        ))
      }
    >
      <Who
        address={first.account.id}
        name={nameOf(first.account)}
        place={place}
      />{" "}
      <Verb events={events} />{" "}
      {item.kind === "batch" ? (
        <>
          <More>
            {events.length} {PLURAL[first.item.kind]}
          </More>
          {first.item.kind === "member" && " as members"}
        </>
      ) : (
        <About event={first} place={place} />
      )}
      <OfQuest event={first} place={place} isMade={isMade} />
    </Line>
  );
}

/** How the days of a quest are said, by which of them are known. */
const DAYS = {
  both: { given: "for", taken: "the dates" },
  start: { given: "from", taken: "the start" },
  end: { given: "until", taken: "the end" },
};

/** The dates an admin gave a quest, or several, which schedules them, or took back. */
function DatesRow({
  events,
  place,
  isFresh,
}: Omit<ActivityRowProps, "item"> & { events: readonly DatesEvent[] }) {
  const [first] = events;
  const { start, end } = first.dates;
  const words = DAYS[start && end ? "both" : start ? "start" : "end"];
  // timestamps, read as UTC's days (ADR 0010)
  const daysOf = (event: DatesEvent) =>
    daysInWords(event.dates, { timeZone: "UTC" });
  const several = events.length > 1 && <More>{events.length} quests</More>;
  return (
    <Line
      mark={<Face address={first.account.id} place={place} />}
      isFresh={isFresh}
      when={<When event={first} now={place.now} />}
      detail={
        several &&
        events.map((event) => (
          <DetailLine key={event.id}>
            <ItemName item={event.item} />, {daysOf(event)}
          </DetailLine>
        ))
      }
    >
      <Who
        address={first.account.id}
        name={nameOf(first.account)}
        place={place}
      />{" "}
      {first.kind === "scheduled" ? (
        <>
          scheduled{" "}
          {several || (
            <>
              <About event={first} place={place} /> {words.given}{" "}
              {daysOf(first)}
            </>
          )}
        </>
      ) : several ? (
        <>withdrew the dates of {several}</>
      ) : (
        <>
          withdrew {words.taken} {daysOf(first)} from{" "}
          <About event={first} place={place} />
        </>
      )}
    </Line>
  );
}

/**
 * A quest that ended, and who won it: the members' vote as it stood at the
 * close (glossary, Members' vote). Where that can't be read, it says no more
 * than that it ended.
 */
function EndRow({
  quest: { id, title, end },
  place,
}: {
  quest: EndedQuest;
  place: ActivityPlace;
}) {
  const { closed, isLoading } = useQuestAtClose({ questId: id, end });
  const [first, ...others] = winnersOf(closed?.standings ?? []).map(
    ({ tripleId, label }) => (
      <span key={tripleId} className="font-medium text-contrast">
        {label}
      </span>
    ),
  );
  return (
    <Line
      mark={
        <span className="grid size-5 place-items-center">
          <StageIcon stage="ended" />
        </span>
      }
      when={
        <Link
          to={`/quests/${id}#results`}
          title={`${end.toLocaleString(LOCALE)}. See the results`}
          className={WHEN}
        >
          <Moment at={end} now={place.now} />
          <span className="sr-only">, see the results</span>
        </Link>
      }
    >
      {id === place.questId ? (
        "This quest"
      ) : (
        <>
          The quest <QuestName quest={{ id, label: title }} />
        </>
      )}{" "}
      ended
      {isLoading && (
        <Skeleton className="ml-1.5 inline-block h-3.5 w-40 rounded-sm align-middle" />
      )}
      {closed &&
        (first ? (
          <>
            , won by {first}
            {others.length > 0 && ", then "}
            {others[0]}
            {others[1] && <> and {others[1]}</>}
          </>
        ) : (
          " with no winner"
        ))}
    </Line>
  );
}

/** Owners a cast names before it says how many more. */
const OWNERS_SHOWN = 3;

/** One delegated cast (ADRs 0024, 0025): every vote of one transaction, with the detail per owner and entry. */
function CastRow({
  cast,
  place,
  isFresh,
}: Omit<ActivityRowProps, "item"> & { cast: HistoryCast<ActivityEvent> }) {
  // a delegate votes, and does nothing else for others
  const votes = cast.votes.filter(isStake);
  const [first] = votes;
  const quests = cast.quests.filter((quest) => quest.id !== place.questId);
  const named = cast.owners.slice(0, OWNERS_SHOWN);
  const others = cast.owners.length - named.length;
  return (
    <Line
      mark={<Face address={cast.delegate} place={place} />}
      isFresh={isFresh}
      amount={cast.total}
      when={<When event={first} now={place.now} />}
      detail={votes.map((vote) => (
        <DetailLine key={vote.id} amount={vote.amount}>
          <Name account={vote.account} /> <Sides event={vote} />{" "}
          <ItemName item={vote.item} />
          {quests.length > 1 && vote.quest && ` in ${vote.quest.label}`}
        </DetailLine>
      ))}
    >
      {cast.delegate ? (
        <Who
          address={cast.delegate}
          name={place.nameOf(cast.delegate)}
          place={place}
        />
      ) : (
        "A delegate"
      )}{" "}
      cast{" "}
      <More>
        {cast.owners.length} {cast.owners.length === 1 ? "voice" : "voices"}
      </More>
      {quests.length > 1
        ? ` in ${quests.length} quests`
        : quests.map((quest) => (
            <span key={quest.id}>
              {" in "}
              <QuestName quest={quest} />
            </span>
          ))}
      {" for "}
      {named.map((owner, i) => (
        <span key={owner.id}>
          {i > 0 && (others === 0 && i === named.length - 1 ? " and " : ", ")}
          {isYou(owner.id, place) ? "you" : <Name account={owner} />}
        </span>
      ))}
      {others > 0 && ` and ${others} more`}
    </Line>
  );
}

/** The face of whoever did it, none when nobody could tell. */
function Face({
  address,
  place,
}: {
  address: string | null;
  place: ActivityPlace;
}) {
  return address ? (
    <AccountAvatar
      address={address}
      size="xs"
      member={place.isMember(address)}
    />
  ) : (
    <span aria-hidden className="size-5 rounded-full bg-secondary" />
  );
}

/**
 * A face or an icon, the sentence, then how much and when, in columns of
 * their own on a wide page and under the sentence on a narrow one.
 */
function Line({
  mark,
  isFresh = false,
  amount = 0n,
  when,
  detail,
  children,
}: {
  mark: ReactNode;
  isFresh?: boolean;
  amount?: bigint;
  when: ReactNode;
  /** What its count opens onto, as `DetailLine`s. */
  detail?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible
      render={<li />}
      className={`-mx-2 grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 rounded-md px-2 py-2 text-sm leading-5 text-muted duration-(--duration-lg) motion-color @xl:grid-cols-[1.25rem_minmax(0,1fr)_auto] ${
        isFresh ? "bg-primary/10" : ""
      }`}
    >
      {mark}
      <p className="wrap-break-word">{children}</p>
      <div className="col-start-2 flex items-start whitespace-nowrap @xl:col-start-3 @xl:pl-3">
        <Amount of={amount} />
        {amount > 0n && (
          <span aria-hidden className="px-1.5 @xl:hidden">
            ·
          </span>
        )}
        {when}
      </div>
      {detail && (
        <CollapsibleContent className="col-start-2 @xl:col-end-4">
          <ul className="mt-2 mb-1 space-y-1 border-l border-edge pl-3">
            {detail}
          </ul>
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

function DetailLine({
  amount = 0n,
  children,
}: {
  amount?: bigint;
  children: ReactNode;
}) {
  return (
    <li className="flex justify-between gap-x-3">
      <span className="min-w-0 wrap-break-word">{children}</span>
      <Amount of={amount} />
    </li>
  );
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const isYou = (address: string, { you }: ActivityPlace) =>
  !!you && same(address, you);

const nameOf = ({ label, id }: ActivityEvent["account"]) =>
  accountName(label) ?? shortAddress(id);

function Name({ account }: { account: ActivityEvent["account"] }) {
  return (
    <PersonLink address={account.id} name={nameOf(account)} hasFace={false} />
  );
}

/** Whoever did it, first in the sentence. The visitor needs no name in their own History. */
function Who({
  address,
  name,
  place,
}: {
  address: string;
  name: string;
  place: ActivityPlace;
}) {
  return isYou(address, place) ? (
    <span className="font-medium text-contrast">You</span>
  ) : (
    <PersonLink address={address} name={name} hasFace={false} />
  );
}

/** The count a sentence opens on: pressing it shows the detail. Its height is a finger's, the line's stays the text's. */
function More({ children }: { children: ReactNode }) {
  return (
    <CollapsibleTrigger className="group/more -my-1 inline-flex items-center gap-0.5 rounded-sm py-1 font-medium text-contrast underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden">
      {children}
      <ChevronDown
        aria-hidden
        className="size-3.5 text-muted transition-transform duration-(--duration-sm) group-data-panel-open/more:rotate-180"
      />
    </CollapsibleTrigger>
  );
}

/** What several items of a kind are called. */
const PLURAL: Record<ItemKind, string> = {
  quest: "quests",
  entry: "entries",
  value: DAO_CLAIMS.value.plural,
  budgetLine: DAO_CLAIMS.budgetLine.plural,
  member: "people",
};

/** An admin's stake FOR a membership is what makes someone a member (glossary, Member). */
const isApproval = ({ kind, item, side, account, amount }: StakeEvent) =>
  item.kind === "member" &&
  ((kind === "voted" && side === "for") ||
    (kind === "submitted" && amount > 0n)) &&
  isAdmin(account.id);

/** What was done, up to what it was done to: "proposed", "voted FOR", "withdrew stakes on". */
function Verb({ events }: { events: readonly StakeEvent[] }): ReactNode {
  const [first] = events;
  const { kind, item } = first;
  const isVote = item.kind === "entry";
  const isApproved = events.every(isApproval);
  if (kind === "submitted") {
    if (isVote) return "submitted";
    if (item.kind !== "member") return "proposed";
    return isApproved ? "nominated and approved" : "nominated";
  }
  if (isApproved) return "approved";
  if (kind === "flipped" && events.length === 1)
    return (
      <>
        switched <Sides event={first} />
      </>
    );
  const on = events.every((e) => e.side === first.side) ? (
    <SideWord side={first.side} />
  ) : (
    "on"
  );
  if (kind !== "withdrew")
    return (
      <>
        {isVote ? "voted" : "staked"} {on}
      </>
    );
  const what = isVote ? "vote" : "stake";
  return (
    <>
      withdrew {events.length === 1 ? `a ${what}` : `${what}s`} {on}
    </>
  );
}

/** The side of a stake, or the two of one that moved. */
function Sides({ event }: { event: StakeEvent }) {
  return event.kind === "flipped" ? (
    <>
      from <SideWord side={event.fromSide} /> to <SideWord side={event.side} />
    </>
  ) : (
    <SideWord side={event.side} />
  );
}

/** What an event is about: "the value Open books" anywhere, "this value" on its own page. */
function About({
  event,
  place,
}: {
  event: ActivityEvent;
  place: ActivityPlace;
}) {
  const { item, claimId } = event;
  const isHere =
    claimId === place.claimId ||
    (item.kind === "quest" && item.id === place.questId);
  switch (item.kind) {
    case "entry":
      return <ItemName item={item} />;
    case "member":
      return (
        <>
          <Nominee event={event} place={place} isHere={isHere} /> as a member
        </>
      );
    default: {
      const noun = item.kind === "quest" ? "quest" : DAO_CLAIMS[item.kind].noun;
      return isHere ? (
        `this ${noun}`
      ) : (
        <>
          the {noun} <ItemName item={item} />
        </>
      );
    }
  }
}

/** Who a membership is about: someone by their name, "them" on their page, or whoever the line starts with. */
function Nominee({
  event: { item, account },
  place,
  isHere,
}: {
  event: ActivityEvent;
  place: ActivityPlace;
  isHere: boolean;
}): ReactNode {
  const { address } = item;
  const isYours = !!address && isYou(address, place);
  if (address && same(address, account.id))
    return isYours ? "yourself" : "themselves";
  if (isYours) return "you";
  return isHere ? "them" : <ItemName item={item} />;
}

/** The quest of an entry, unless the line is on its page. */
function OfQuest({
  event: { quest },
  place,
  isMade,
}: {
  event: ActivityEvent;
  place: ActivityPlace;
  isMade: boolean;
}) {
  if (!quest || quest.id === place.questId) return null;
  return (
    <>
      {isMade ? " to " : " in "}
      <QuestName quest={quest} />
    </>
  );
}

const ITEM_LINK =
  "rounded-sm font-medium text-contrast underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden";

function QuestName({ quest }: { quest: { id: string; label: string } }) {
  return (
    <Link to={`/quests/${quest.id}`} className={ITEM_LINK}>
      {quest.label}
    </Link>
  );
}

/** An item by its name, which leads to its page; an entry has none, it is on its quest's. */
function ItemName({ item }: { item: ActivityItem }) {
  if (item.kind === "quest") return <QuestName quest={item} />;
  if (item.kind === "member" && item.address)
    return (
      <PersonLink
        address={item.address}
        name={accountName(item.label) ?? shortAddress(item.address)}
        hasFace={false}
      />
    );
  if (item.kind === "value" || item.kind === "budgetLine")
    return (
      <Link to={claimHref(item.kind, item.id)} className={ITEM_LINK}>
        {item.label}
      </Link>
    );
  return <span className="font-medium text-contrast">{item.label}</span>;
}

/** What four decimals can still say. */
const LEAST_SHOWN = 10n ** 14n;

function Amount({ of }: { of: bigint }) {
  if (of === 0n) return null;
  return (
    <span className="whitespace-nowrap @xl:tabular-nums">
      {of < LEAST_SHOWN ? `under ${fmtTrust(LEAST_SHOWN)}` : fmtTrust(of)}
    </span>
  );
}

const CLOCK = new Intl.DateTimeFormat(LOCALE, {
  hour: "numeric",
  minute: "2-digit",
});

/** When a line was, in its own column on a wide page. It leads somewhere, so its height is a finger's. */
const WHEN =
  "-my-1 rounded-sm py-1 underline-offset-4 hover:text-contrast hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden @xl:w-24 @xl:text-right";

function Moment({ at, now }: { at: Date; now?: number }) {
  return (
    <time dateTime={at.toISOString()}>
      {now === undefined ? CLOCK.format(at) : timeAgo(at, now)}
    </time>
  );
}

/** When it was, which leads to the transaction. */
function When({
  event: { at, txHash },
  now,
}: {
  event: ActivityEvent;
  now?: number;
}) {
  return (
    <a
      href={`${INTUITION.explorerUrl}/tx/${txHash}`}
      target="_blank"
      rel="noreferrer"
      title={`${at.toLocaleString(LOCALE)}. See the transaction`}
      className={WHEN}
    >
      <Moment at={at} now={now} />
      <span className="sr-only">, see the transaction</span>
    </a>
  );
}

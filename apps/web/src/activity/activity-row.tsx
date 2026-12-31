import type { ReactNode } from "react";
import { Link } from "react-router";

import type { ItemKind } from "@intuition-box/core/dao/activity";
import { DAO_CLAIMS } from "@intuition-box/core/dao/claims";
import type { HistoryCast } from "@intuition-box/core/delegation/history-casts";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { winnersOf } from "@intuition-box/core/quests/score-standings";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { ArrowRight, ArrowUpRight } from "lucide-react";

import { accountName, shortAddress } from "@/components/account";
import { fmtTrust } from "@/components/amount";
import { PersonLink } from "@/components/person-link";
import { StageIcon } from "@/components/stage-icon";
import {
  LineDetail,
  LineLink,
  LineName,
  LineTime,
  LineToggle,
  ViewLine,
  type ViewLineProps,
} from "@/components/view-line";
import { pageHref } from "@/dao/page-ref";
import { LOCALE } from "@/lib/locale";
import { timeAgo } from "@/lib/relative-time";
import { isAdmin } from "@/quests/admins";
import { daysInWords } from "@/quests/quest-dates";
import { useQuestAtClose } from "@/quests/use-quest-outcome";
import type { EndedQuest } from "@/quests/use-quests";

import { openedBy, type ActivityLine, type Here } from "./activity-line";
import { SideWord } from "./side-word";
import {
  isStake,
  type ActivityEvent,
  type ActivityItem,
  type DatesEvent,
  type StakeEvent,
} from "./use-activity-feed";

/**
 * Where a line is read, which decides how it says things. On a quest's page
 * its lines leave it out, and on a claim's, a value's or a membership's, they
 * say "this value", "them".
 */
export interface ActivityPlace extends Here {
  /** The visitor, in their own History: its lines say "You". */
  you?: string;
  isMember: (address: string) => boolean;
  /** The name of a delegate, which a cast knows by address only. */
  nameOf: (address: string) => string;
  /** The profile image configured for an account's name, when it has one. */
  imageOf?: (address: string) => string | null;
  /** The time, for how long ago a line was. Without it, under its day, a line says the hour. */
  now?: number;
}

export interface ActivityRowProps {
  line: ActivityLine;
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
export function ActivityRow({ line, place, isFresh }: ActivityRowProps) {
  const opened = openedBy(line, place);
  const frame = {
    id: line.id,
    opens: opened ? { href: pageHref(opened), title: opened.title } : undefined,
    isNew: isFresh,
  };
  if (line.kind === "end")
    return <EndRow quest={line.quest} place={place} frame={frame} />;
  if (line.kind === "cast")
    return <CastRow cast={line} place={place} frame={frame} />;
  const acts = line.kind === "batch" ? line.events : [line.event];
  // what one line tells is of one kind throughout
  const events = acts.filter(isStake);
  if (events.length === 0)
    return (
      <DatesRow
        events={acts.filter((act) => !isStake(act))}
        place={place}
        frame={frame}
      />
    );
  const [first] = events;
  const isMade = first.kind === "submitted";
  return (
    <ViewLine
      {...frame}
      media={<Face address={first.account.id} place={place} />}
      end={
        <>
          <Amount of={line.kind === "batch" ? line.total : first.amount} />
          <When event={first} now={place.now} />
        </>
      }
      detail={
        line.kind === "batch" &&
        events.map((event) => (
          <LineDetail key={event.id} end={<Amount of={event.amount} />}>
            {!isMade && (
              <>
                <Sides event={event} />{" "}
              </>
            )}
            <ItemName item={event.item} />
          </LineDetail>
        ))
      }
    >
      <Who
        address={first.account.id}
        name={nameOf(first.account)}
        place={place}
      />{" "}
      <Verb events={events} />{" "}
      {line.kind === "batch" ? (
        <>
          <LineToggle>
            {events.length} {PLURAL[first.item.kind]}
          </LineToggle>
          {first.item.kind === "member" && " as members"}
        </>
      ) : (
        <About event={first} place={place} />
      )}
      <OfQuest event={first} place={place} isMade={isMade} />
    </ViewLine>
  );
}

/** What a line has whatever it says: its place, what it opens, whether it is new. */
type Frame = Pick<ViewLineProps, "id" | "opens" | "isNew">;

interface PartProps {
  place: ActivityPlace;
  frame: Frame;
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
  frame,
}: PartProps & { events: readonly DatesEvent[] }) {
  const [first] = events;
  const { start, end } = first.dates;
  const words = DAYS[start && end ? "both" : start ? "start" : "end"];
  // timestamps, read as UTC's days (ADR 0010)
  const daysOf = (event: DatesEvent) =>
    daysInWords(event.dates, { timeZone: "UTC" });
  const several = events.length > 1 && (
    <LineToggle>{events.length} quests</LineToggle>
  );
  return (
    <ViewLine
      {...frame}
      media={<Face address={first.account.id} place={place} />}
      end={<When event={first} now={place.now} />}
      detail={
        several &&
        events.map((event) => (
          <LineDetail key={event.id}>
            <ItemName item={event.item} />, {daysOf(event)}
          </LineDetail>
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
    </ViewLine>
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
  frame,
}: PartProps & { quest: EndedQuest }) {
  const { closed, isLoading } = useQuestAtClose({ questId: id, end });
  const [first, ...others] = winnersOf(closed?.standings ?? []).map(
    ({ tripleId, label }) => <LineName key={tripleId}>{label}</LineName>,
  );
  return (
    <ViewLine
      {...frame}
      media={<StageIcon stage="ended" />}
      end={
        <Link
          to={`/quests/${id}#results`}
          title={`${end.toLocaleString(LOCALE)}. See the results`}
          className={WHEN}
        >
          <LineTime at={end.toISOString()} arrow={ArrowRight}>
            {moment(end, place.now)}
          </LineTime>
          <span className="sr-only">, see the results</span>
        </Link>
      }
    >
      {id === place.questId ? (
        "This quest"
      ) : (
        <>
          The quest <LineLink>{title}</LineLink>
        </>
      )}{" "}
      ended
      {isLoading && ". Reading the votes at the close…"}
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
    </ViewLine>
  );
}

/** Owners a cast names before it says how many more. */
const OWNERS_SHOWN = 3;

/** One delegated cast (ADRs 0024, 0025): every vote of one transaction, with the detail per owner and entry. */
function CastRow({
  cast,
  place,
  frame,
}: PartProps & { cast: HistoryCast<ActivityEvent> }) {
  // a delegate votes, and does nothing else for others
  const votes = cast.votes.filter(isStake);
  const [first] = votes;
  const quests = cast.quests.filter((quest) => quest.id !== place.questId);
  const named = cast.owners.slice(0, OWNERS_SHOWN);
  const others = cast.owners.length - named.length;
  return (
    <ViewLine
      {...frame}
      media={<Face address={cast.delegate} place={place} />}
      end={
        <>
          <Amount of={cast.total} />
          <When event={first} now={place.now} />
        </>
      }
      detail={votes.map((vote) => (
        <LineDetail key={vote.id} end={<Amount of={vote.amount} />}>
          <Name account={vote.account} /> <Sides event={vote} />{" "}
          <ItemName item={vote.item} />
          {quests.length > 1 && vote.quest && ` in ${vote.quest.label}`}
        </LineDetail>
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
      <LineToggle>
        {cast.owners.length} {cast.owners.length === 1 ? "voice" : "voices"}
      </LineToggle>
      {quests.length > 1
        ? ` in ${quests.length} quests`
        : quests.map((quest) => (
            <span key={quest.id}>
              {" in "}
              <LineLink>{quest.label}</LineLink>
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
    </ViewLine>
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
      image={place.imageOf?.(address)}
      size="xs"
      member={place.isMember(address)}
    />
  ) : (
    <span aria-hidden className="size-5 rounded-full bg-secondary" />
  );
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const isYou = (address: string, { you }: ActivityPlace) =>
  !!you && same(address, you);

const nameOf = ({
  label,
  id,
}: Pick<ActivityEvent["account"], "id" | "label">) =>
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

/** What an event is about, which its line opens: "the value Open books" anywhere, "this value" on its own page. */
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
      return <LineName>{item.label}</LineName>;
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
          the {noun} <LineLink>{item.label}</LineLink>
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
  const isTheirOwn = !!address && same(address, account.id);
  if (isHere) return isTheirOwn ? "themselves" : "them";
  return (
    <LineLink>
      {isTheirOwn
        ? isYours
          ? "yourself"
          : "themselves"
        : isYours
          ? "you"
          : nameOf({ id: address ?? "", label: item.label })}
    </LineLink>
  );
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
      <LineLink>{quest.label}</LineLink>
    </>
  );
}

/** One of the several items of a line, by its name, which leads to its page; an entry has none, it is on its quest's. */
function ItemName({ item }: { item: ActivityItem }) {
  const { kind, id, label, address } = item;
  if (kind === "entry") return <LineName>{label}</LineName>;
  if (kind === "member")
    return address ? (
      <PersonLink
        address={address}
        name={nameOf({ id: address, label })}
        hasFace={false}
      />
    ) : (
      <LineName>{label}</LineName>
    );
  return (
    <Link
      to={pageHref({ kind, id })}
      className="rounded-sm font-medium text-contrast underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
    >
      {label}
    </Link>
  );
}

/** What four decimals can still say. */
const LEAST_SHOWN = 10n ** 14n;

function Amount({ of }: { of: bigint }) {
  if (of === 0n) return null;
  return (
    <span className="whitespace-nowrap tabular-nums">
      {of < LEAST_SHOWN ? `under ${fmtTrust(LEAST_SHOWN)}` : fmtTrust(of)}
    </span>
  );
}

const CLOCK = new Intl.DateTimeFormat(LOCALE, {
  hour: "numeric",
  minute: "2-digit",
});

/** When a line was, which leads somewhere: its height is a finger's, and on a wide page it is a column. */
const WHEN =
  "-my-1 rounded-sm py-1 underline-offset-4 hover:text-contrast hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden @2xl:min-w-16 @2xl:text-right";

/** The hour it was under its day, or how long ago. */
const moment = (at: Date, now?: number) =>
  now === undefined ? CLOCK.format(at) : timeAgo(at, now);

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
      <LineTime at={at.toISOString()} arrow={ArrowUpRight}>
        {moment(at, now)}
      </LineTime>
      <span className="sr-only">, see the transaction</span>
    </a>
  );
}

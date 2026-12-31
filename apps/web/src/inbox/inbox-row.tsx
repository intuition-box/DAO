import type { InboxLine } from "@intuition-box/core/dao/inbox";
import type { Stage } from "@intuition-box/core/dao/stage";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import {
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@waveso/ui/item";

import { StageIcon } from "@/components/stage-icon";
import { ViewLink } from "@/components/view-link";
import { LOCALE } from "@/lib/locale";
import { cn } from "@/lib/misc";
import { timeAgo } from "@/lib/relative-time";

import { isPerson, lineHref, titleOf, type InboxWords } from "./inbox-line";
import { LineNews } from "./inbox-words";
import { UnreadDot } from "./unread-dot";

/** Whose face a line shows: whom it is about, or whoever did it last. */
function faceOf({ item, news }: InboxLine, me: string): string | null {
  if (isPerson(item, me)) return item.id;
  switch (news.kind) {
    case "voted-for-you":
      return news.delegates[0];
    case "staked":
      return news.people[0];
    case "nominated":
    case "approved":
    case "waiting":
      return news.by;
    case "removed":
      return me;
    default:
      return null;
  }
}

/** Where a quest stood when something happened to it by itself. */
const stageOf = ({ news }: InboxLine): Stage =>
  news.kind === "ended"
    ? "ended"
    : news.kind === "scheduled"
      ? "upcoming"
      : "live";

export interface InboxRowProps {
  line: InboxLine;
  words: InboxWords;
  isUnread: boolean;
  /** Whether someone is known by a name, and not by their address alone. */
  hasName: (address: string) => boolean;
  /** The profile image configured for an account's name, when it has one. */
  imageOf: (address: string) => string | null;
  isMember: (address: string) => boolean;
  /** The time, in ms, for how long ago it was. */
  now: number;
}

/**
 * One line of the inbox, as in Linear's: a dot while it is unread, a face,
 * what it is about and when, then what happened and what one can still do.
 */
export function InboxRow({
  line,
  words,
  isUnread,
  hasName,
  imageOf,
  isMember,
  now,
}: InboxRowProps) {
  const { id, item, at } = line;
  const title = titleOf(item, words);
  const isAddress = isPerson(item, words.me) && !hasName(item.id);
  const face = faceOf(line, words.me);
  return (
    <ViewLink item={{ id, title }} href={lineHref(line)}>
      {/* before the face and level with it, clear of a member's ring */}
      {isUnread && (
        <UnreadDot className="top-4.75 left-0.5 size-1.5">Unread</UnreadDot>
      )}
      <ItemMedia className="size-5">
        {face ? (
          <AccountAvatar
            address={face}
            image={imageOf(face)}
            size="xs"
            member={isMember(face)}
          />
        ) : (
          <StageIcon stage={stageOf(line)} />
        )}
      </ItemMedia>
      <ItemContent>
        <div className="flex items-baseline justify-between gap-3">
          <ItemTitle
            title={title}
            className={cn(isAddress && "font-mono", !isUnread && "font-normal")}
          >
            {title}
          </ItemTitle>
          {/* gives its place to the button that peeks */}
          <time
            dateTime={at.toISOString()}
            title={at.toLocaleString(LOCALE)}
            className="shrink-0 text-xs text-muted group-hover/view-item:opacity-0 group-has-[button:focus-visible]/view-item:opacity-0"
          >
            {timeAgo(at, now)}
          </time>
        </div>
        <ItemDescription className="line-clamp-none group-data-[size=xs]/item:text-sm">
          <LineNews line={line} words={words} />
        </ItemDescription>
      </ItemContent>
    </ViewLink>
  );
}

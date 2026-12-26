import { useState } from "react";

import type { InboxLine } from "@intuition-box/core/dao/inbox";

import { useInbox } from "./inbox-context";

const NONE: ReadonlySet<string> = new Set();

/**
 * What the Unread tab lists, while it is open: the lines that are unread, and
 * the ones read since one came to it. A peek reads its line, which would
 * leave the list under the eyes of whoever reads it.
 */
export function useUnreadLines(isOpen: boolean): {
  unreadLines: readonly InboxLine[];
  /** Empties it of the lines read by now. */
  clear: () => void;
} {
  const { wallet, lines = [], isUnread } = useInbox();
  const [kept, setKept] = useState({ wallet, ids: NONE });
  // the lines of another wallet have the same IDs
  const listed = kept.wallet === wallet ? kept.ids : NONE;
  const setListed = (ids: ReadonlySet<string>) => setKept({ wallet, ids });
  const news = isOpen
    ? lines.filter((line) => isUnread(line) && !listed.has(line.id))
    : [];
  if (news.length > 0)
    setListed(new Set([...listed, ...news.map(({ id }) => id)]));
  if (!isOpen && listed.size > 0) setListed(NONE);
  return {
    unreadLines: lines.filter(({ id }) => listed.has(id)),
    clear: () => setListed(NONE),
  };
}

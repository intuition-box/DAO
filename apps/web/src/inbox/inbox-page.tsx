import type { InboxLine } from "@intuition-box/core/dao/inbox";
import { Button } from "@waveso/ui/button";
import { z } from "zod";

import { CalendarIcon } from "@/components/calendar-icon";
import { PageHeader } from "@/components/page-header";
import { useView, type ViewControls } from "@/components/use-view";
import { View, ViewNote } from "@/components/view";
import { viewChoice } from "@/components/view-choice";
import { isFoundIn } from "@/components/view-groups";
import { isSame } from "@/components/view-items";
import { viewAddress } from "@/components/view-state";
import { PageOf } from "@/dao/page-of";
import { useAuth } from "@/lib/use-auth";
import { useNow } from "@/lib/use-now";
import { useAccountNames } from "@/members/use-account-names";
import { useQuestMembers } from "@/quests/standings";

import { useInbox } from "./inbox-context";
import {
  byAge,
  lineHref,
  pageOfLine,
  peopleIn,
  titleOf,
  wordsOf,
  type InboxWords,
} from "./inbox-line";
import { InboxRow } from "./inbox-row";
import { useUnreadLines } from "./use-unread-lines";

const INBOX_VIEW = viewAddress(
  "show",
  z.object({
    /** What is unread, or everything. */
    show: z.enum(["unread"]).nullable().catch(null),
  }),
);

export interface InboxPageProps {
  userAddress?: string;
}

/** What happened to what is the visitor's, one line per item, the newest first (glossary, Inbox). */
export function InboxPage({ userAddress }: InboxPageProps) {
  const { wallet, lines, error, unread, markRead } = useInbox();
  const { ready, authenticated, login } = useAuth();
  const controls = useView(INBOX_VIEW);
  const isOnUnread = controls.view.show === "unread";
  const { unreadLines, clear } = useUnreadLines(isOnUnread);
  const handleReadAll = () => {
    markRead(lines ?? []);
    clear();
  };
  return (
    <div className="w-full py-6">
      <PageHeader
        title="Inbox"
        aside={
          unread > 0 && (
            <Button variant="outline" size="sm" onClick={handleReadAll}>
              Mark all as read
            </Button>
          )
        }
      >
        What happened to what is yours, and what you can still do about it.
      </PageHeader>
      <div className="mt-6">
        {/* a wallet known from the last visit is shown while it reconnects */}
        {!wallet || (ready && !authenticated) ? (
          <ViewNote title="Connect your wallet">
            <p>
              Your inbox is about what your wallet proposed, backed and voted
              on.
            </p>
            <Button className="mt-4" onClick={login}>
              Connect wallet
            </Button>
          </ViewNote>
        ) : error ? (
          <ViewNote isAlert title="Your inbox couldn’t be loaded">
            Check your connection. The page keeps trying.
          </ViewNote>
        ) : (
          <InboxView
            me={wallet}
            lines={isOnUnread ? unreadLines : (lines ?? [])}
            controls={controls}
            userAddress={userAddress}
          />
        )}
      </div>
    </div>
  );
}

interface InboxViewProps {
  me: string;
  /** The lines of the tab that is open. */
  lines: readonly InboxLine[];
  controls: ViewControls<ReturnType<typeof INBOX_VIEW.read>>;
  userAddress?: string;
}

/** The inbox in the app's view: its lines by how recent they are, with a search, and a peek at what each is about. */
function InboxView({
  me,
  lines,
  controls: { view, change, q, search },
  userAddress,
}: InboxViewProps) {
  const { lines: all, quests, isUnread } = useInbox();
  const items = all ?? [];
  const { nameOf, hasName, imageOf } = useAccountNames(items.flatMap(peopleIn));
  const { members } = useQuestMembers();
  const now = useNow(60_000);
  const words: InboxWords = {
    me,
    nameOf,
    questOf: (id) => quests.find((quest) => isSame(quest.id, id))?.title,
  };
  const found = q.trim()
    ? lines.filter((line) => isFoundIn(wordsOf(line, words), q))
    : lines;
  const isEmpty = !!all && all.length === 0;

  return (
    <View
      noun="your inbox"
      bar={
        // with no line at all, there is nothing to search
        isEmpty
          ? undefined
          : {
              tabs: viewChoice<"unread" | null>({
                label: "Which lines",
                value: view.show,
                options: [
                  { value: null, label: "All" },
                  { value: "unread", label: "Unread" },
                ],
                onPick: (show) => change({ show }),
              }),
              q,
              onSearch: search,
            }
      }
      items={items}
      groups={byAge(found, now).map((group) => ({
        ...group,
        icon: <CalendarIcon />,
      }))}
      isLoading={!all}
      empty={
        isEmpty ? (
          <ViewNote title="Nothing new">
            When a quest you vote on opens or ends, a delegate votes for you, or
            someone backs what you proposed, it shows here for a month.
          </ViewNote>
        ) : (
          <ViewNote title="Nothing unread">
            What you’ve read stays under All for a month.
          </ViewNote>
        )
      }
      narrowed={
        q.trim()
          ? {
              title: "Nothing matches",
              hint: "Try other words, a name or an address.",
              onClear: () => {
                search("");
                change({ show: null });
              },
            }
          : undefined
      }
      page={(line) => ({
        href: lineHref(line),
        title: titleOf(line.item, words),
      })}
      peek={(line) => (
        <PageOf {...pageOfLine(line)} userAddress={userAddress} />
      )}
    >
      {(line) => (
        <InboxRow
          line={line}
          words={words}
          isUnread={isUnread(line)}
          hasName={hasName}
          imageOf={imageOf}
          isMember={(address) => members.some((m) => m === address)}
          now={now}
        />
      )}
    </View>
  );
}

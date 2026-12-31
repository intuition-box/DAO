import type { ReactNode } from "react";

import { AccountAvatar } from "@intuition-box/ui/account-avatar";

import { CalendarIcon } from "@/components/calendar-icon";
import { StageIcon } from "@/components/stage-icon";
import type { ViewControls } from "@/components/use-view";
import { View, type ViewProps } from "@/components/view";
import { viewChoice, type ViewChoice } from "@/components/view-choice";
import { isFoundIn } from "@/components/view-groups";
import { PageOf } from "@/dao/page-of";
import { pageHref } from "@/dao/page-ref";
import { useAuth } from "@/lib/use-auth";
import { useNow } from "@/lib/use-now";

import {
  byDay,
  byPerson,
  LINE_GROUPS,
  openedBy,
  wordsOf,
  type LineGroup,
} from "./activity-line";
import { ActivityRow } from "./activity-row";
import type { Activity } from "./use-activity-lines";

const GROUPS: Record<(typeof LINE_GROUPS)[number], string> = {
  day: "Day",
  person: "Person",
};

export interface ActivityViewProps extends Pick<
  ViewProps<never>,
  "noun" | "empty" | "isSection"
> {
  activity: Activity;
  controls: ViewControls<{ group: (typeof LINE_GROUPS)[number] }>;
  tabs: ViewChoice;
  /** The visitor, in their own History: its lines say "You". */
  you?: string;
}

/** The activity in the app's view: its lines by day or by person, with a search, and a peek at what each is about. */
export function ActivityView({
  activity,
  controls: { view, change, q, search },
  tabs,
  you,
  ...rest
}: ActivityViewProps) {
  const { lines, isCut, nameOf, imageOf, isMember, isFresh } = activity;
  const { user } = useAuth();
  const now = useNow(30_000);
  const isByDay = view.group === "day";
  const found = q.trim()
    ? lines.filter((line) => isFoundIn(wordsOf(line, nameOf), q))
    : lines;
  const groups = isByDay ? byDay(found, now) : byPerson(found, nameOf, you);
  const news = lines.filter(isFresh).length;

  return (
    <>
      {/* they stand out for who sees them */}
      <p role="status" className="sr-only">
        {news > 0 && `${news} new ${news === 1 ? "line" : "lines"}`}
      </p>
      <View
        {...rest}
        bar={{
          tabs,
          q,
          onSearch: search,
          display: {
            group: viewChoice({
              label: "Group",
              value: view.group,
              options: LINE_GROUPS.map((value) => ({
                value,
                label: GROUPS[value],
              })),
              onPick: (group) => change({ group }),
            }),
          },
        }}
        items={lines}
        groups={groups.map((group) => ({
          ...group,
          icon: iconOf(group, { isByDay, isMember, imageOf }),
        }))}
        isLoading={activity.isLoading}
        narrowed={
          // when it couldn't be read, nothing was searched
          q.trim() && !activity.isOffline
            ? {
                title: "Nothing matches",
                hint: `Try other words, a name or an address.${isCut ? " The search covers the latest activity, not all of it." : ""}`,
                onClear: () => search(""),
              }
            : undefined
        }
        page={(line) => {
          const opened = openedBy(line);
          return opened
            ? { href: pageHref(opened), title: opened.title }
            : undefined;
        }}
        peek={(line) => {
          const opened = openedBy(line);
          return (
            opened && <PageOf {...opened} userAddress={user?.wallet.address} />
          );
        }}
      >
        {(line) => (
          <ActivityRow
            line={line}
            // under its day a line says the hour, and under a person how long ago it was
            place={{
              you,
              isMember,
              nameOf,
              imageOf,
              now: isByDay ? undefined : now,
            }}
            isFresh={isFresh(line)}
          />
        )}
      </View>
    </>
  );
}

/** What stands before a group's name: a calendar, a face, or the stage of the quests that ended. */
function iconOf(
  { id, person }: LineGroup,
  {
    isByDay,
    isMember,
    imageOf,
  }: {
    isByDay: boolean;
    isMember: (address: string) => boolean;
    imageOf?: (address: string) => string | null;
  },
): ReactNode {
  if (isByDay) return <CalendarIcon />;
  if (person)
    return (
      <AccountAvatar
        address={person}
        image={imageOf?.(person)}
        size="inline"
        member={isMember(person)}
      />
    );
  return id === "ended" ? (
    <StageIcon stage="ended" />
  ) : (
    <span aria-hidden className="size-4 shrink-0 rounded-full bg-secondary" />
  );
}

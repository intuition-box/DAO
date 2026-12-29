import { useReducer, type ReactNode } from "react";

import type { Stage } from "@intuition-box/core/dao/stage";
import type { AtomWithTriples } from "@intuition-box/core/intuition/queries";
import { Skeleton } from "@waveso/ui/skeleton";
import { ArrowUpRight } from "lucide-react";

import { ACTIVITY_SECTION } from "@/activity/activity-section";
import { ItemActivity } from "@/activity/item-activity";
import { ButtonLink } from "@/components/button-link";
import {
  ItemPage,
  ItemPageSkeleton,
  ItemSection,
  MissingItem,
  type ItemSectionProps,
} from "@/components/item-page";
import { OnOtherNetwork } from "@/components/network-switch";
import { useIsPeek } from "@/components/peek-context";
import { useComposerHref } from "@/components/use-composer-href";
import { WhenNear } from "@/components/when-near";
import { LOCALE } from "@/lib/locale";
import { useNow } from "@/lib/use-now";

import { Countdown } from "./countdown";
import { ProposalSupport } from "./proposal-support";
import { QuestEntries } from "./quest-entries";
import { QuestPanel } from "./quest-panel";
import { QuestParticipation } from "./quest-participation";
import { QuestResults } from "./quest-results";
import { questReward } from "./reward";
import { ScheduleQuest } from "./schedule-quest";
import { useQuestTriples } from "./use-quest-triples";
import {
  ipfsToGatewayUrl,
  isTermId,
  questSchedule,
  UNNAMED_QUEST,
  useQuestAtom,
} from "./use-quests";
import { useQuestElsewhere } from "./use-quests-elsewhere";

const PAGE = { href: "/quests", label: "Quests" };
const MISSING = {
  title: "No quest at this address",
  page: PAGE,
  others: { href: PAGE.href, label: "See every quest" },
};

export interface QuestPageProps {
  /** The quest's atom, by its term ID. */
  id: string;
  userAddress?: string;
}

/** One quest on one page, from its brief to its results. */
export function QuestPage({ id, userAddress }: QuestPageProps) {
  const { atom, isLoading, error, isMissing } = useQuestAtom(id, {
    live: true,
  });
  if (isLoading) return <ItemPageSkeleton kind="Quest" />;
  if (isMissing) return <MissingQuest id={id} />;
  if (!atom)
    return (
      // an address that isn't a term ID reads as an error too, and leads nowhere
      <MissingItem {...MISSING} hasError={!!error && isTermId(id)} />
    );
  return <Quest atom={atom} userAddress={userAddress} />;
}

/** No quest here: the other network may have it. */
function MissingQuest({ id }: Pick<QuestPageProps, "id">) {
  const quest = useQuestElsewhere(id);
  // In the peek, reloading would open the list instead of the quest.
  const href = useIsPeek() ? `/quests/${id}` : undefined;
  return (
    <MissingItem {...MISSING} hasError={false}>
      {quest && <OnOtherNetwork {...quest} href={href} />}
    </MissingItem>
  );
}

function Quest({
  atom,
  userAddress,
}: {
  atom: AtomWithTriples;
  userAddress?: string;
}) {
  const id = atom.term_id;
  const title = atom.label || UNNAMED_QUEST;
  // what its proposer wrote, and where the brief is
  const { description, url } = atom.value?.thing ?? {};
  // the countdown opens the quest as it reaches 0
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  // and a page left open turns to the results as the quest ends
  useNow(60_000);
  const { stage, start, end, timeZone } = questSchedule(
    atom.as_subject_triples,
  );
  const reward = questReward(atom.as_subject_triples);
  // entries come with the quest's week: a proposal has none to read
  const hasEntries = stage === "live" || stage === "ended";
  const { triplesData: entries, error: entriesError } = useQuestTriples({
    questId: hasEntries ? id : undefined,
    userAddress,
  });
  const submitHref = useComposerHref("entry", id);

  const entriesSection = {
    id: "entries",
    title: "Entries",
    children: entriesError ? (
      <p className="text-sm text-danger">
        The entries couldn’t be loaded yet. The page keeps trying.
      </p>
    ) : !entries ? (
      <Skeleton className="h-72 rounded-lg" />
    ) : (
      <QuestEntries
        questId={id}
        entries={entries}
        end={end}
        reward={reward}
        isClosed={stage === "ended"}
        userAddress={userAddress}
      />
    ),
  };
  const results = (isFinal: boolean) => ({
    id: "results",
    title: isFinal ? "Results" : "Results so far",
    children: end && (
      <QuestResults questId={id} end={end} reward={reward} isFinal={isFinal} />
    ),
  });
  const participation = {
    id: "participation",
    title: "Participation",
    children: start && end && (
      <WhenNear fallback={<Skeleton className="h-96 rounded-lg" />}>
        <QuestParticipation
          questId={id}
          start={start}
          end={end}
          timeZone={timeZone}
        />
      </WhenNear>
    ),
  };
  const sections: Record<Stage, ItemSectionProps[]> = {
    // the staking on a proposal is a card with a title of its own
    proposed: [],
    upcoming: [
      {
        id: "opening",
        title: "Entries open in",
        children: start && <Opening start={start} onOpen={refresh} />,
      },
    ],
    live: [entriesSection, results(false), participation],
    ended: [results(true), entriesSection, participation],
  };

  return (
    <ItemPage
      page={PAGE}
      title={title}
      description={description ?? undefined}
      cover={ipfsToGatewayUrl(atom.image)}
      actions={
        <QuestActions
          briefUrl={url ?? undefined}
          submitHref={stage === "live" ? submitHref : undefined}
        />
      }
      properties={
        <QuestPanel
          quest={atom}
          stage={stage}
          start={start}
          end={end}
          timeZone={timeZone}
          reward={reward}
          entryCount={entries?.triples.length}
          userAddress={userAddress}
        />
      }
      decision={stage === "proposed" && <ScheduleQuest quest={atom} />}
      sections={[...sections[stage], ACTIVITY_SECTION]}
    >
      {stage === "proposed" && (
        <ProposalSupport questId={id} userAddress={userAddress} />
      )}
      {sections[stage].map((section) => (
        <ItemSection key={section.id} {...section} />
      ))}
      <ItemActivity
        questId={id}
        ended={stage === "ended" && end ? [{ id, title, end }] : undefined}
      />
    </ItemPage>
  );
}

/** The brief to read, and while the quest runs, the entry to submit. */
function QuestActions({
  briefUrl,
  submitHref,
}: {
  briefUrl?: string;
  submitHref?: string;
}): ReactNode {
  return (
    <>
      {submitHref && <ButtonLink to={submitHref}>Submit an entry</ButtonLink>}
      {briefUrl && (
        <ButtonLink href={briefUrl} variant="outline">
          Read the brief
          <ArrowUpRight aria-hidden />
        </ButtonLink>
      )}
    </>
  );
}

/** Before the quest: when its entries open. */
function Opening({ start, onOpen }: { start: Date; onOpen: () => void }) {
  return (
    <>
      <Countdown target={start} onDone={onOpen} />
      <p className="mt-3 max-w-prose text-sm leading-relaxed text-muted">
        On{" "}
        {start.toLocaleString(LOCALE, {
          weekday: "long",
          month: "long",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })}
        . Read the brief now and get ready, so you can submit your entry as soon
        as the quest starts.
      </p>
    </>
  );
}

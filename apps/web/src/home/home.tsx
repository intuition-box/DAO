import type { ReactNode } from "react";
import { Link } from "react-router";

import {
  MONTHLY_BUDGET_USD,
  QUEST_BUDGET,
} from "@intuition-box/core/dao/budget";
import { NoValue } from "@intuition-box/ui/no-value";
import { Skeleton } from "@waveso/ui/skeleton";
import {
  ChartPie,
  Gem,
  Landmark,
  LayoutGrid,
  Users,
  type LucideIcon,
} from "lucide-react";

import { mostBacked, newest } from "@/components/view-items";
import { claimItems } from "@/dao/claim-view";
import { useDaoClaims } from "@/dao/dao-claims";
import { LOCALE } from "@/lib/locale";
import { OnboardingBanner } from "@/onboarding/onboarding-banner";
import { useQuestMembers } from "@/quests/standings";
import { useQuests } from "@/quests/use-quests";

const usd = (amount: number) =>
  `$${amount.toLocaleString(LOCALE, { maximumFractionDigits: 0 })}`;

export interface HomeProps {
  /** What the DAO's Safes hold, in USD; null when it could not be read. */
  treasuryUsd: number | null;
}

/**
 * The DAO's home: what members decide, one area per card, each with the one
 * figure that says where it stands and a link to its page.
 */
export function Home({ treasuryUsd }: HomeProps) {
  const { quests, isLoading: loadingQuests } = useQuests();
  const { members, isLoading: loadingMembers } = useQuestMembers();
  const values = useDaoClaims("value");
  const lines = useDaoClaims("budgetLine");

  const live = quests.find((quest) => quest.stage === "live");
  const scheduled = quests.filter((quest) => quest.stage !== "proposed");
  const proposals = quests.length - scheduled.length;
  // the first of the values' own list
  const topValue = claimItems(values.data?.triples ?? []).sort(
    (a, b) => mostBacked(a, b) || newest(a, b),
  )[0];
  const valueCount = values.data?.triples.length ?? 0;
  const lineCount = lines.data?.triples.length ?? 0;

  return (
    <div className="w-full pb-8">
      <header className="relative isolate">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-24 -z-10 h-225 bg-hero-glow-mint mask-b-from-55%"
        />
        <div className="mx-auto max-w-3xl pt-4 text-center @3xl:pt-6">
          <h1 className="ib-title pb-1 text-4xl leading-tight font-bold tracking-tight @3xl:text-5xl">
            intuition.box DAO
          </h1>
          <p className="mx-auto mt-1 max-w-2xl leading-relaxed text-muted">
            Members decide here: what intuition.box stands for, who its members
            are, and where its budget goes. Every decision is a claim on the
            Intuition graph, backed with a stake.
          </p>
        </div>
      </header>

      <OnboardingBanner />

      <section className="mt-6" aria-labelledby="areas-title">
        <h2
          id="areas-title"
          className="text-xl font-semibold tracking-tight text-contrast"
        >
          What members decide
        </h2>
        <ul className="mt-3 grid gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3">
          <Area
            to="/quests"
            icon={LayoutGrid}
            title="Quests"
            // the one area with something running: it takes two columns, so five cards fill two rows
            className="@4xl:col-span-2"
            loading={loadingQuests}
            figure={live ? "Live now" : scheduled.length.toString()}
            label={
              live
                ? live.title
                : scheduled.length === 1
                  ? "quest so far"
                  : "quests so far"
            }
          >
            One quest a week. Members’ votes pick the three winners, who share{" "}
            {usd(QUEST_BUDGET.perQuestUsd)}.
            {proposals > 0 &&
              ` ${proposals} ${proposals === 1 ? "proposal is" : "proposals are"} open.`}
          </Area>
          <Area
            to="/values"
            icon={Gem}
            title="Values"
            loading={values.isLoading}
            figure={valueCount.toString()}
            label={
              topValue
                ? `proposed, “${topValue.title}” leads`
                : valueCount === 1
                  ? "value proposed"
                  : "values proposed"
            }
          >
            What intuition.box stands for. Anyone proposes a value, and stakes
            FOR or AGAINST rank them.
          </Area>
          <Area
            to="/members"
            icon={Users}
            title="Members"
            loading={loadingMembers}
            figure={members.length.toString()}
            label={
              members.length === 1 ? "approved member" : "approved members"
            }
          >
            Who has a vote. Anyone nominates an account, and the community
            signals who should be in.
          </Area>
          <Area
            to="/treasury"
            icon={Landmark}
            title="Treasury"
            figure={treasuryUsd === null ? <NoValue /> : usd(treasuryUsd)}
            label={
              treasuryUsd === null
                ? "could not be read just now"
                : "held in two Safes on Ethereum"
            }
          >
            What the DAO holds, who signs its transfers, and every payment that
            left.
          </Area>
          <Area
            to="/budget"
            icon={ChartPie}
            title="Budget"
            loading={lines.isLoading}
            figure={usd(MONTHLY_BUDGET_USD)}
            label={
              lineCount > 0
                ? `a month, ${lineCount} ${lineCount === 1 ? "line" : "lines"} proposed by members`
                : "a month"
            }
          >
            How the monthly funding is split today, and the lines members want
            it spent on.
          </Area>
        </ul>
      </section>
    </div>
  );
}

/** One area members decide: its name, its figure, a sentence, the whole card a link. */
function Area({
  to,
  icon: Icon,
  title,
  figure,
  label,
  loading = false,
  className = "",
  children,
}: {
  to: string;
  icon: LucideIcon;
  title: string;
  figure: ReactNode;
  label: string;
  loading?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <li className={`flex ${className}`}>
      <Link
        to={to}
        className="group flex w-full flex-col rounded-lg border border-edge bg-surface p-4 transition-colors hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
      >
        {/* the way in sits on the title's line, so the card stays short */}
        <span className="flex items-center gap-2 text-sm font-medium text-muted">
          <Icon aria-hidden className="size-4" />
          {title}
          <span className="ml-auto text-primary group-hover:underline">
            Open <span className="sr-only">{title.toLowerCase()}</span>
            <span aria-hidden>→</span>
          </span>
        </span>
        {loading ? (
          <Skeleton className="mt-2 h-8 w-24 rounded-md" />
        ) : (
          <span className="mt-2 text-2xl font-semibold tracking-tight text-contrast tabular-nums">
            {figure}
          </span>
        )}
        <span className="line-clamp-2 min-h-5 text-sm text-muted">
          {loading ? "" : label}
        </span>
        <span className="mt-2 text-sm leading-relaxed text-subtle">
          {children}
        </span>
      </Link>
    </li>
  );
}

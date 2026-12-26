import { Link } from "react-router";

import {
  MISSIONS,
  QUEST_BUDGET,
  REFILL,
  SERVICES,
  STREAM_PAYEES,
  servicePerMonthUsd,
  streamPayeeAt,
} from "@intuition-box/core/treasury/funding";
import { safeAppUrl } from "@intuition-box/core/treasury/safes";
import { Alert, AlertDescription, AlertTitle } from "@waveso/ui/alert";

import { PageHeader } from "@/components/page-header";
import { pageMeta } from "@/lib/page-meta";
import { skipQueryChanges } from "@/lib/skip-query-changes";
import { formatUsd, formatUtcMinute } from "@/treasury/format";
import { MissionsCard } from "@/treasury/missions-card";
import { FlowLink, FunderCard } from "@/treasury/money-flow";
import { QuestBudgetCard } from "@/treasury/quest-budget-card";
import { SafeCard } from "@/treasury/safe-card";
import { ServicesCard } from "@/treasury/services-card";
import { StreamCard } from "@/treasury/stream-card";
import { Transfers } from "@/treasury/transfers";
import { getTreasury } from "@/treasury/treasury.server";

import type { Route } from "./+types/treasury";

export async function loader() {
  return getTreasury();
}

// the filters of the transfers' view live in the query
export const shouldRevalidate = skipQueryChanges;

export const meta: Route.MetaFunction = ({ matches }) =>
  pageMeta(
    "Treasury",
    "The intuition.box DAO’s funds: two Safe accounts on Ethereum, their signers, holdings and transfers.",
    matches,
  );

/**
 * The DAO's funds, read from Ethereum: what each Safe holds, who signs for
 * it, the path of the money, and every transfer.
 */
export default function TreasuryPage({ loaderData }: Route.ComponentProps) {
  const treasury = loaderData;
  const treasurySafe = treasury.safes.find((safe) => safe.key === "treasury");
  const operationsSafe = treasury.safes.find(
    (safe) => safe.key === "operations",
  );
  const paidTo = (address: string) =>
    treasury.streams.find(
      (stream) => stream.recipient.toLowerCase() === address.toLowerCase(),
    );
  // the streams the DAO states, each with what the chain shows it paid, then
  // any other stream the chain shows
  const streams = [
    ...STREAM_PAYEES.map((payee) => ({
      recipient: payee.address,
      payee,
      stream: paidTo(payee.address),
    })),
    ...treasury.streams
      .filter((stream) => !streamPayeeAt(stream.recipient))
      .map((stream) => ({
        recipient: stream.recipient,
        payee: undefined,
        stream,
      })),
  ];
  // what Operations is set to pay a month, by how it is paid: the streams as
  // agreed, and by hand a quest a week, the services and the recurring
  // missions no stream pays
  const streamed = streams.reduce(
    (sum, s) => sum + (s.payee?.perMonthUsd ?? 0),
    0,
  );
  const byHand =
    (QUEST_BUDGET.perWeekUsd * 52) / 12 +
    SERVICES.reduce((sum, service) => sum + servicePerMonthUsd(service), 0) +
    MISSIONS.monthly
      .filter((mission) => !mission.streamed)
      .reduce((sum, mission) => sum + mission.perMonthUsd, 0);
  const stats = [
    { label: "Total held", usd: treasury.totalUsd },
    ...treasury.safes.map((safe) => ({ label: safe.name, usd: safe.totalUsd })),
  ];

  return (
    <div className="w-full py-6">
      <PageHeader title="Treasury">
        The DAO’s funds sit in two Safe accounts on Ethereum, and a transfer out
        of either needs several signers. This page reads both from the chain.{" "}
        <Link to="#transfers">See every transfer</Link>
      </PageHeader>
      <p className="mt-2 text-sm text-subtle">
        Read on{" "}
        <time dateTime={treasury.readAt}>
          {formatUtcMinute(treasury.readAt)}
        </time>
      </p>

      {treasury.errors.length > 0 && (
        <Alert variant="warning" className="mt-6">
          <AlertTitle>Some of this page could not be read</AlertTitle>
          <AlertDescription>
            <ul className="flex list-disc flex-col gap-1 ps-4">
              {treasury.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <dl className="mt-6 grid gap-3 @2xl:grid-cols-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="rounded-lg border border-edge bg-surface p-4"
          >
            <dt className="text-sm text-muted">{stat.label}</dt>
            <dd className="mt-1 font-mono text-2xl font-semibold text-contrast tabular-nums">
              {formatUsd(stat.usd)}
            </dd>
          </div>
        ))}
      </dl>

      {/* the path of the money, from top to bottom: funder, Treasury, Operations, streams */}
      <section className="mt-12" aria-labelledby="money-flow">
        <h2 id="money-flow" className="text-xl font-semibold text-contrast">
          How the money flows
        </h2>
        <p className="mt-1 max-w-prose text-base leading-relaxed text-muted">
          From the funder to the people paid every month. The amounts between
          the steps are the ones agreed; each card shows what Ethereum holds or
          what was paid.
        </p>
        <ol className="mt-4">
          <li>
            <FunderCard />
          </li>
          {treasurySafe && (
            <li>
              <SafeCard safe={treasurySafe} />
            </li>
          )}
          <li>
            <FlowLink usd={REFILL.perMonthUsd} basis={REFILL.basis} streamed />
          </li>
          {operationsSafe && (
            <li>
              <SafeCard safe={operationsSafe} />
            </li>
          )}
          {/* what leaves Operations splits in two: what a module streams,
              and what the signers pay by hand */}
          <li>
            {/* the month's expenses in all, then how they are paid */}
            <FlowLink
              usd={streamed + byHand}
              basis="Our monthly expenses: the streams and the manual payments. Missions, rewards and reimbursements come on top"
            />
            <div className="grid gap-x-4 @6xl:grid-cols-5">
              {/* each branch in its own tinted panel, so the split reads at a glance */}
              <div className="flex flex-col rounded-xl border border-primary/30 bg-primary/5 px-3 pb-3 shadow-lg shadow-primary/10 @6xl:col-span-3">
                <FlowLink
                  usd={streamed}
                  streamed
                  basis={`${streams.length} streams, paid little by little by a module of the Safe`}
                />
                <div className="grid flex-1 gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3">
                  {streams.map((stream) => (
                    <StreamCard key={stream.recipient} {...stream} />
                  ))}
                </div>
              </div>
              <div className="mt-4 flex flex-col rounded-xl border border-info/30 bg-info/5 px-3 pb-3 shadow-lg shadow-info/10 @6xl:col-span-2 @6xl:mt-0">
                <FlowLink
                  tone="info"
                  usd={byHand}
                  signedIn={
                    operationsSafe
                      ? safeAppUrl(operationsSafe.address)
                      : undefined
                  }
                  basis="Manual payments, signed by the Safe’s signers"
                />
                <div className="grid flex-1 gap-4 @2xl:grid-cols-2">
                  {/* the two short cards share a column */}
                  <div className="grid grid-rows-[auto_1fr] gap-4">
                    <QuestBudgetCard />
                    <MissionsCard />
                  </div>
                  <ServicesCard />
                </div>
              </div>
            </div>
          </li>
        </ol>
      </section>

      <section className="mt-12" aria-labelledby="transfers">
        <h2
          id="transfers"
          className="scroll-mt-6 text-xl font-semibold text-contrast"
        >
          Transfers
        </h2>
        <p className="mt-1 mb-4 max-w-prose text-base leading-relaxed text-muted">
          Everything the two Safes received, paid and moved, with the note the
          signers wrote. A transfer between them, or a swap of one token for
          another, is neither money in nor money out. Spam tokens and transfers
          worth less than $1 are left out.
        </p>
        <Transfers
          transfers={treasury.transfers}
          since={treasury.transfersSince}
          isWhole={treasury.hasFlows}
        />
      </section>
    </div>
  );
}

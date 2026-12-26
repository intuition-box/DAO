import { Link } from "react-router";

import {
  DOCUMENTED_SPLIT,
  MONTHLY_BUDGET_USD,
  QUEST_BUDGET,
  questBudgetPerMonth,
} from "@intuition-box/core/dao/budget";
import type { MonthlyFlow } from "@intuition-box/core/treasury/transfers";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@waveso/ui/table";

import { useComposerHref } from "@/components/use-composer-href";
import { BudgetLines } from "@/dao/budget-lines";
import { getUser } from "@/lib/auth.server";
import { LOCALE } from "@/lib/locale";
import { pageMeta } from "@/lib/page-meta";
import { skipQueryChanges } from "@/lib/skip-query-changes";
import { getTreasury } from "@/treasury/treasury.server";

import type { Route } from "./+types/budget";

export async function loader({ request }: Route.LoaderArgs) {
  const user = await getUser(request);
  const userAddress = user?.wallet?.address ?? undefined;
  // the budget shows without the Safes' flows when Ethereum cannot be read
  try {
    const treasury = await getTreasury();
    return {
      userAddress,
      flows: treasury.flows,
      flowsSince: treasury.transfersSince,
      flowsRead: treasury.hasFlows,
    };
  } catch {
    return {
      userAddress,
      flows: [] as MonthlyFlow[],
      flowsSince: null,
      flowsRead: false,
    };
  }
}

// the filters of the lines' view live in the query
export const shouldRevalidate = skipQueryChanges;

export const meta: Route.MetaFunction = ({ matches }) =>
  pageMeta(
    "Budget",
    "The intuition.box DAO’s $10,000 a month: how it is split today, what was paid each month, and the budget lines members back.",
    matches,
  );

const usd = (amount: number) =>
  `$${amount.toLocaleString(LOCALE, { maximumFractionDigits: 0 })}`;
const percent = (share: number) => `${Math.round(share * 100)}%`;
/** "2026-11" as "November 2026", the same on the server and in every browser. */
const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(LOCALE, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** How many months of flows the page lists. */
const MONTHS_SHOWN = 6;

/**
 * The DAO's monthly budget: the split in force, what left the Safes each
 * month, and the lines members back, with the split their stakes ask for.
 */
export default function Budget({ loaderData }: Route.ComponentProps) {
  const { userAddress, flows, flowsSince, flowsRead } = loaderData;
  const proposeHref = useComposerHref("budget");
  // a month cut short by the Safes' history would read as a quiet month
  const months = flows
    .filter((flow) => !flowsSince || flow.month > flowsSince.slice(0, 7))
    .slice(0, MONTHS_SHOWN);

  return (
    <div className="w-full py-6">
      <h1 className="text-3xl font-semibold tracking-tight text-contrast">
        Budget
      </h1>
      <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
        intuition.box receives {usd(MONTHLY_BUDGET_USD)} a month from the
        Intuition Foundation. This page shows how it is split today, what left
        the DAO’s Safes each month, and how members would split it.
      </p>

      <section className="mt-10" aria-labelledby="split-title">
        <h2 id="split-title" className="text-xl font-semibold text-contrast">
          The split today
        </h2>
        <p className="mt-1 max-w-prose text-base leading-relaxed text-muted">
          Set when the DAO was funded, and applied by the signers of its Safes.
          It is not on-chain, and no vote has changed it yet.
        </p>
        <ul className="mt-4 grid gap-4 @3xl:grid-cols-2">
          {DOCUMENTED_SPLIT.map((line) => (
            <li
              key={line.key}
              className="rounded-lg border border-edge bg-surface p-5"
            >
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-base font-semibold text-contrast">
                  {line.name}
                </h3>
                <p className="text-sm text-muted tabular-nums">
                  {percent(line.usd / MONTHLY_BUDGET_USD)}
                </p>
              </div>
              <p className="mt-2 text-3xl font-semibold tracking-tight text-contrast tabular-nums">
                {usd(line.usd)}
                <span className="text-base font-normal text-muted">
                  {" "}
                  a month
                </span>
              </p>
              <Bar share={line.usd / MONTHLY_BUDGET_USD} />
              <p className="mt-3 text-sm leading-relaxed text-muted">
                {line.pays}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-subtle">
                Who decides: {line.decidedBy}
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-4 max-w-prose rounded-lg border border-primary/25 bg-primary/5 p-4 text-sm leading-relaxed text-muted">
          <span className="font-medium text-contrast">
            Members already decide about {usd(questBudgetPerMonth())} of it.
          </span>{" "}
          Each weekly quest pays {usd(QUEST_BUDGET.perQuestUsd)} to the three
          entries members vote for.{" "}
          <Link to="/quests" className="text-primary hover:underline">
            See the quests
          </Link>
          .
        </p>
      </section>

      <section className="mt-12" aria-labelledby="flows-title">
        <h2 id="flows-title" className="text-xl font-semibold text-contrast">
          What moved
        </h2>
        <p className="mt-1 max-w-prose text-base leading-relaxed text-muted">
          Money that entered and left the DAO’s two Safes each month, read from
          Ethereum. Transfers between the two Safes are not counted.{" "}
          <Link to="/treasury" className="text-primary hover:underline">
            See every transfer
          </Link>
          .
        </p>
        {!flowsRead ? (
          <p className="mt-4 text-muted">
            The Safes couldn’t be read just now. Refresh the page in a moment.
          </p>
        ) : months.length === 0 ? (
          <p className="mt-4 text-muted">No transfer to show yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-lg border border-edge">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Month (UTC)</TableHead>
                  <TableHead scope="col" className="text-right">
                    Received
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    Paid out
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    Of the monthly budget
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {months.map((flow) => (
                  <TableRow key={flow.month}>
                    <TableHead scope="row" className="font-medium">
                      {monthName(flow.month)}
                    </TableHead>
                    <TableCell className="text-right tabular-nums">
                      {usd(flow.in)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {usd(flow.out)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {percent(flow.out / MONTHLY_BUDGET_USD)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {flowsRead && months.length > 0 && (
          <p className="mt-2 text-sm text-subtle">
            Stablecoins are counted at $1. The current month is still running.
          </p>
        )}
      </section>

      <section className="mt-12" aria-labelledby="asked-title">
        <h2 id="asked-title" className="text-xl font-semibold text-contrast">
          What members ask for
        </h2>
        <p className="mt-1 max-w-prose text-base leading-relaxed text-muted">
          <Link
            to={proposeHref}
            preventScrollReset
            className="text-contrast underline underline-offset-4"
          >
            Propose a line
          </Link>{" "}
          the budget should pay for, then stake FOR the lines you want funded
          and AGAINST the ones you don’t. Each line’s part of the support is the
          part of the budget members ask for it. It is a signal to the signers,
          not a transfer.
        </p>
        <div className="mt-6">
          <BudgetLines userAddress={userAddress} />
        </div>
      </section>
    </div>
  );
}

/** A part of the whole, drawn: the figure beside it says the number. */
function Bar({ share }: { share: number }) {
  return (
    <div
      aria-hidden
      className="mt-2 h-2 overflow-hidden rounded-full bg-edge/60"
    >
      <div
        className="h-full rounded-full bg-primary"
        style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }}
      />
    </div>
  );
}

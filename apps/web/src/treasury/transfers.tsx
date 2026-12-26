import { SAFES, type SafeKey } from "@intuition-box/core/treasury/safes";
import {
  transferLines,
  type TransferLine,
} from "@intuition-box/core/treasury/transfer-lines";
import {
  monthlyFlows,
  type Transfer,
} from "@intuition-box/core/treasury/transfers";

import { CalendarIcon } from "@/components/calendar-icon";
import { useView } from "@/components/use-view";
import { View, ViewNote } from "@/components/view";
import { viewChoice } from "@/components/view-choice";
import { isFoundIn } from "@/components/view-groups";

import { formatMonth, formatUsdWhole, formatUtcDay } from "./format";
import { TransferRow } from "./transfer-row";
import {
  byMonth,
  isShown,
  SHOWN,
  TRANSFER_VIEW,
  wordsOf,
  type TransferViewState,
} from "./transfer-view";

export interface TransfersProps {
  /** Both Safes' transfers, newest first, one between them once. */
  transfers: readonly Transfer[];
  /** They are read only from this date on. `null`: all of them are. */
  since: string | null;
  /** Whether both Safes' lists could be read. */
  isWhole: boolean;
}

/** Everything the two Safes received, paid and moved, by month, with what each month comes to. */
export function Transfers({ transfers, since, isWhole }: TransfersProps) {
  const { view, change, q, search } = useView(TRANSFER_VIEW);
  const lines = transferLines(transfers);
  const isSearch = q.trim() !== "";
  const found = lines.filter(
    (line) => isShown(line, view) && (!isSearch || isFoundIn(wordsOf(line), q)),
  );
  // a month that is missing a Safe, or its first days, would read as a quiet one
  const isKnown = (month: string) =>
    isWhole && (!since || month > since.slice(0, 7));
  return (
    <>
      <View
        noun="transfers"
        isSection
        bar={
          lines.length > 0
            ? {
                tabs: viewChoice<TransferViewState["show"]>({
                  label: "Which transfers",
                  value: view.show,
                  options: [
                    { value: null, label: "All" },
                    ...(["received", "paid", "moved"] as const).map(
                      (value) => ({ value, label: SHOWN[value].label }),
                    ),
                  ],
                  onPick: (show) => change({ show }),
                }),
                q,
                onSearch: search,
                filter: viewChoice<SafeKey | null>({
                  label: "Which Safe",
                  value: view.safe,
                  options: [
                    { value: null, label: "Both Safes" },
                    ...SAFES.map(({ key, name }) => ({
                      value: key,
                      label: name,
                    })),
                  ],
                  onPick: (safe) => change({ safe }),
                }),
              }
            : undefined
        }
        items={lines}
        groups={byMonth(found).map(({ id, items }) => ({
          id,
          // short, for a phone to have room for it beside what it comes to
          label: formatMonth(id, "short"),
          icon: <CalendarIcon />,
          items,
          // of what is found: after a search for someone, what they were paid
          summary: isKnown(id) && flowOf(items),
        }))}
        isLoading={false}
        empty={
          isWhole ? (
            <ViewNote title="No transfer to show">
              What the Safes receive, pay and move shows here.
            </ViewNote>
          ) : (
            <ViewNote isAlert title="The transfers couldn’t be read">
              Refresh the page in a moment.
            </ViewNote>
          )
        }
        narrowed={
          // with nothing read, there is nothing to search
          lines.length > 0 && (isSearch || view.show || view.safe)
            ? {
                title: "Nothing matches",
                hint: isWhole
                  ? "Try other words, or look at every transfer of both Safes."
                  : "One of the Safes couldn’t be read, so it may be there. Refresh the page in a moment.",
                onClear: () => {
                  search("");
                  change({ show: null, safe: null });
                },
              }
            : undefined
        }
      >
        {(line) => <TransferRow line={line} />}
      </View>
      {since && (
        <p className="mt-4 text-xs text-subtle">
          Transfers before {formatUtcDay(since)} are not read here.
        </p>
      )}
    </>
  );
}

/** What entered the DAO and what left it, "$20,000 in, $9,978 out". Nothing for money that only moved inside it. */
function flowOf(lines: readonly TransferLine[]): string {
  const [flow] = monthlyFlows(lines.flatMap(({ transfers }) => transfers));
  if (!flow) return "";
  return [
    ...(flow.in > 0 ? [`${formatUsdWhole(flow.in)} in`] : []),
    ...(flow.out > 0 ? [`${formatUsdWhole(flow.out)} out`] : []),
  ].join(", ");
}

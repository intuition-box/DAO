import type { LineSignal } from "@intuition-box/core/dao/budget";

import { LOCALE } from "@/lib/locale";

export interface SignalAmountProps {
  signal: Pick<LineSignal, "share" | "usd">;
}

const usd = (amount: number) =>
  `$${amount.toLocaleString(LOCALE, { maximumFractionDigits: 0 })}`;

/** The part of the monthly budget a line's support asks for (glossary, Signal), in dollars and as a share of it. */
export function SignalAmount({ signal }: SignalAmountProps) {
  return (
    <span className="tabular-nums">
      <span className="text-contrast">{usd(signal.usd)}</span> a month,{" "}
      {Math.round(signal.share * 100)}%
      <span className="sr-only"> of the budget</span>
    </span>
  );
}

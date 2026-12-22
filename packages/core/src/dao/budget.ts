/**
 * The DAO's monthly budget as it is documented today, and what members'
 * stakes say it should be. The documented split is not on-chain: it comes
 * from Intuition Box's docs ("Monthly funding: $10,000 USD"), and the Safes'
 * signers apply it. Members' stakes on budget lines are a signal to them, not
 * an order.
 */
export const MONTHLY_BUDGET_USD = 10_000;

export interface DocumentedLine {
  key: string;
  name: string;
  usd: number;
  /** What the line pays for. */
  pays: string;
  /** Who decides how it is spent today. */
  decidedBy: string;
}

export const DOCUMENTED_SPLIT: DocumentedLine[] = [
  {
    key: "core",
    name: "Core contributors",
    usd: 6_000,
    pays: "The people who run Intuition Box full time.",
    decidedBy: "Set when the DAO was funded. No vote yet.",
  },
  {
    key: "builders",
    name: "Grants, bounties and missions",
    usd: 4_000,
    pays: "Builders’ missions, bounties, grants and rewards for work already done.",
    decidedBy:
      "The core contributors set each reward and review the work. Quest rewards are the part members already decide.",
  },
];

/** What a quest pays, and how often: the part of the budget members' votes decide today. */
export const QUEST_BUDGET = {
  perQuestUsd: 250,
  questsPerMonth: 4,
} as const;

export const questBudgetPerMonth = () =>
  QUEST_BUDGET.perQuestUsd * QUEST_BUDGET.questsPerMonth;

export interface LineSupport {
  id: string;
  /** Stake FOR and AGAINST the line, in the same unit. */
  for: number;
  against: number;
}

export interface LineSignal {
  id: string;
  /** FOR less AGAINST, never below zero. */
  net: number;
  /** The line's part of every line's net support, 0 to 1. */
  share: number;
  /** That part of the monthly budget, in USD, rounded to the dollar. */
  usd: number;
}

/**
 * The split members' stakes ask for: each line gets the part of the budget
 * that its net support (FOR less AGAINST) is of all lines' net support. A
 * line more opposed than backed gets nothing. With no net support anywhere,
 * every line is at zero: there is no signal to show.
 */
export function signalSplit(
  lines: LineSupport[],
  budgetUsd = MONTHLY_BUDGET_USD,
): LineSignal[] {
  const nets = lines.map((line) => Math.max(0, line.for - line.against));
  const total = nets.reduce((sum, net) => sum + net, 0);
  return lines.map((line, i) => {
    const share = total > 0 ? nets[i] / total : 0;
    return {
      id: line.id,
      net: nets[i],
      share,
      usd: Math.round(share * budgetUsd),
    };
  });
}

import { META } from "@intuition-box/core/quests/constants";

import { LOCALE } from "@/lib/locale";

import { adminMetaValue } from "./ontology";

/** "4000 USDC" → { amount: 4000, unit: "USDC" } */
export const parseAmount = (label?: string) => {
  if (!label) return null;
  const m = label.replace(/,/g, "").match(/^\s*([\d.]+)\s*(.*)$/);
  if (!m) return null;
  const amount = Number(m[1]);
  return Number.isFinite(amount) ? { amount, unit: m[2].trim() } : null;
};

/**
 * What the field of a reward keeps of what was typed or pasted. Rewards are
 * whole, so a comma or a space only groups the digits, and anything else, a
 * decimal point too, is null: "1,500" is never read as 1.5.
 */
export function cleanReward(typed: string): string | null {
  const amount = typed.replace(/[\s,]/g, "");
  return /^\d*$/.test(amount) ? amount : null;
}

export type QuestReward = NonNullable<ReturnType<typeof parseAmount>>;

/** A reward as one reads it, "1,500 USDC". */
export const formatReward = ({ amount, unit }: QuestReward): string =>
  `${amount.toLocaleString(LOCALE, { maximumFractionDigits: 2 })} ${unit}`;

/** The quest's total reward, from the admin's `total cash prize` claim; null when none is set. */
export const questReward = (
  meta: Parameters<typeof adminMetaValue>[0],
): QuestReward | null => parseAmount(adminMetaValue(meta, META.reward));

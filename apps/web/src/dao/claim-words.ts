import type { DaoClaimKind } from "@intuition-box/core/dao/claims";

import type { ClaimHint } from "@/voting/types";
import { VIEW_ID } from "@/voting/use-stake-several";

/** What the app says of the DAO's claims of one kind, and where it shows them. */
export interface ClaimWords {
  /** The page its view is on. */
  page: { href: string; label: string };
  /** What a claim says, and what FOR and AGAINST say of it. */
  hint: ClaimHint;
  /** On its own page, what one stakes on. */
  question: string;
  intro: string;
  /** The way to the others. */
  compare: { href: string; label: string };
  missing: string;
}

export const CLAIM_WORDS: Record<DaoClaimKind, ClaimWords> = {
  value: {
    page: { href: "/values", label: "Values" },
    hint: {
      noun: "value",
      stakes:
        "Staking FOR says Intuition Box should hold this value, AGAINST says it shouldn’t.",
    },
    question: "Should Intuition Box hold this value?",
    intro:
      "Stake FOR if you think so, AGAINST if not. The most supported values come first.",
    compare: { href: "/values", label: "See every value" },
    missing: "No value at this address",
  },
  budgetLine: {
    page: { href: "/budget", label: "Budget" },
    hint: {
      noun: "budget line",
      stakes:
        "Staking FOR says the budget should pay for this line, AGAINST says it shouldn’t.",
    },
    question: "Should the budget pay for it?",
    intro:
      "Stake FOR if you think so, AGAINST if not. A line’s part of the support is the part of the budget it asks for.",
    // the lines come last on the budget's page
    compare: { href: `/budget#${VIEW_ID}`, label: "See every line" },
    missing: "No budget line at this address",
  },
};

/** The page of one value or budget line, by its atom's term ID. */
export const claimHref = (kind: DaoClaimKind, id: string) =>
  `${CLAIM_WORDS[kind].page.href}/${id}`;

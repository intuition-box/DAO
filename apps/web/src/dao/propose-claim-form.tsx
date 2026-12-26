import { useState } from "react";

import {
  CLAIM_DESCRIPTION_MAX,
  CLAIM_NAME_MAX,
  claimDescriptionError,
  claimNameError,
  DAO_CLAIMS,
  DAO_LABEL,
  type DaoClaimKind,
} from "@intuition-box/core/dao/claims";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { Input } from "@waveso/ui/input";
import { Textarea } from "@waveso/ui/textarea";
import { formatEther } from "viem";

import { parseAmount } from "@/components/amount";
import { AmountInput } from "@/components/amount-input";
import type { Published } from "@/components/composer-context";
import {
  updateDraft,
  useComposerDraft,
  type DraftField,
} from "@/components/composer-draft";
import { ComposerForm } from "@/components/composer-form";
import { Field } from "@/components/forms";
import { useProtocolConfig } from "@/intuition/multivault";
import { LOCALE } from "@/lib/locale";

import { claimHref } from "./claim-words";
import { useProposeClaim } from "./dao-claims";

/** The draft's fields of each kind, which no other type fills. */
const FIELDS = {
  value: {
    name: "valueName",
    description: "valueDescription",
    stake: "valueStake",
  },
  budgetLine: {
    name: "lineName",
    description: "lineDescription",
    stake: "lineStake",
  },
} as const satisfies Record<
  DaoClaimKind,
  Record<"name" | "description" | "stake", DraftField>
>;

/** The FOR stake a proposal starts with. */
const DEFAULT_STAKE = "0.01";

const fmt = (wei: bigint) =>
  `${Number(formatEther(wei)).toLocaleString(LOCALE, { maximumFractionDigits: 6 })} ${INTUITION.currencySymbol}`;

/** The words of each form: what it asks, an example of a good answer, and what the notice says after. */
const WORDS: Record<
  DaoClaimKind,
  {
    nameLabel: string;
    namePlaceholder: string;
    descriptionHint: string;
    descriptionPlaceholder: string;
    proposed: string;
    action: string;
  }
> = {
  value: {
    nameLabel: "Value",
    namePlaceholder: "Open by default",
    descriptionHint:
      "What it means for intuition.box, and what it changes in how we work.",
    descriptionPlaceholder:
      "We publish what we decide and what we spend, so anyone can check it and build on it.",
    proposed: "Value proposed",
    action: "Open the value",
  },
  budgetLine: {
    nameLabel: "Budget line",
    namePlaceholder: "Community events",
    descriptionHint:
      "What the money pays for, and who would be paid. The amount comes from the support each line gets.",
    descriptionPlaceholder:
      "Meetups and workshops run by members, paid on a report of what happened.",
    proposed: "Budget line proposed",
    action: "Open the budget line",
  },
};

export interface ProposeClaimFormProps {
  kind: DaoClaimKind;
}

/**
 * Propose a value or a budget line: publishes (item, predicate, intuition.box)
 * and stakes FOR on it. Shown in the composer.
 */
export function ProposeClaimForm({ kind }: ProposeClaimFormProps) {
  const words = WORDS[kind];
  const { noun, predicates } = DAO_CLAIMS[kind];
  const propose = useProposeClaim(kind);
  const { data: config } = useProtocolConfig();
  const draft = useComposerDraft();
  const fields = FIELDS[kind];
  const name = draft[fields.name] ?? "";
  const description = draft[fields.description] ?? "";
  const amount = draft[fields.stake] ?? DEFAULT_STAKE;
  // a field's error shows once it was left, not while typing the first letter
  const [left, setLeft] = useState({ name: false, description: false });

  const nameError = claimNameError(name);
  const descriptionError = claimDescriptionError(description);
  const { wei: stake, problem } = parseAmount(amount);
  const minDeposit = config?.minDeposit ?? 0n;
  const stakeError =
    problem || (stake < minDeposit ? `At least ${fmt(minDeposit)}.` : "");
  const valid = !nameError && !descriptionError && !stakeError;

  const publish = async (): Promise<Published> => {
    const res = await propose({ name, description }, stake);
    // the next one starts with no error
    setLeft({ name: false, description: false });
    return {
      title: res.created ? words.proposed : "Stake added",
      description: `${name.trim()}, ${fmt(stake)} FOR`,
      href: claimHref(kind, res.itemId),
      action: words.action,
      hashes: [res.hash],
    };
  };

  return (
    <ComposerForm
      valid={valid}
      // the stake stays, for the next one of its kind
      fields={[fields.name, fields.description]}
      publish={publish}
      submitLabel="Propose and stake"
      claim={{
        subject: name.trim() || noun,
        subjectIsKind: !name.trim(),
        predicate: predicates[0],
        object: DAO_LABEL,
      }}
      plan={`Stakes ${stakeError ? "your amount" : fmt(stake)} FOR on this claim, in up to two wallet transactions, one for the ${noun} and one for the claim.`}
    >
      <p className="text-sm leading-relaxed text-muted">
        Anyone can then stake FOR or AGAINST it. If the same {noun} was already
        proposed with the same words, your stake is added to it.
      </p>
      <Field
        id={`${kind}-name`}
        label={words.nameLabel}
        hint={
          (left.name && nameError) ||
          `A few words, at most ${CLAIM_NAME_MAX} characters.`
        }
      >
        <Input
          id={`${kind}-name`}
          value={name}
          maxLength={CLAIM_NAME_MAX}
          placeholder={words.namePlaceholder}
          onChange={(e) => updateDraft({ [fields.name]: e.target.value })}
          onBlur={() => setLeft((was) => ({ ...was, name: true }))}
          aria-invalid={left.name && !!nameError}
        />
      </Field>
      <Field
        id={`${kind}-description`}
        label="What it means"
        hint={(left.description && descriptionError) || words.descriptionHint}
      >
        <Textarea
          id={`${kind}-description`}
          rows={4}
          value={description}
          maxLength={CLAIM_DESCRIPTION_MAX}
          placeholder={words.descriptionPlaceholder}
          onChange={(e) =>
            updateDraft({ [fields.description]: e.target.value })
          }
          onBlur={() => setLeft((was) => ({ ...was, description: true }))}
          aria-invalid={left.description && !!descriptionError}
        />
      </Field>
      <Field
        id={`${kind}-stake`}
        label={`Your FOR stake (${INTUITION.currencySymbol})`}
        hint={
          stakeError ||
          "Deposited on the FOR side of the claim. You can withdraw it later."
        }
      >
        <AmountInput
          id={`${kind}-stake`}
          className="max-w-48"
          value={amount}
          onValueChange={(next) => updateDraft({ [fields.stake]: next })}
          aria-invalid={!!stakeError}
        />
      </Field>
      {config && !stakeError && (
        <p className="text-sm text-muted">
          You pay{" "}
          <span className="text-contrast">
            {fmt(config.atomCost + config.tripleCost + stake)}
          </span>
          , with {fmt(config.atomCost)} to create the {noun}, the claim’s fee of{" "}
          {fmt(config.tripleCost)} and your stake. The first {noun} ever
          proposed also creates the words of the claim, {fmt(config.atomCost)}{" "}
          more for each.
        </p>
      )}
    </ComposerForm>
  );
}

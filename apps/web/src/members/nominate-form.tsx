import { INTUITION } from "@intuition-box/core/intuition/network";
import {
  MEMBER_ORGS,
  MEMBER_PREDICATES,
} from "@intuition-box/core/quests/constants";
import { formatEther, getAddress, isAddress } from "viem";

import { shortAddress, type AccountStatus } from "@/components/account";
import { AccountPicker } from "@/components/account-picker";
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
import { useAuth } from "@/lib/use-auth";
import { useMembershipClaims, useNominate } from "@/members/members";
import { useQuestMembers } from "@/quests/standings";

/** The draft's fields a nomination fills. The stake stays, for the next one. */
const FIELDS: DraftField[] = ["account"];

/** The FOR stake a nomination starts with. */
const DEFAULT_STAKE = "0.01";

const fmt = (wei: bigint) =>
  `${Number(formatEther(wei)).toLocaleString(LOCALE, { maximumFractionDigits: 6 })} ${INTUITION.currencySymbol}`;

/**
 * Nominate someone: publishes (account, is member of, intuition.box) and
 * stakes FOR on it, in one transaction. Shown in the composer.
 */
export function NominateForm() {
  const nominate = useNominate();
  const { data: config } = useProtocolConfig();
  const { address: userAddress } = useAuth();
  const { members } = useQuestMembers();
  const claims = useMembershipClaims(userAddress);
  const draft = useComposerDraft();
  const address = draft.account ?? "";
  const amount = draft.stake ?? DEFAULT_STAKE;

  // who the picker marks: a member, or someone already nominated
  const nominated = new Set<string>();
  for (const t of claims.data?.triples ?? []) {
    const data = t.subject?.data;
    if (data && isAddress(data)) nominated.add(getAddress(data));
  }
  const statusOf = (a: string): AccountStatus =>
    members.includes(a as `0x${string}`) // a checksummed address from the picker
      ? "member"
      : nominated.has(a)
        ? "nominated"
        : undefined;

  const trimmed = address.trim();
  const addressError =
    trimmed && !isAddress(trimmed)
      ? "Enter a wallet address, 0x followed by 40 characters."
      : "";
  const { wei: stake, problem } = parseAmount(amount);
  const minDeposit = config?.minDeposit ?? 0n;
  const stakeError =
    problem || (stake < minDeposit ? `At least ${fmt(minDeposit)}.` : "");
  const valid = isAddress(trimmed) && !stakeError;

  const publish = async (): Promise<Published> => {
    // the button only publishes valid fields; this says so to the types
    if (!isAddress(trimmed)) throw new Error("Enter an account.");
    const account = getAddress(trimmed);
    const res = await nominate(account, stake);
    return {
      title: res.created ? "Nominated" : "Stake added",
      description: `${shortAddress(account)}, ${fmt(stake)} FOR`,
      href: `/members/${account}`,
      action: "Open their page",
      hashes: [res.hash],
    };
  };

  return (
    <ComposerForm
      valid={valid}
      fields={FIELDS}
      publish={publish}
      submitLabel="Nominate and stake"
      claim={{
        subject: isAddress(trimmed)
          ? shortAddress(getAddress(trimmed))
          : "account",
        subjectIsKind: !isAddress(trimmed),
        predicate: MEMBER_PREDICATES[0],
        object: MEMBER_ORGS[0],
      }}
      plan={`Stakes ${stakeError ? "your amount" : fmt(stake)} FOR on this claim, created if it’s new. One wallet transaction, or two if their account isn’t on Intuition yet.`}
    >
      <p className="text-sm leading-relaxed text-muted">
        A nomination doesn’t make someone a member. An approver still has to
        back it. If they’re already nominated, your stake is added to their
        claim.
      </p>
      <Field
        id="nominee"
        label="Who"
        hint={
          addressError ||
          "Click to see people active in quests, or search any Intuition account."
        }
      >
        <AccountPicker
          id="nominee"
          value={address}
          onChange={(v) => updateDraft({ account: v })}
          statusOf={statusOf}
          invalid={!!addressError}
        />
      </Field>
      <Field
        id="nominee-stake"
        label={`Your FOR stake (${INTUITION.currencySymbol})`}
        hint={
          stakeError ||
          "Deposited on the FOR side of the claim. You can withdraw it later."
        }
      >
        <AmountInput
          id="nominee-stake"
          className="max-w-48"
          value={amount}
          onValueChange={(next) => updateDraft({ stake: next })}
          aria-invalid={!!stakeError}
        />
      </Field>
      {config && !stakeError && (
        <p className="text-sm text-muted">
          You pay{" "}
          <span className="text-contrast">
            {fmt(config.tripleCost + stake)}
          </span>{" "}
          if the claim is new (a creation fee of {fmt(config.tripleCost)} and
          your stake), or {fmt(stake)} if it exists, plus {fmt(config.atomCost)}{" "}
          if their account isn’t on Intuition yet.
        </p>
      )}
    </ComposerForm>
  );
}

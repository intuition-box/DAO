import { ROOT_AUTHORITY } from "@metamask/smart-accounts-kit";
import { isAddressEqual, type Address, type PublicClient } from "viem";

import { MANAGER_VERSIONS } from "../quests/resolution";
import {
  deriveDelegationAccount,
  type DelegationAccount,
} from "./delegation-account";
import {
  delegateLinkOf,
  isManagerLinkLive,
  managerLinkHash,
  type DelegateLink,
} from "./manager-link";
import type { QuestVoteEnforcerConfig } from "./quest-vote-enforcer";
import { delegationTypedData, type SignedDelegation } from "./signing";
import { deriveVotingAccount } from "./voting-account";

/**
 * The active delegation account of a wallet (ADR 0036): the DA its live
 * manager link names, DA v1 when it has none. Nothing is inferred from a DA's
 * signer set, which a thief holding the key can change.
 */

/** Where the candidate manager links of a wallet come from; this module does not know the publication format. */
export type ManagerLinkReader = {
  managerLinksOf(wallet: Address): Promise<SignedDelegation[]>;
};

export type ActiveManagerContext = {
  config: QuestVoteEnforcerConfig;
  /** `verifyTypedData` checks the wallet's signature: ECDSA for an EOA, ERC-1271/6492 for a contract wallet. */
  client: Pick<PublicClient, "readContract" | "verifyTypedData">;
  links: ManagerLinkReader;
};

/** A manager link checked to be the wallet's, signed by it, live, and naming one of its DAs v1..`MANAGER_VERSIONS`. */
export type LiveManagerLink = {
  manager: DelegationAccount;
  link: SignedDelegation;
  delegateLink: DelegateLink;
};

export type ActiveManager =
  | ({ kind: "linked" } & LiveManagerLink)
  /** No live manager link: the wallet has not onboarded, or disabled its link without signing a new one. */
  | { kind: "default"; manager: DelegationAccount }
  /** More than one distinct live manager link: no DA is picked (see `activeManager`). */
  | { kind: "ambiguous"; links: LiveManagerLink[] };

/**
 * The wallet's active DA. Each candidate link must pass `delegateLinkOf`
 * (the wallet's own, from its voting account, delegate = the DA its terms
 * name), name one of the wallet's DAs v1..`MANAGER_VERSIONS` (the bound the
 * resolution uses), carry the wallet's signature of its EIP-712 payload (ADR
 * 0036: only the wallet names its DA; an unsigned link would let anyone
 * steer it), and not be disabled on the DelegationAccount; the others are
 * ignored. The same link handed in twice counts once.
 *
 * Two or more distinct live links make the result `ambiguous`, whether they
 * name different DAs or the same DA (their `delegateLink`s differ, and
 * delegations name one of them, ADR 0039). The tie rule is an open question to
 * the user (step 4 plan, Q4): until it is settled, no link is picked.
 */
export async function activeManager(
  ctx: ActiveManagerContext,
  wallet: Address,
): Promise<ActiveManager> {
  const [candidates, managers] = await Promise.all([
    ctx.links.managerLinksOf(wallet),
    managersOf(ctx.config.chainId, wallet),
  ]);
  const checked = await Promise.all(
    candidates.map((link) => checkLink(ctx, wallet, managers, link)),
  );
  const live = new Map<string, LiveManagerLink>();
  for (const entry of checked)
    if (entry) live.set(entry.delegateLink.toLowerCase(), entry);
  const links = [...live.values()];
  if (links.length === 0) return { kind: "default", manager: managers[0] };
  if (links.length === 1) return { kind: "linked", ...links[0] };
  return { kind: "ambiguous", links };
}

/**
 * Every live link `wallet` signed from its voting account, whatever its
 * caveats (ADR 0197): what "revoke everything" disables. A candidate counts
 * when it is a delegation with no parent (`ROOT_AUTHORITY`) whose delegator
 * is the wallet's voting account, when it carries the wallet's signature and
 * when it is not disabled. Its terms, its enforcer and its delegate are not
 * read: a link signed for an earlier version of the app still lets its
 * delegate vote, and `activeManager` does not read it. Each comes back with
 * its hash recomputed here, and the same link handed in twice counts once.
 */
export async function liveLinksOf(
  ctx: ActiveManagerContext,
  wallet: Address,
): Promise<SignedDelegation[]> {
  const [candidates, votingAccount] = await Promise.all([
    ctx.links.managerLinksOf(wallet),
    deriveVotingAccount(ctx.config.chainId, wallet),
  ]);
  const checked = await Promise.all(
    candidates.map(async (candidate) => {
      if (
        candidate.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase() ||
        !isAddressEqual(candidate.delegator, votingAccount.address)
      )
        return null;
      // the hash recomputed, never the `hash` field the reader handed in
      const link = { ...candidate, hash: managerLinkHash(candidate) };
      const [signed, live] = await Promise.all([
        signedByWallet(ctx, wallet, link),
        isManagerLinkLive(ctx.client, link.hash),
      ]);
      return signed && live ? link : null;
    }),
  );
  // by hash once the signature is checked: an unsigned copy does not hide the signed one
  const live = new Map<string, SignedDelegation>();
  for (const link of checked) if (link) live.set(link.hash.toLowerCase(), link);
  return [...live.values()];
}

/** DAs v1..`MANAGER_VERSIONS` of the wallet, v1 first. */
function managersOf(
  chainId: number,
  wallet: Address,
): Promise<DelegationAccount[]> {
  return Promise.all(
    Array.from({ length: MANAGER_VERSIONS }, (_, i) =>
      deriveDelegationAccount(chainId, wallet, i + 1),
    ),
  );
}

async function checkLink(
  ctx: ActiveManagerContext,
  wallet: Address,
  managers: DelegationAccount[],
  link: SignedDelegation,
): Promise<LiveManagerLink | null> {
  const shape = await delegateLinkOf(ctx.config, wallet, link);
  if (!shape.ok) return null;
  const manager = managers.find((dm) =>
    isAddressEqual(dm.address, link.delegate),
  );
  if (!manager) return null;
  const [signed, live] = await Promise.all([
    signedByWallet(ctx, wallet, link),
    // the hash recomputed by `delegateLinkOf`, never the `hash` field the reader handed in
    isManagerLinkLive(ctx.client, shape.delegateLink),
  ]);
  if (!signed || !live) return null;
  return { manager, link, delegateLink: shape.delegateLink };
}

/** Whether `wallet` signed the link's payload on the DelegationManager's domain of this chain. */
async function signedByWallet(
  ctx: ActiveManagerContext,
  wallet: Address,
  link: SignedDelegation,
): Promise<boolean> {
  return (
    ctx.client
      .verifyTypedData({
        address: wallet,
        ...delegationTypedData(link, ctx.config.chainId),
        signature: link.signature,
      })
      // a malformed signature (an unsigned `0x`) is a refusal, like a wrong one
      .catch(() => false)
  );
}

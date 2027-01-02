import {
  ANY_BENEFICIARY,
  type Caveat,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  encodePacked,
  hexToBigInt,
  isAddressEqual,
  size,
  slice,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";

import { keepsOrNarrows, maxDepthFor } from "./delegation-domain";
import { FRAMEWORK } from "./framework";
import { managerLinkHash, type DelegateLink } from "./manager-link";
import {
  decodeEnforcerTerms,
  questVoteCaveat,
  type QuestVoteEnforcerConfig,
  type QuestVoteTerms,
} from "./quest-vote-enforcer";
import { freshSalt } from "./signing";

/**
 * Delegations and relays (spec/plan/delegation-account.md "Chains", ADRs
 * 0004, 0012, 0031, 0039).
 *
 * A delegation goes from the owner's delegation account to the delegate's
 * active one, below the owner's manager link (its `authority`); a relay from
 * a carrier's DA to the next DA, its parent's hash as authority. Every link
 * carries `QuestVoteEnforcer` with the 224-byte terms, the only ones the app
 * signs (ADR 0168): the owner's wallet, the domain, the cap per quest, no
 * manager, the hash of the delegate's manager link (zero while the delegate
 * has not onboarded), so the voice dies with that link (ADR 0039), the depth
 * `maxDepthFor` gives and a zero snapshot root (ADR 0159). The standard
 * `TimestampEnforcer` is its expiry: the app ends every delegation and relay
 * it signs a year after the signature (`delegationEndsAt`, ADR 0205), and a
 * link signed with none lasts until it is revoked. A redemption runs every
 * caveat of every link, so a relay can narrow what its parent allows, never
 * widen it.
 * Each link is signed by its delegator's browser key (`signDelegationWithKey`).
 */

/**
 * How long a delegation or a relay the app signs lasts: a year, in seconds
 * (ADR 0205).
 */
export const DELEGATION_LIFETIME = 365n * 86_400n;

/**
 * The second a delegation or a relay signed at `signedAt` ends, on the
 * chain's clock, as `TimestampEnforcer` reads it (ADR 0205).
 */
export const delegationEndsAt = (signedAt: bigint): bigint =>
  signedAt + DELEGATION_LIFETIME;

/** The framework's ANY_DELEGATE: whoever holds the signature could redeem it. */
const ANY_DELEGATE = ANY_BENEFICIARY;
/** `TimestampEnforcer` thresholds are uint128. */
const MAX_TIMESTAMP = 2n ** 128n - 1n;

function assertDelegate(delegate: Address, refused: Address[]): void {
  if (isAddressEqual(delegate, ANY_DELEGATE))
    throw new Error("A voice is never delegated to ANY_DELEGATE");
  if (isAddressEqual(delegate, zeroAddress))
    throw new Error("A voice is never delegated to the zero address");
  if (refused.some((a) => isAddressEqual(a, delegate))) {
    throw new Error(`A voice is not delegated back to ${delegate}`);
  }
}

/**
 * The standard `TimestampEnforcer` as an expiry: the delegation is valid
 * while `block.timestamp < expiresAt` (unix seconds), with no start bound.
 */
export function expiryCaveat(expiresAt: bigint): Caveat {
  if (expiresAt <= 0n || expiresAt > MAX_TIMESTAMP)
    throw new Error(`Not an expiry TimestampEnforcer takes: ${expiresAt}`);
  return {
    enforcer: FRAMEWORK.enforcers.timestamp,
    terms: encodePacked(["uint128", "uint128"], [0n, expiresAt]),
    args: "0x",
  };
}

/** The second before which `delegation` is valid, from its `TimestampEnforcer`; null without one. */
export function expiryOf(delegation: Delegation): bigint | null {
  const caveat = delegation.caveats.find((c) =>
    isAddressEqual(c.enforcer, FRAMEWORK.enforcers.timestamp),
  );
  if (!caveat || size(caveat.terms) !== 32) return null;
  const before = hexToBigInt(slice(caveat.terms, 16, 32));
  return before === 0n ? null : before;
}

/**
 * Whether `delegation` has ended at `now`: `TimestampEnforcer` allows it while
 * `now < expiresAt`, and one without an end never ends.
 */
export function hasEnded(delegation: Delegation, now: bigint): boolean {
  const end = expiryOf(delegation);
  return end !== null && now >= end;
}

/** The second after which `delegation` is valid (`TimestampEnforcer`'s first threshold); null without one. */
export function validAfterOf(delegation: Delegation): bigint | null {
  const caveat = delegation.caveats.find((c) =>
    isAddressEqual(c.enforcer, FRAMEWORK.enforcers.timestamp),
  );
  if (!caveat || size(caveat.terms) !== 32) return null;
  const after = hexToBigInt(slice(caveat.terms, 0, 16));
  return after === 0n ? null : after;
}

/**
 * The `QuestVoteEnforcer` terms a delegation or a relay signs (terms with no
 * manager, ADR 0039), or null when it carries none of this deployment,
 * carries a manager link's (a non-zero manager), or carries terms the
 * enforcer does not read (ADR 0196).
 */
export type DelegationTerms = QuestVoteTerms & { delegateLink: Hex };

export function delegationTerms(
  delegation: Delegation,
  config: QuestVoteEnforcerConfig,
): DelegationTerms | null {
  const caveat = delegation.caveats.find((c) =>
    isAddressEqual(c.enforcer, config.enforcer),
  );
  const terms = caveat ? decodeEnforcerTerms(caveat.terms) : null;
  if (terms?.kind === "linked" && isAddressEqual(terms.manager, zeroAddress)) {
    return {
      wallet: terms.wallet,
      domainId: terms.domainId,
      capPerQuest: terms.capPerQuest,
      delegateLink: terms.delegateLink,
    };
  }
  return null;
}

/**
 * The 224-byte terms with no manager and the delegate's link (ADR 0039), at
 * `maxDepth`, or the domain's depth by default (ADR 0159), on the live tree.
 */
function caveatsOf(
  config: QuestVoteEnforcerConfig,
  terms: QuestVoteTerms,
  delegateLink: DelegateLink | null,
  expiresAt: bigint | undefined,
  maxDepth: bigint | undefined,
): Caveat[] {
  const questVote = questVoteCaveat(config, {
    ...terms,
    manager: zeroAddress,
    delegateLink: delegateLink ?? zeroHash,
    maxDepth: maxDepth ?? maxDepthFor(config, terms.domainId),
    snapshotRoot: zeroHash,
  });
  return [
    questVote,
    ...(expiresAt === undefined ? [] : [expiryCaveat(expiresAt)]),
  ];
}

type ExpiryAndCap = {
  /** The most TRUST, in wei, one vote through it deposits on a quest. */
  capPerQuest: bigint;
  /**
   * Unix seconds: the app gives `delegationEndsAt` (ADR 0205). None signs no
   * expiry, as the follow keeps for a link that had none.
   */
  expiresAt?: bigint;
};

type Depth = {
  /** How many levels below its domain the link reaches: the domain's by default (`maxDepthFor`, ADR 0159), the old link's for the follow (ADR 0168). */
  maxDepth?: bigint;
};

/** A delegation from the owner's DA (spec/plan/delegation-account.md "Chains"). */
export type ManagerDelegationParams = ExpiryAndCap &
  Depth & {
    config: QuestVoteEnforcerConfig;
    /** The owner's live manager link: its DA is the delegator, its hash the authority. */
    managerLink: Delegation;
    /** The delegate's active delegation account (ADR 0036). */
    delegateManager: Address;
    /** The hash of the delegate's live manager link, from `delegateLinkOf`; null while the delegate has not onboarded (ADR 0039). */
    delegateLink: DelegateLink | null;
    /** The DAO, the quests collection (every quest) or one quest's atom (ADRs 0031, 0112). */
    domainId: Hex;
  };

/** The unsigned delegation: the owner's DA to the delegate's active DA, below the owner's manager link. */
export function buildDelegation(params: ManagerDelegationParams): Delegation {
  const {
    config,
    domainId,
    capPerQuest,
    expiresAt,
    managerLink,
    delegateManager,
    delegateLink,
    maxDepth,
  } = params;
  if (capPerQuest <= 0n)
    throw new Error("A delegation’s cap per quest is above zero");
  const caveat = managerLink.caveats.find((c) =>
    isAddressEqual(c.enforcer, config.enforcer),
  );
  const link = caveat ? decodeEnforcerTerms(caveat.terms) : null;
  if (
    link?.kind !== "manager-link" ||
    !isAddressEqual(managerLink.delegate, link.manager)
  ) {
    throw new Error("A delegation hangs below its owner’s manager link");
  }
  assertDelegate(delegateManager, [
    link.manager,
    link.wallet,
    managerLink.delegator,
  ]);
  return {
    delegate: delegateManager,
    delegator: link.manager,
    authority: managerLinkHash(managerLink),
    caveats: caveatsOf(
      config,
      { wallet: link.wallet, domainId, capPerQuest },
      delegateLink,
      expiresAt,
      maxDepth,
    ),
    salt: freshSalt(),
    signature: "0x",
  };
}

type RelayNarrowing = {
  config: QuestVoteEnforcerConfig;
  /** A delegation or a relay whose delegate is the carrier. */
  parent: Delegation;
  /** Defaults to the parent's; it may narrow, never widen (`keepsOrNarrows`, ADRs 0004, 0112). */
  domainId?: Hex;
  /** Defaults to the parent's; never above it. */
  capPerQuest?: bigint;
  /**
   * Unix seconds: the app gives `delegationEndsAt` (ADR 0205). None signs no
   * expiry, as the follow keeps for a link that had none.
   */
  expiresAt?: bigint;
};

/** A relay from a carrier's DA (spec/plan/delegation-account.md "Chains"). */
export type ManagerRelayParams = RelayNarrowing &
  Depth & {
    /** The carrier's DA, the parent's delegate. */
    carrierManager: Address;
    /** The next delegate's active DA (ADR 0036). */
    nextManager: Address;
    /** The hash of the next delegate's live manager link, from `delegateLinkOf`; null while it has not onboarded (ADR 0039). */
    delegateLink: DelegateLink | null;
  };

/**
 * The unsigned relay of the voice `parent` carries, from `carrierManager` to
 * `nextManager`. It keeps the owner's wallet; it may narrow the domain (the
 * DAO to the collection or one quest, the collection to one quest) and lower
 * the cap (ADRs 0004, 0112). A manager link is never relayed: the owner hands
 * a voice on with a delegation.
 */
export function buildRelay(params: ManagerRelayParams): Delegation {
  const {
    config,
    parent,
    domainId,
    capPerQuest,
    expiresAt,
    carrierManager: carrier,
    nextManager: next,
    delegateLink,
    maxDepth,
  } = params;
  if (!isAddressEqual(parent.delegate, carrier))
    throw new Error("The carrier is not the parent delegation’s delegate");
  const terms = delegationTerms(parent, config);
  if (!terms)
    throw new Error(
      "The parent carries no QuestVoteEnforcer delegation terms of this deployment",
    );
  if (isAddressEqual(parent.delegate, terms.wallet))
    throw new Error("A self-delegation is never relayed");
  assertDelegate(next, [carrier, terms.wallet]);

  const domain = domainId ?? terms.domainId;
  // Without a DAO level the text is kept as it is. Both texts keep "narrows the
  // collection", which packages/core/scripts/scenarios-testnet.ts and
  // scenarios-rules.fork.test.ts (beside this file) match; neither runs in CI,
  // so a new wording would break them unseen.
  if (!keepsOrNarrows(config, terms.domainId, domain))
    throw new Error(
      config.daoId === null
        ? "A relay keeps its parent’s domain or narrows the collection to one quest"
        : "A relay keeps its parent’s domain, narrows the DAO to the collection or one quest, or narrows the collection to one quest",
    );
  const cap = capPerQuest ?? terms.capPerQuest;
  if (cap <= 0n || cap > terms.capPerQuest)
    throw new Error("A relay’s cap is above zero and at most its parent’s");

  return {
    delegate: next,
    delegator: carrier,
    authority: getDelegationHashOffchain(parent),
    caveats: caveatsOf(
      config,
      { wallet: terms.wallet, domainId: domain, capPerQuest: cap },
      delegateLink,
      expiresAt,
      maxDepth,
    ),
    salt: freshSalt(),
    signature: "0x",
  };
}

import {
  ROOT_AUTHORITY,
  type Caveat,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  concatHex,
  encodeAbiParameters,
  encodePacked,
  getAbiItem,
  isAddressEqual,
  parseAbi,
  size,
  toFunctionSelector,
  zeroHash,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import type { DelegationAccount } from "./delegation-account";
import { maxDepthFor } from "./delegation-domain";
import { FRAMEWORK } from "./framework";
import {
  decodeEnforcerTerms,
  encodeTreeTerms,
  questVoteEnforcerAbi,
  TREE_TERMS_LENGTH,
  type ManagerLinkTerms,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { isTheContractsAnswer } from "./read-failure";
import { freshSalt, signDelegation, type SignedDelegation } from "./signing";
import { deriveVotingAccount } from "./voting-account";

/**
 * The manager link (spec/plan/delegation-account.md "Chains", ADR 0033): the
 * wallet's voting account to its delegation account, signed once by the wallet
 * through the voting account (ERC-1271). Its first caveat is
 * `QuestVoteEnforcer`, whose terms (ADR 0168) name the wallet, the domain, the
 * owner's total per quest and the DA, which is also the link's delegate. Three
 * of the Delegation Framework's follow (`frameworkCaveats`, ADR 0130). This
 * module is the only place a manager link is built; its hash is the
 * `authority` of the owner's delegations and the `delegateLink` of delegations
 * to this owner (ADR 0039).
 */

/** The hash of a delegate's full manager link, as `delegateLink` names it (ADR 0039). Made only by `delegateLinkOf`. */
export type DelegateLink = Hex & { readonly __brand: "DelegateLink" };

export type DelegateLinkResult =
  | { ok: true; delegateLink: DelegateLink }
  | {
      ok: false;
      reason:
        /** Not a root link whose first caveat is this deployment's `QuestVoteEnforcer` in the manager-link layout. */
        | "not-a-manager-link"
        /** Its caveats after `QuestVoteEnforcer` are not exactly `frameworkCaveats` for its wallet and the chain's MultiVault (ADR 0130). */
        | "framework-caveats"
        /** Its terms name another wallet than the delegate's. */
        | "wrong-wallet"
        /** Its delegator is not the wallet's voting account: the enforcer reverts `ManagerLinkNotFromVotingAccount`. */
        | "not-from-voting-account"
        /** Its delegate is not the DA its terms name. */
        | "delegate-not-manager";
    };

const delegationManagerAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);

/** The MultiVault methods a vote calls, from the ABI the vote encodes them with: `deposit`, then `depositBatch`. */
const VOTE_METHODS: readonly Hex[] = [
  toFunctionSelector(getAbiItem({ abi: multivaultV2Abi, name: "deposit" })),
  toFunctionSelector(
    getAbiItem({ abi: multivaultV2Abi, name: "depositBatch" }),
  ),
];
/** Both methods name their receiver first, in the word right after the selector. */
const RECEIVER_OFFSET = 4n;

/**
 * The caveats a manager link of `wallet` carries after `QuestVoteEnforcer`
 * (ADR 0130): `AllowedTargetsEnforcer` with the chain's MultiVault,
 * `AllowedMethodsEnforcer` with `deposit` and `depositBatch`,
 * `AllowedCalldataEnforcer` with the wallet as their receiver. The enforcer is
 * upgradeable (ADR 0110) and these are not: whatever its code, a chain under
 * the link only deposits on the MultiVault for the wallet. They take no args.
 */
export function frameworkCaveats(
  { multivault }: Pick<QuestVoteEnforcerConfig, "multivault">,
  wallet: Address,
): Caveat[] {
  return [
    {
      enforcer: FRAMEWORK.enforcers.allowedTargets,
      terms: encodePacked(["address"], [multivault]),
      args: "0x",
    },
    {
      enforcer: FRAMEWORK.enforcers.allowedMethods,
      terms: concatHex([...VOTE_METHODS]),
      args: "0x",
    },
    {
      enforcer: FRAMEWORK.enforcers.allowedCalldata,
      terms: encodeAbiParameters(
        [{ type: "uint256" }, { type: "address" }],
        [RECEIVER_OFFSET, wallet],
      ),
      args: "0x",
    },
  ];
}

/** Whether `caveats` are exactly `frameworkCaveats(config, wallet)`, in order. Args are not signed, so they are not compared. */
export function hasFrameworkCaveats(
  config: Pick<QuestVoteEnforcerConfig, "multivault">,
  wallet: Address,
  caveats: readonly Caveat[],
): boolean {
  const expected = frameworkCaveats(config, wallet);
  return (
    caveats.length === expected.length &&
    expected.every(
      ({ enforcer, terms }, i) =>
        isAddressEqual(caveats[i].enforcer, enforcer) &&
        caveats[i].terms.toLowerCase() === terms.toLowerCase(),
    )
  );
}

type ManagerTermsRead =
  | { ok: true; terms: ManagerLinkTerms }
  | { ok: false; reason: "not-a-manager-link" | "framework-caveats" };

/**
 * The terms of `link` when its caveats are a manager link's: this
 * deployment's `QuestVoteEnforcer` with the 224-byte manager-link terms on
 * the live tree, the only ones the app signs and accepts (ADR 0168), then
 * exactly the framework's three for the wallet those terms name (ADRs 0033,
 * 0130).
 */
function readManagerTerms(
  config: QuestVoteEnforcerConfig,
  link: Delegation,
): ManagerTermsRead {
  const [questVote, ...rest] = link.caveats;
  const terms =
    questVote &&
    isAddressEqual(questVote.enforcer, config.enforcer) &&
    size(questVote.terms) === TREE_TERMS_LENGTH
      ? decodeEnforcerTerms(questVote.terms)
      : null;
  if (terms?.kind !== "manager-link" || terms.snapshotRoot !== zeroHash)
    return { ok: false, reason: "not-a-manager-link" };
  if (!hasFrameworkCaveats(config, terms.wallet, rest))
    return { ok: false, reason: "framework-caveats" };
  return { ok: true, terms };
}

/**
 * The unsigned manager link of `wallet` to its DA `manager` (any version, ADR 0036). Its domain is
 * the DAO where the deployment has a DAO level, so the member’s own votes reach every domain, and
 * the collection where it has none (ADR 0152). Its terms are the 224-byte ones, the only ones the
 * app signs (ADR 0168), at the depth `maxDepthFor` gives, on the live tree (ADR 0159).
 */
export async function buildManagerLink({
  config,
  wallet,
  capPerQuest,
  manager,
  salt = freshSalt(),
}: {
  config: QuestVoteEnforcerConfig;
  wallet: Address;
  /** The owner's total per quest, in wei: it bounds each delegated execution through the link (ADR 0033). */
  capPerQuest: bigint;
  /** The wallet's DA, derived by `deriveDelegationAccount`. */
  manager: DelegationAccount;
  /** Fresh by default: `disableDelegation` blacklists a hash forever. */
  salt?: Hex;
}): Promise<Delegation> {
  if (!isAddressEqual(manager.wallet, wallet))
    throw new Error(
      `The delegation account ${manager.address} is not ${wallet}'s`,
    );
  if (capPerQuest <= 0n)
    throw new Error("A manager link’s cap per quest is above zero");
  const votingAccount = await deriveVotingAccount(config.chainId, wallet);
  const domainId = config.daoId ?? config.collectionId;
  return {
    delegate: manager.address,
    delegator: votingAccount.address,
    authority: ROOT_AUTHORITY,
    caveats: [
      {
        enforcer: config.enforcer,
        terms: encodeTreeTerms({
          wallet,
          domainId,
          capPerQuest,
          manager: manager.address,
          delegateLink: zeroHash,
          maxDepth: maxDepthFor(config, domainId),
          snapshotRoot: zeroHash,
        }),
        args: "0x",
      },
      ...frameworkCaveats(config, wallet),
    ],
    salt,
    signature: "0x",
  };
}

/** What a member reads when the manifest's enforcer cannot read the app's terms (ADR 0195). */
const TERMS_NOT_READ =
  "Delegation is not available on this network yet: your wallet can still vote";

/**
 * Refuses when the enforcer the manifest names cannot read the terms `link`
 * signs: an enforcer of another version, or an address with no contract (ADR
 * 0195). The wallet would otherwise sign, and pay to share, a link no vote
 * can use. Asked before anything is sent or signed. A node that fails says
 * nothing of the enforcer, so its error stands (`isTheContractsAnswer`).
 */
export async function requireReadableTerms(
  client: Pick<PublicClient, "readContract">,
  config: Pick<QuestVoteEnforcerConfig, "enforcer">,
  link: Delegation,
): Promise<void> {
  try {
    await client.readContract({
      address: config.enforcer,
      abi: questVoteEnforcerAbi,
      functionName: "getTermsInfo",
      args: [link.caveats[0].terms],
    });
  } catch (error) {
    if (!isTheContractsAnswer(error)) throw error;
    throw new Error(TERMS_NOT_READ, { cause: error });
  }
}

/** The link's EIP-712 hash on the DelegationAccount; the signature is not part of it. */
export function managerLinkHash(link: Delegation): Hex {
  return getDelegationHashOffchain(link);
}

/**
 * The wallet signs its manager link for `config`'s chain: the voting account,
 * a HybridDeleGator, accepts its owner's ECDSA signature of the payload
 * (ERC-1271). Only a manager link with its four caveats is signed (ADR 0130).
 */
export async function signManagerLink(
  wallet: WalletClient<Transport, Chain | undefined, Account>,
  link: Delegation,
  config: QuestVoteEnforcerConfig,
): Promise<SignedDelegation> {
  const read = readManagerTerms(config, link);
  if (!read.ok)
    throw new Error(
      read.reason === "framework-caveats"
        ? "A manager link carries the framework’s three caveats after QuestVoteEnforcer, for its wallet and this chain’s MultiVault"
        : "Only a manager link is signed here",
    );
  const { terms } = read;
  if (!isAddressEqual(terms.wallet, wallet.account.address)) {
    throw new Error(
      `The manager link of ${terms.wallet} is signed by that wallet, not ${wallet.account.address}`,
    );
  }
  return signDelegation(wallet, link, config.chainId);
}

/**
 * The `delegateLink` for delegations to `wallet` (ADR 0039): the hash of its
 * manager link, once the link is checked to be one the app accepts, its four
 * caveats included (ADR 0130). Whether the link is still live is the
 * caller's read (`isManagerLinkLive`).
 */
export async function delegateLinkOf(
  config: QuestVoteEnforcerConfig,
  wallet: Address,
  link: Delegation,
): Promise<DelegateLinkResult> {
  if (link.authority.toLowerCase() !== ROOT_AUTHORITY.toLowerCase())
    return { ok: false, reason: "not-a-manager-link" };
  const read = readManagerTerms(config, link);
  if (!read.ok) return { ok: false, reason: read.reason };
  const { terms } = read;
  if (!isAddressEqual(terms.wallet, wallet))
    return { ok: false, reason: "wrong-wallet" };
  const votingAccount = await deriveVotingAccount(config.chainId, wallet);
  if (!isAddressEqual(link.delegator, votingAccount.address))
    return { ok: false, reason: "not-from-voting-account" };
  if (!isAddressEqual(link.delegate, terms.manager))
    return { ok: false, reason: "delegate-not-manager" };
  return { ok: true, delegateLink: managerLinkHash(link) as DelegateLink }; // checked above: the hash of a full manager link
}

/** Whether the DelegationManager has not disabled the manager link `hash` (ADR 0036: the live link names the active DA). */
export async function isManagerLinkLive(
  client: Pick<PublicClient, "readContract">,
  hash: Hex,
): Promise<boolean> {
  const disabled = await client.readContract({
    address: FRAMEWORK.delegationManager,
    abi: delegationManagerAbi,
    functionName: "disabledDelegations",
    args: [hash],
  });
  return !disabled;
}

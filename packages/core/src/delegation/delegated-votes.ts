import {
  getAddress,
  isAddressEqual,
  parseEventLogs,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { FRAMEWORK } from "./framework";
import {
  creditedRedeemer,
  walletOfManager,
  type ManagerOf,
} from "./manager-attribution";
import { REDEEMED_DELEGATION } from "./redeemed-votes";

/**
 * Who a vote paid by a voting account belongs to and who cast it (ADR 0020,
 * spec/plan/delegation-account.md "Reading and attribution"). For such a
 * deposit the indexer's `signals.account_id` and `deposit.sender_id` are the
 * owner's voting account and `deposit.receiver_id` is the owner's wallet. The
 * transaction is sent by a browser key, so its sender names no one: the
 * redeemer is the DA in the DelegationManager's `RedeemedDelegation` log, and
 * the wallet behind it is the delegate. When that DA is the owner's own, the
 * deposit is the owner's own vote through its manager link (ADR 0033).
 */

type Account = { id: string; label: string; image: string | null };

/** The part of an indexer `signals` row this module reads. */
export type DelegatedSignal = {
  transaction_hash: string;
  account: Account | null;
  deposit: {
    sender_id: string;
    receiver_id: string;
    receiver: Account | null;
  } | null;
};

/** The account a signal reads as: the receiver wallet for a voting-account deposit, else the signal's own account. */
export function signalAccount(signal: DelegatedSignal): Account | null {
  if (!paidByVotingAccount(signal.deposit)) return signal.account;
  return (
    signal.deposit.receiver ?? {
      id: signal.deposit.receiver_id,
      label: "",
      image: null,
    }
  );
}

// ------------------------------------------------------------------ through the delegation account

/** One `RedeemedDelegation` log: the chain's root (a voting account) and the DA that redeemed it. */
export type Redemption = {
  txHash: Hex;
  rootDelegator: Address;
  redeemer: Address;
};

/** How a signal was cast: from the wallet, by the owner through its own DA, or by a delegate. */
export type SignalCast =
  | { kind: "direct" }
  | { kind: "own" }
  /** `delegate` is the wallet behind the redeeming DA, the DA itself when no candidate owns it, null when unread */
  | { kind: "delegated"; delegate: Address | null };

const paidByVotingAccount = (
  deposit: DelegatedSignal["deposit"],
): deposit is NonNullable<DelegatedSignal["deposit"]> =>
  !!deposit &&
  deposit.sender_id.toLowerCase() !== deposit.receiver_id.toLowerCase();

/** Each transaction of a deposit paid for its receiver, once and lowercase: the receipts to read. */
export function votingAccountTxHashes(
  signals: readonly DelegatedSignal[],
): Hex[] {
  const hashes = new Set<Hex>();
  for (const s of signals)
    if (paidByVotingAccount(s.deposit))
      hashes.add(s.transaction_hash.toLowerCase() as Hex); // the indexer's hash is 0x-hex
  return [...hashes];
}

/** Each receiver of such a deposit once: the candidate wallets whose DAs tell an own vote apart. */
export function ownerWallets(signals: readonly DelegatedSignal[]): Address[] {
  const wallets = new Map<string, Address>();
  for (const s of signals) {
    if (!paidByVotingAccount(s.deposit)) continue;
    const wallet = getAddress(s.deposit.receiver_id);
    wallets.set(wallet.toLowerCase(), wallet);
  }
  return [...wallets.values()];
}

/**
 * Transaction hash (lowercase) → its `RedeemedDelegation` logs from the
 * canonical DelegationManager. One receipt per hash, folded into one JSON-RPC
 * batch by the delegation client; the transaction's sender is never read. A
 * failed read leaves its hash out.
 */
export async function readRedemptions(
  client: Pick<PublicClient, "getTransactionReceipt">,
  hashes: readonly Hex[],
): Promise<Record<string, Redemption[]>> {
  const settled = await Promise.allSettled(
    hashes.map((hash) => client.getTransactionReceipt({ hash })),
  );
  const redemptions: Record<string, Redemption[]> = {};
  settled.forEach((result, i) => {
    if (result.status !== "fulfilled") return;
    const txHash = hashes[i].toLowerCase() as Hex; // lowercasing keeps it hex
    // anyone can emit this event under their own address: only the canonical manager's counts
    const logs = result.value.logs.filter((log) =>
      isAddressEqual(log.address, FRAMEWORK.delegationManager),
    );
    redemptions[txHash] = parseEventLogs({
      abi: [REDEEMED_DELEGATION],
      logs,
    }).map((log) => ({
      txHash,
      rootDelegator: getAddress(log.args.rootDelegator),
      redeemer: getAddress(log.args.redeemer),
    }));
  });
  return redemptions;
}

/**
 * How `signal` was cast, from its transaction's redemptions (undefined while
 * unread) and the DAs of candidate wallets. A redemption rooted at the paying
 * voting account by a DA of another wallet makes it delegated, as in the
 * resolution's `matchDelegatedCasts`; one by the receiver's own DA only makes
 * it the receiver's own vote.
 */
export function signalCast(
  signal: Pick<DelegatedSignal, "deposit">,
  redemptions: readonly Redemption[] | undefined,
  managers: readonly ManagerOf[],
): SignalCast {
  const deposit = signal.deposit;
  if (!paidByVotingAccount(deposit)) return { kind: "direct" };
  const rooted = (redemptions ?? []).filter(
    (r) => r.rootDelegator.toLowerCase() === deposit.sender_id.toLowerCase(),
  );
  const byOthers = rooted.filter(
    (r) =>
      walletOfManager(managers, r.redeemer)?.toLowerCase() !==
      deposit.receiver_id.toLowerCase(),
  );
  if (rooted.length > 0 && byOthers.length === 0) return { kind: "own" };
  return {
    kind: "delegated",
    delegate:
      byOthers.length > 0
        ? creditedRedeemer(managers, byOthers[0].redeemer)
        : null,
  };
}

/** A vote a delegate cast for the signal's receiver; false for the receiver's own vote through its DA. */
export function isDelegatedVote(
  signal: Pick<DelegatedSignal, "deposit">,
  redemptions: readonly Redemption[] | undefined,
  managers: readonly ManagerOf[],
): boolean {
  return signalCast(signal, redemptions, managers).kind === "delegated";
}

/** Transaction hash (lowercase) → the delegate of its delegated votes: the feed's "cast by" (ADR 0025). */
export function castByOf(
  signals: readonly DelegatedSignal[],
  redemptions: Readonly<Record<string, readonly Redemption[]>>,
  managers: readonly ManagerOf[],
): Record<string, Address> {
  const castBy: Record<string, Address> = {};
  for (const s of signals) {
    const tx = s.transaction_hash.toLowerCase();
    const cast = signalCast(s, redemptions[tx], managers);
    if (cast.kind === "delegated" && cast.delegate && !castBy[tx])
      castBy[tx] = cast.delegate;
  }
  return castBy;
}

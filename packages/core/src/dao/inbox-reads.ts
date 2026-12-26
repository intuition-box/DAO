import { getAddress, isAddress, type Address, type PublicClient } from "viem";
import { z } from "zod";

import {
  readRedemptions,
  signalCast,
  votingAccountTxHashes,
} from "../delegation/delegated-votes";
import { deriveManagers } from "../delegation/manager-attribution";
import { PAGE_SIZE, readAllPages } from "../intuition/pages";
import type { GraphqlRequest } from "../quests/schedule";
import type { KnownClaim } from "./activity";
import {
  INBOX_DAYS,
  type Approval,
  type CastVote,
  type Holding,
  type OthersStake,
  type Side,
} from "./inbox";

/**
 * What the inbox is told from (ADR 0179), besides the quests and the voices:
 * the stakes on the claims members decide something on. Everything is asked
 * for by the claims' term IDs, each kind of row on its own and side by side.
 * One request for all of them, or a filter through the claims, takes the
 * indexer up to half a minute on mainnet (2026-12-25).
 */

/** What the inbox is told from. */
export interface InboxReads {
  held: Holding[];
  stakes: OthersStake[];
  approvals: Approval[];
  casts: CastVote[];
}

export interface InboxSource {
  gql: GraphqlRequest;
  /** Where delegates vote; null on a network without `QuestVoteEnforcer`. */
  chain: {
    id: number;
    client: Pick<PublicClient, "getTransactionReceipt">;
  } | null;
  /** MultiVault's default curve: the stakes the app counts. */
  curveId: string;
  admins: readonly Address[];
  /** Every claim members decide something on, from `readItemClaims`. */
  claims: readonly KnownClaim[];
  now: Date;
}

/** One kind of row the inbox needs, on the claims it is asked for. */
interface Question<T extends { term_id: string; created_at: string }> {
  query: string;
  row: z.ZodType<T>;
  /** How many rows the indexer returns at once, from `PAGE_SIZE`. */
  size: number;
  keyOf: (row: T) => string;
}

const ROW = z.object({ term_id: z.string(), created_at: z.string() });

/** What the visitor holds. */
const HELD: Question<z.infer<typeof ROW>> = {
  row: ROW,
  size: PAGE_SIZE.positions,
  keyOf: (held) => held.term_id,
  query: /* GraphQL */ `
    query InboxHeld(
      $me: String!
      $curveId: numeric!
      $terms: [String!]!
      $limit: Int!
      $offset: Int!
    ) {
      rows: positions(
        where: {
          account_id: { _eq: $me }
          curve_id: { _eq: $curveId }
          shares: { _gt: "0" }
          term_id: { _in: $terms }
        }
        order_by: [{ term_id: asc }]
        limit: $limit
        offset: $offset
      ) {
        term_id
        created_at
      }
    }
  `,
};

const STAKE = ROW.extend({
  id: z.string(),
  account_id: z.string(),
  redemption_id: z.string().nullable(),
  deposit: z.object({ receiver_id: z.string() }).nullable(),
});
/** What others staked, or took back. */
const STAKES: Question<z.infer<typeof STAKE>> = {
  row: STAKE,
  size: PAGE_SIZE.signals,
  keyOf: (stake) => stake.id,
  query: /* GraphQL */ `
    query InboxStakes(
      $me: String!
      $curveId: numeric!
      $terms: [String!]!
      $since: timestamptz!
      $limit: Int!
      $offset: Int!
    ) {
      rows: signals(
        where: {
          account_id: { _neq: $me }
          curve_id: { _eq: $curveId }
          term_id: { _in: $terms }
          created_at: { _gte: $since }
        }
        order_by: [{ created_at: desc }, { id: desc }]
        limit: $limit
        offset: $offset
      ) {
        id
        term_id
        created_at
        account_id
        redemption_id
        deposit {
          receiver_id
        }
      }
    }
  `,
};

const APPROVAL = ROW.extend({ account_id: z.string() });
/** What the admins hold. */
const APPROVALS: Question<z.infer<typeof APPROVAL>> = {
  row: APPROVAL,
  size: PAGE_SIZE.positions,
  keyOf: (approval) => `${approval.term_id}:${approval.account_id}`,
  query: /* GraphQL */ `
    query InboxApprovals(
      $admins: [String!]!
      $curveId: numeric!
      $terms: [String!]!
      $limit: Int!
      $offset: Int!
    ) {
      rows: positions(
        where: {
          account_id: { _in: $admins }
          curve_id: { _eq: $curveId }
          shares: { _gt: "0" }
          term_id: { _in: $terms }
        }
        order_by: [{ created_at: asc }, { term_id: asc }, { account_id: asc }]
        limit: $limit
        offset: $offset
      ) {
        term_id
        created_at
        account_id
      }
    }
  `,
};

const DEPOSIT = ROW.extend({
  id: z.string(),
  transaction_hash: z.string(),
  sender_id: z.string(),
  receiver_id: z.string(),
});
/** What someone else's account paid for the visitor. */
const PAID_FOR_ME: Question<z.infer<typeof DEPOSIT>> = {
  row: DEPOSIT,
  size: PAGE_SIZE.deposits,
  keyOf: (deposit) => deposit.id,
  query: /* GraphQL */ `
    query InboxCasts(
      $me: String!
      $curveId: numeric!
      $terms: [String!]!
      $since: timestamptz!
      $limit: Int!
      $offset: Int!
    ) {
      rows: deposits(
        where: {
          receiver_id: { _eq: $me }
          sender_id: { _neq: $me }
          curve_id: { _eq: $curveId }
          term_id: { _in: $terms }
          created_at: { _gte: $since }
        }
        order_by: [{ created_at: desc }, { id: desc }]
        limit: $limit
        offset: $offset
      ) {
        id
        term_id
        created_at
        transaction_hash
        sender_id
        receiver_id
      }
    }
  `,
};

const DAY = 86_400_000;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const termsOf = (claims: readonly KnownClaim[]) =>
  claims.flatMap(({ id, counterId }) => [id, counterId]);

/** What the inbox of `wallet` is told from. */
export async function readInbox(
  wallet: Address,
  { gql, chain, curveId, admins, claims, now }: InboxSource,
): Promise<InboxReads> {
  // the indexer's account ids are checksummed
  const me = getAddress(wallet);
  const since = new Date(now.getTime() - INBOX_DAYS * DAY).toISOString();
  const sides = new Map(
    claims.flatMap(
      (claim): Array<[string, { claim: KnownClaim; side: Side }]> => [
        [claim.id, { claim, side: "for" }],
        [claim.counterId, { claim, side: "against" }],
      ],
    ),
  );
  const memberships = claims.filter(({ kind }) => kind === "member");
  const own = claims.filter(
    ({ kind, creator, subject }) =>
      same(creator, me) ||
      (kind === "member" && !!subject.data && same(subject.data, me)),
  );

  /** The rows that answer a question on some claims, with the claim and the side of each. */
  const ask = async <T extends { term_id: string; created_at: string }>(
    { query, row, size, keyOf }: Question<T>,
    on: readonly KnownClaim[],
    variables: Record<string, unknown>,
  ) => {
    if (on.length === 0) return [];
    const page = z.object({ rows: z.array(row) });
    const rows = await readAllPages(
      gql,
      query,
      { ...variables, curveId, terms: termsOf(on) },
      { size, parse: (data) => page.parse(data).rows, keyOf },
    );
    return rows.flatMap((found) => {
      const known = sides.get(found.term_id);
      return known
        ? [{ ...known, row: found, at: new Date(found.created_at) }]
        : [];
    });
  };

  const [held, stakes, approvals, deposits] = await Promise.all([
    ask(HELD, claims, { me }),
    ask(STAKES, own, { me, since }),
    ask(APPROVALS, memberships, { admins }),
    // no delegate votes where there is no enforcer: whoever paid there is no delegate
    ask(
      PAID_FOR_ME,
      chain ? claims.filter(({ kind }) => kind === "entry") : [],
      { me, since },
    ),
  ]);

  return {
    held: held.map(({ claim, side, at }) => ({
      claimId: claim.id,
      side,
      since: at,
    })),
    stakes: stakes.flatMap(({ claim, side, at, row: stake }) => {
      // what a delegate cast is its owner's stake, and the visitor's own is no news
      const by = stake.deposit?.receiver_id ?? stake.account_id;
      return same(by, me)
        ? []
        : [
            {
              claimId: claim.id,
              side,
              by,
              at,
              isWithdrawal: stake.redemption_id !== null,
            },
          ];
    }),
    approvals: approvals.flatMap(
      ({ claim, side, at, row: { account_id: by } }) =>
        side === "for" ? [{ claimId: claim.id, by, at }] : [],
    ),
    casts: chain
      ? await castsOf(deposits, { chain, people: [me, ...peopleOf(claims)] })
      : [],
  };
}

/** Everyone the claims name: who made them, and who the memberships are about. */
const peopleOf = (claims: readonly KnownClaim[]): string[] =>
  claims.flatMap(({ kind, creator, subject }) =>
    kind === "member" && subject.data ? [creator, subject.data] : [creator],
  );

/**
 * The votes a delegate cast, among the deposits a voting account paid. The
 * visitor's own, signed by their browser key, are paid the same way, and
 * someone else's account may pay too: only the delegation's log on the chain
 * tells (ADR 0033). A vote whose log can't be read is left out until it can.
 */
async function castsOf(
  deposits: ReadonlyArray<{
    claim: KnownClaim;
    at: Date;
    row: z.infer<typeof DEPOSIT>;
  }>,
  {
    chain,
    people,
  }: { chain: NonNullable<InboxSource["chain"]>; people: readonly string[] },
): Promise<CastVote[]> {
  if (deposits.length === 0) return [];
  const wallets = [
    ...new Set(
      people.filter((a) => isAddress(a)).map((address) => getAddress(address)),
    ),
  ];
  const signals = deposits.map(({ row: deposit }) => ({
    transaction_hash: deposit.transaction_hash,
    account: null,
    deposit: { ...deposit, receiver: null },
  }));
  const [redemptions, managers] = await Promise.all([
    readRedemptions(chain.client, votingAccountTxHashes(signals)),
    deriveManagers(chain.id, wallets),
  ]);
  return deposits.flatMap(({ claim, at }, i) => {
    const signal = signals[i];
    const cast = signalCast(
      signal,
      redemptions[signal.transaction_hash.toLowerCase()],
      managers,
    );
    if (cast.kind !== "delegated" || !cast.delegate) return [];
    const { delegate } = cast;
    return [
      {
        questId: claim.objectId,
        // an account nobody here is known to own is no name for a person
        delegate: wallets.some((wallet) => same(wallet, delegate))
          ? delegate
          : null,
        at,
      },
    ];
  });
}

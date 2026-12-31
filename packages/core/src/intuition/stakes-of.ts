import { z } from "zod";

import type { GraphqlRequest } from "../quests/schedule";

/** What someone staked on, anywhere on Intuition. */
export interface NetworkStake {
  id: string;
  /** Who, by address, and the name and profile image the indexer has for them. */
  account: string;
  label: string | null;
  image: string | null;
  at: string;
  /** In wei. Below zero, they took it back. */
  amount: bigint;
  /** An atom's name, or the three names of a claim. */
  what: { atom: string } | { claim: [string, string, string] };
  /** On a claim, whether they stand against it. */
  isAgainst: boolean;
}

/** Someone's latest stake, and how many they made in a row. */
export interface LatestStake extends NetworkStake {
  /** Stakes among the ones read, this one included. */
  count: number;
}

const FIELDS = /* GraphQL */ `
  id
  created_at
  delta
  account {
    id
    label
    image
    cached_image {
      safe
    }
  }
  term {
    type
    atom {
      label
    }
    triple {
      subject {
        label
      }
      predicate {
        label
      }
      object {
        label
      }
    }
  }
`;

const label = z.object({ label: z.string().nullable() }).nullable();
const signalSchema = z.object({
  id: z.string(),
  created_at: z.string(),
  delta: z.string(),
  account: z
    .object({
      id: z.string(),
      label: z.string().nullable(),
      image: z.string().nullable(),
      cached_image: z.object({ safe: z.boolean().nullable() }).nullable(),
    })
    .nullable(),
  term: z
    .object({
      type: z.string(),
      atom: label,
      triple: z
        .object({ subject: label, predicate: label, object: label })
        .nullable(),
    })
    .nullable(),
});
const signalsSchema = z.object({ signals: z.array(signalSchema) });

const UNNAMED = "something unnamed";

const stakeOf = (signal: z.infer<typeof signalSchema>): NetworkStake[] => {
  const { id, account, created_at, delta, term } = signal;
  if (!account || !term) return [];
  const { atom, triple } = term;
  return [
    {
      id,
      account: account.id,
      label: account.label,
      image: account.cached_image?.safe === false ? null : account.image,
      at: created_at,
      amount: BigInt(delta),
      what: triple
        ? {
            claim: [
              triple.subject?.label ?? UNNAMED,
              triple.predicate?.label ?? UNNAMED,
              triple.object?.label ?? UNNAMED,
            ],
          }
        : { atom: atom?.label ?? UNNAMED },
      isAgainst: term.type === "CounterTriple",
    },
  ];
};

/** Newest first, breaking equal-block ties by signal id descending. */
const byNewest = (a: NetworkStake, b: NetworkStake) =>
  b.at.localeCompare(a.at) || b.id.localeCompare(a.id);

/** The latest stake of each account among `stakes`, the newest first. */
export function latestByAccount(
  stakes: readonly NetworkStake[],
): LatestStake[] {
  const latest = new Map<string, LatestStake>();
  for (const stake of [...stakes].sort(byNewest)) {
    const known = latest.get(stake.account);
    if (known) known.count++;
    else latest.set(stake.account, { ...stake, count: 1 });
  }
  return [...latest.values()];
}

const DAY = 24 * 60 * 60 * 1000;
/** How far back a latest stake is looked for. The indexer takes long over all there ever was, or gives up. */
const RECENT = 90 * DAY;
/** The moment `ms` before `now`, as the indexer reads it. */
const before = (now: Date, ms: number) =>
  new Date(now.getTime() - ms).toISOString();

export interface RecentOptions {
  now: Date;
  /** How many stakes at most. */
  limit: number;
}

const STAKES_OF = /* GraphQL */ `
  query StakesOf($accounts: [String!]!, $since: timestamptz!, $limit: Int!) {
    signals(
      where: {
        account_id: { _in: $accounts }
        created_at: { _gte: $since }
      }
      order_by: [{ created_at: desc }, { id: desc }]
      limit: $limit
    ) {
      ${FIELDS}
    }
  }
`;

const LATEST_STAKES = /* GraphQL */ `
  query LatestStakes($since: timestamptz!, $limit: Int!) {
    signals(
      where: { created_at: { _gte: $since } }
      order_by: [{ created_at: desc }, { id: desc }]
      limit: $limit
    ) {
      ${FIELDS}
    }
  }
`;

const WEEK = 7 * DAY;
/** More people than the sky has room for. */
const MOST_ACTIVE = 120;

const ACTIVE_ACCOUNTS = /* GraphQL */ `
  query ActiveAccounts($since: timestamptz!, $limit: Int!) {
    signals(
      where: { created_at: { _gte: $since } }
      distinct_on: account_id
      order_by: [{ account_id: asc }, { created_at: desc }, { id: desc }]
      limit: $limit
    ) {
      ${FIELDS}
    }
  }
`;

/** Everyone who staked in the last seven days, each by their latest stake, the newest first. */
export async function readActiveAccounts(
  gql: GraphqlRequest,
  now: Date,
): Promise<NetworkStake[]> {
  const { signals } = signalsSchema.parse(
    await gql(ACTIVE_ACCOUNTS, {
      since: before(now, WEEK),
      limit: MOST_ACTIVE,
    }),
  );
  return signals.flatMap(stakeOf).sort(byNewest);
}

/** What some accounts staked on lately, anywhere on Intuition, the newest first. */
export async function readStakesOf(
  gql: GraphqlRequest,
  accounts: readonly string[],
  { now, limit }: RecentOptions,
): Promise<NetworkStake[]> {
  if (accounts.length === 0) return [];
  const { signals } = signalsSchema.parse(
    await gql(STAKES_OF, {
      accounts: [...accounts],
      since: before(now, RECENT),
      limit,
    }),
  );
  return signals.flatMap(stakeOf);
}

/** What anyone staked on last, anywhere on Intuition, the newest first. */
export async function readLatestStakes(
  gql: GraphqlRequest,
  { now, limit }: RecentOptions,
): Promise<NetworkStake[]> {
  const { signals } = signalsSchema.parse(
    await gql(LATEST_STAKES, { since: before(now, RECENT), limit }),
  );
  return signals.flatMap(stakeOf);
}

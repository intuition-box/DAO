import { encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { z } from "zod";

import { multivaultV2Abi } from "../intuition/abi";
import type { GraphqlRequest } from "../quests/schedule";
import {
  ACCOUNT_PREDICATE_LABELS,
  type AccountPredicates,
} from "./quest-vote-enforcer";

/**
 * What `QuestVoteEnforcer`'s deployment reads from the graph (ADR 0127): the
 * DAO level, the triple `(DAO, of, intuition.box)` (ADR 0112), the quests'
 * place under it and each scheduled quest's (ADR 0134), and the two predicates
 * the publisher links accounts with.
 */

/**
 * The atoms the DAO triple joins, by term id on each network: labels are
 * shared by duplicates, so an id that must stay final is never looked up by
 * its label. Read on chain on 2026-12-22, data recomputed to the id (ADR 0127).
 */
export const ENFORCER_GRAPH_ATOMS = {
  13579: {
    dao: "0x5dc027fe54ecf0c80c68c69ee2875d8cde2fbd969387845a516016b2784b4b52",
    organization:
      "0x76e66fa5096a3217fef9a4835d3952adc0d51552d3c82b301a5956563d6b7783",
    // The collection the testnet enforcer already reads (ADR 0008).
    quests:
      "0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659",
  },
  1155: {
    dao: "0x5dc027fe54ecf0c80c68c69ee2875d8cde2fbd969387845a516016b2784b4b52",
    organization:
      "0x2cf7041d688c5c89d3a3771388d500214ba46c74e91d45f1c40081693ff8f34c",
    // `Intuition.box Quest`, read on chain on 2026-12-22 (ADR 0123).
    quests:
      "0x70e9055f0120aafbcea9d002f814de8b2bfdd45440a7b1c4497e8f0d39cb9f6c",
  },
} as const satisfies Record<
  number,
  { dao: Hex; organization: Hex; quests: Hex }
>;

export type EnforcerGraphChain = keyof typeof ENFORCER_GRAPH_ATOMS;

/** A Thing as the network's `pinThing` takes it: every field, `""` when empty. */
export interface PinnedThing {
  name: string;
  description: string;
  image: string;
  url: string;
}

/**
 * The predicates, found by their label as the Intuition skill finds a
 * predicate, or pinned as these Things. `has voting account` keeps the fields
 * it was pinned with on 13579, so mainnet gets the same atom; 13579's
 * `has delegation manager` is `has delegation account` on 1155 (ADR 0148).
 */
export const ENFORCER_GRAPH_PREDICATES = {
  of: {
    name: "of",
    description: "Links a thing to the one it belongs to.",
    image: "",
    url: "",
  },
  isDomainOf: {
    name: "is domain of",
    description: "Links a domain to the thing it belongs to.",
    image: "",
    url: "",
  },
  isSubdomainOf: {
    name: "is subdomain of",
    description: "Links a domain to the domain it sits in.",
    image: "",
    url: "",
  },
  hasVotingAccountId: {
    name: ACCOUNT_PREDICATE_LABELS.hasVotingAccountId,
    description:
      "Links a wallet to the Quest voting account that holds its delegation budget.",
    image: "",
    url: "",
  },
  hasDelegationManagerId: {
    name: ACCOUNT_PREDICATE_LABELS.hasDelegationManagerId,
    description:
      "Links a wallet to its signed manager link, which names its Quest delegation account.",
    image: "",
    url: "",
  },
} as const satisfies Record<string, PinnedThing>;

export type EnforcerGraphPredicate = keyof typeof ENFORCER_GRAPH_PREDICATES;

/** The order in which a run pins and creates the predicates. */
export const ENFORCER_GRAPH_PREDICATE_KEYS: readonly EnforcerGraphPredicate[] =
  [
    "of",
    "isDomainOf",
    "isSubdomainOf",
    "hasVotingAccountId",
    "hasDelegationManagerId",
  ];

/** A triple the run reads or creates: its id, and whether it is created. */
export interface GraphTerm {
  id: Hex;
  created: boolean;
}

/** A quest a listed admin scheduled, and its `is subdomain of` claim once the predicate exists. */
export interface ScheduledQuest {
  id: Hex;
  claim: GraphTerm | null;
}

/** What a network holds, read from the chain and the indexer. */
export interface EnforcerGraphState {
  chainId: EnforcerGraphChain;
  /** Whether each named atom is an atom on the chain. */
  named: { dao: boolean; organization: boolean; quests: boolean };
  /** The atom each predicate's label resolves to, or null when there is none to use. */
  predicates: Record<EnforcerGraphPredicate, Hex | null>;
  /** The DAO triple once `of` exists. */
  daoTriple: GraphTerm | null;
  /** `(Intuition.box Quest, is domain of, the DAO triple)` once `of` and `is domain of` exist. */
  domainTriple: GraphTerm | null;
  /** The quests the listed admins scheduled, which each get `(quest, is subdomain of, Intuition.box Quest)`. */
  quests: readonly ScheduledQuest[];
}

/** The ids a network's manifest already names, which the graph must match. */
export interface EnforcerGraphManifest extends Partial<
  Record<keyof AccountPredicates, Hex>
> {
  daoId?: Hex;
  collectionId?: Hex;
  subdomainOfId?: Hex;
}

export interface EnforcerGraphPlan {
  /** The predicates to pin and create, in this order. */
  pin: EnforcerGraphPredicate[];
  /** Whether the DAO triple is created, after the predicates. */
  createDaoTriple: boolean;
  /** Whether the quests' domain triple is created, after the DAO triple. */
  createDomainTriple: boolean;
  /** The quests whose `is subdomain of` claim is created, last. */
  subdomainClaims: Hex[];
  /** Each one stops the run before anything is sent. */
  problems: string[];
}

const NAMED_LABELS = {
  dao: "DAO",
  organization: "intuition.box",
  quests: "Intuition.box Quest",
} as const;

const sameId = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

/** What a run creates on a network, or why it stops. */
export function planEnforcerGraph(
  state: EnforcerGraphState,
  manifest: EnforcerGraphManifest = {},
): EnforcerGraphPlan {
  const problems: string[] = [];
  for (const key of ["dao", "organization", "quests"] as const) {
    if (!state.named[key])
      problems.push(
        `The ${NAMED_LABELS[key]} atom ${ENFORCER_GRAPH_ATOMS[state.chainId][key]} is not an atom on chain ${state.chainId}`,
      );
  }
  for (const key of ["hasVotingAccountId", "hasDelegationManagerId"] as const) {
    const named = manifest[key];
    const found = state.predicates[key];
    if (named && (!found || !sameId(named, found)))
      problems.push(
        `The manifest names ${named} for "${ENFORCER_GRAPH_PREDICATES[key].name}", the graph ${found ?? "none"}`,
      );
  }
  if (
    manifest.daoId &&
    state.daoTriple &&
    !sameId(manifest.daoId, state.daoTriple.id)
  )
    problems.push(
      `The manifest names ${manifest.daoId} for the DAO level, the graph ${state.daoTriple.id}`,
    );
  const quests = ENFORCER_GRAPH_ATOMS[state.chainId].quests;
  if (manifest.collectionId && !sameId(manifest.collectionId, quests))
    problems.push(
      `The manifest names ${manifest.collectionId} for the quests, the graph ${quests}`,
    );
  const subdomainOf = state.predicates.isSubdomainOf;
  if (
    manifest.subdomainOfId &&
    (!subdomainOf || !sameId(manifest.subdomainOfId, subdomainOf))
  )
    problems.push(
      `The manifest names ${manifest.subdomainOfId} for "${ENFORCER_GRAPH_PREDICATES.isSubdomainOf.name}", the graph ${subdomainOf ?? "none"}`,
    );
  return {
    pin: ENFORCER_GRAPH_PREDICATE_KEYS.filter(
      (key) => state.predicates[key] === null,
    ),
    createDaoTriple: !state.daoTriple?.created,
    createDomainTriple: !state.domainTriple?.created,
    subdomainClaims: state.quests
      .filter((quest) => !quest.claim?.created)
      .map((quest) => quest.id),
    problems,
  };
}

/**
 * Where Things are pinned: the pin API the app's server uses
 * (`apps/web/src/intuition/pin.server.ts`), with its key. The indexers of both
 * networks serve no mutation (read on 2026-12-22).
 */
export const PIN_API_URL = "https://pin.intuition.systems/v1/graphql";

/** The Intuition skill's pin mutation, every field sent. */
export const PIN_THING = /* GraphQL */ `
  mutation pinThing(
    $name: String!
    $description: String!
    $image: String!
    $url: String!
  ) {
    pinThing(
      thing: {
        name: $name
        description: $description
        image: $image
        url: $url
      }
    ) {
      uri
    }
  }
`;

/** The network boundary `pinThing` crosses: the pin API, unless a test stands in. */
export type PinRequest = (
  query: string,
  variables: PinnedThing,
  apiKey: string,
) => Promise<unknown>;

const postToPinApi: PinRequest = async (query, variables, apiKey) => {
  const response = await fetch(PIN_API_URL, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: apiKey },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw new Error(`The pin API answered HTTP ${response.status}`);
  const body: unknown = await response.json();
  return z.object({ data: z.unknown() }).parse(body).data;
};

const pinAnswer = z.object({
  pinThing: z.object({ uri: z.string().regex(/^ipfs:\/\/\S+$/) }),
});

/** Pins a Thing through the pin API and returns its `ipfs://` uri. */
export async function pinThing(
  thing: PinnedThing,
  apiKey: string,
  request: PinRequest = postToPinApi,
): Promise<string> {
  const answer = pinAnswer.safeParse(
    await request(
      PIN_THING,
      {
        name: thing.name,
        description: thing.description,
        image: thing.image,
        url: thing.url,
      },
      apiKey,
    ),
  );
  if (!answer.success)
    throw new Error(`Pinning "${thing.name}" returned no ipfs:// uri`);
  return answer.data.pinThing.uri;
}

/** The MultiVault a run writes to, and what one atom and one triple cost there. */
export interface EnforcerGraphCosts {
  multivault: Address;
  atomCost: bigint;
  tripleCost: bigint;
}

/** Every id a run links once the predicates are pinned, from the MultiVault's id functions. */
export interface EnforcerGraphIds {
  predicates: Record<EnforcerGraphPredicate, Hex>;
  daoTriple: Hex;
  domainTriple: Hex;
  /** The `is subdomain of` claim of each scheduled quest. */
  claims: ReadonlyArray<{ quest: Hex; id: Hex }>;
}

/** The term ids `DeployQuestVoteEnforcer.s.sol` pins for a network (ADR 0136). */
export interface DeployScriptIds {
  daoId: Hex;
  collectionId: Hex;
  bestOfId: Hex;
  subdomainOfId: Hex;
  isDomainOfId: Hex;
  startsOnId: Hex;
  endsOnId: Hex;
}

/** The lines `NAME=id` the deploy script reads its term ids from, one per id (ADRs 0136, 0166). */
export function deployScriptEnv(ids: DeployScriptIds): string {
  return [
    `DAO_TERM_ID=${ids.daoId}`,
    `COLLECTION_TERM_ID=${ids.collectionId}`,
    `BEST_OF_TERM_ID=${ids.bestOfId}`,
    `SUBDOMAIN_OF_TERM_ID=${ids.subdomainOfId}`,
    `IS_DOMAIN_OF_TERM_ID=${ids.isDomainOfId}`,
    `STARTS_ON_TERM_ID=${ids.startsOnId}`,
    `ENDS_ON_TERM_ID=${ids.endsOnId}`,
  ].join("\n");
}

/** A predicate the run creates: its key, and the bytes of its pinned uri. */
export interface PinnedPredicate {
  key: EnforcerGraphPredicate;
  data: Hex;
}

/**
 * One transaction of a run. On 1155 the DAO's Safe batches them, on 13579 a
 * test wallet sends them one by one (ADR 0138).
 */
export interface EnforcerGraphCall {
  what: string;
  to: Address;
  value: bigint;
  data: Hex;
  /** The terms that exist once the call ran, which the run checks. */
  creates: Hex[];
}

const DAO_TRIPLE_LABEL = `(${NAMED_LABELS.dao}, ${ENFORCER_GRAPH_PREDICATES.of.name}, ${NAMED_LABELS.organization})`;

/**
 * The calls that create what the plan lists, each one after the calls that
 * create its terms: the predicates, the DAO triple, the quests' domain, then
 * the scheduled quests' claims (ADR 0134).
 */
export function enforcerGraphCalls(
  chainId: EnforcerGraphChain,
  plan: EnforcerGraphPlan,
  newPredicates: readonly PinnedPredicate[],
  ids: EnforcerGraphIds,
  { multivault, atomCost, tripleCost }: EnforcerGraphCosts,
): EnforcerGraphCall[] {
  const { dao, organization, quests } = ENFORCER_GRAPH_ATOMS[chainId];
  const calls: EnforcerGraphCall[] = [];
  const createTriples = (
    what: string,
    links: ReadonlyArray<readonly [Hex, Hex, Hex]>,
    creates: Hex[],
  ) =>
    calls.push({
      what,
      to: multivault,
      value: tripleCost * BigInt(links.length),
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "createTriples",
        args: [
          links.map(([subject]) => subject),
          links.map(([, predicate]) => predicate),
          links.map(([, , object]) => object),
          links.map(() => tripleCost),
        ],
      }),
      creates,
    });

  if (newPredicates.length)
    calls.push({
      what: `create the predicates ${newPredicates
        .map(({ key }) => `"${ENFORCER_GRAPH_PREDICATES[key].name}"`)
        .join(", ")}`,
      to: multivault,
      value: atomCost * BigInt(newPredicates.length),
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "createAtoms",
        args: [
          newPredicates.map(({ data }) => data),
          newPredicates.map(() => atomCost),
        ],
      }),
      creates: newPredicates.map(({ key }) => ids.predicates[key]),
    });
  if (plan.createDaoTriple)
    createTriples(
      `create ${DAO_TRIPLE_LABEL}`,
      [[dao, ids.predicates.of, organization]],
      [ids.daoTriple],
    );
  if (plan.createDomainTriple)
    createTriples(
      `create (${NAMED_LABELS.quests}, ${ENFORCER_GRAPH_PREDICATES.isDomainOf.name}, ${DAO_TRIPLE_LABEL})`,
      [[quests, ids.predicates.isDomainOf, ids.daoTriple]],
      [ids.domainTriple],
    );
  if (plan.subdomainClaims.length) {
    const claims = plan.subdomainClaims.map((quest) => {
      const claim = ids.claims.find((c) => sameId(c.quest, quest));
      if (!claim)
        throw new Error(
          `No "${ENFORCER_GRAPH_PREDICATES.isSubdomainOf.name}" claim id for the quest ${quest}`,
        );
      return claim;
    });
    const count = claims.length;
    createTriples(
      `create (quest, ${ENFORCER_GRAPH_PREDICATES.isSubdomainOf.name}, ${NAMED_LABELS.quests}) for ${count} scheduled quest${count === 1 ? "" : "s"}`,
      claims.map(({ quest }) => [quest, ids.predicates.isSubdomainOf, quests]),
      claims.map(({ id }) => id),
    );
  }
  return calls;
}

/**
 * A batch as the Safe's Transaction Builder declares its `BatchFile`
 * (safe-global/safe-react-apps, `apps/tx-builder/src/typings/models.ts`).
 */
export interface SafeBatchFile {
  version: "1.0";
  chainId: string;
  createdAt: number;
  meta: { name: string; description: string; createdFromSafeAddress: Address };
  transactions: Array<{ to: Address; value: string; data: Hex }>;
}

/** The calls as one batch for the Safe's interface, each value in wei (ADR 0138). */
export function safeBatchFile(
  chainId: number,
  safe: Address,
  calls: readonly EnforcerGraphCall[],
  createdAt: number,
  name: string,
): SafeBatchFile {
  return {
    version: "1.0",
    chainId: String(chainId),
    createdAt,
    meta: {
      name,
      description: calls.map(({ what }) => what).join("; "),
      createdFromSafeAddress: safe,
    },
    transactions: calls.map(({ to, value, data }) => ({
      to,
      value: value.toString(),
      data,
    })),
  };
}

/** The most schedule triples one search reads: a full answer stops the run, since some may be missing. */
export const SCHEDULED_QUESTS_LIMIT = 500;

export const SCHEDULED_QUESTS = /* GraphQL */ `
  query ScheduledQuests($startsOn: String!, $admins: [String!]!, $limit: Int!) {
    triples(
      where: {
        predicate_id: { _eq: $startsOn }
        positions: { account_id: { _in: $admins }, shares: { _gt: "0" } }
      }
      limit: $limit
    ) {
      subject_id
    }
  }
`;

const scheduledQuests = z.object({
  triples: z.array(
    z.object({ subject_id: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }),
  ),
});

/**
 * The quests a listed admin scheduled, as the indexer sees them: the subjects
 * of the `starts_on` triples an admin holds shares on (ADRs 0002, 0134). The
 * run checks on chain that each one is a proposal of the quests before it
 * files it.
 */
export async function findScheduledQuests(
  request: GraphqlRequest,
  { startsOnId, admins }: { startsOnId: Hex; admins: readonly Address[] },
): Promise<Hex[]> {
  const { triples } = scheduledQuests.parse(
    await request(SCHEDULED_QUESTS, {
      startsOn: startsOnId.toLowerCase(),
      // the indexer's account ids are checksummed
      admins: admins.map((admin) => getAddress(admin)),
      limit: SCHEDULED_QUESTS_LIMIT,
    }),
  );
  if (triples.length >= SCHEDULED_QUESTS_LIMIT)
    throw new Error(
      `The indexer returned ${triples.length} schedule triples, its limit: some may be missing`,
    );
  // the regex above admits only 32-byte hex
  const quests = triples.map(
    ({ subject_id }) => subject_id.toLowerCase() as Hex,
  );
  return [...new Set(quests)];
}

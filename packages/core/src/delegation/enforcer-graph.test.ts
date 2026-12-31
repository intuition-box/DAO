import { readFileSync } from "node:fs";
import { decodeFunctionData, stringToHex, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import {
  ENFORCER_GRAPH_ATOMS,
  ENFORCER_GRAPH_PREDICATES,
  PIN_API_URL,
  PIN_THING,
  SCHEDULED_QUESTS,
  SCHEDULED_QUESTS_LIMIT,
  deployScriptEnv,
  enforcerGraphCalls,
  findScheduledQuests,
  pinThing,
  planEnforcerGraph,
  safeBatchFile,
  type DeployScriptIds,
  type EnforcerGraphCall,
  type EnforcerGraphIds,
  type EnforcerGraphState,
  type PinRequest,
} from "./enforcer-graph";

const OF: Hex = `0x${"0f".repeat(32)}`;
const HAS_VOTING_ACCOUNT: Hex =
  "0x91f97f294ff358ba6a5111ead8b145313e35721b58b1fa71c90a6d738085595e";
const HAS_DELEGATION_MANAGER: Hex =
  "0xbc43dff9e1f9a03ac5a2d97fe35794c6178ccc68e240f11645b24a71ba507a87";
const IS_DOMAIN_OF: Hex = `0x${"d0".repeat(32)}`;
const IS_SUBDOMAIN_OF: Hex = `0x${"5d".repeat(32)}`;
const DAO_TRIPLE: Hex = `0x${"da".repeat(32)}`;
const DOMAIN_TRIPLE: Hex = `0x${"dd".repeat(32)}`;
const QUEST_1: Hex = `0x${"a1".repeat(32)}`;
const QUEST_2: Hex = `0x${"a2".repeat(32)}`;
const claimOf = (quest: Hex): Hex => `0x${quest.slice(4, 6).repeat(31)}cc`;
const PREDICATES = {
  of: OF,
  isDomainOf: IS_DOMAIN_OF,
  isSubdomainOf: IS_SUBDOMAIN_OF,
  hasVotingAccountId: HAS_VOTING_ACCOUNT,
  hasDelegationManagerId: HAS_DELEGATION_MANAGER,
} as const;

/** A network that holds everything the deployment reads. */
const complete = (
  change: Partial<EnforcerGraphState> = {},
): EnforcerGraphState => ({
  chainId: 13579,
  named: { dao: true, organization: true, quests: true },
  predicates: { ...PREDICATES },
  daoTriple: { id: DAO_TRIPLE, created: true },
  domainTriple: { id: DOMAIN_TRIPLE, created: true },
  quests: [QUEST_1, QUEST_2].map((id) => ({
    id,
    claim: { id: claimOf(id), created: true },
  })),
  ...change,
});

/** A network with none of the domain tree yet, as both networks were on 2026-12-22. */
const withoutTheTree = (
  change: Partial<EnforcerGraphState> = {},
): EnforcerGraphState =>
  complete({
    predicates: {
      ...complete().predicates,
      of: null,
      isDomainOf: null,
      isSubdomainOf: null,
    },
    daoTriple: null,
    domainTriple: null,
    quests: [QUEST_1, QUEST_2].map((id) => ({ id, claim: null })),
    ...change,
  });

describe("planEnforcerGraph", () => {
  it("has nothing to do when the network holds every term", () => {
    expect(planEnforcerGraph(complete())).toEqual({
      pin: [],
      createDaoTriple: false,
      createDomainTriple: false,
      subdomainClaims: [],
      problems: [],
    });
  });

  it("pins the tree's three predicates, then creates the DAO triple, the quests' domain and each quest's claim (ADR 0134)", () => {
    expect(planEnforcerGraph(withoutTheTree())).toEqual({
      pin: ["of", "isDomainOf", "isSubdomainOf"],
      createDaoTriple: true,
      createDomainTriple: true,
      subdomainClaims: [QUEST_1, QUEST_2],
      problems: [],
    });
  });

  it("creates the DAO triple alone when its three atoms exist", () => {
    const state = complete({ daoTriple: { id: DAO_TRIPLE, created: false } });
    expect(planEnforcerGraph(state)).toEqual({
      pin: [],
      createDaoTriple: true,
      createDomainTriple: false,
      subdomainClaims: [],
      problems: [],
    });
  });

  it("creates the quests' domain once its predicate and the DAO triple are known", () => {
    const state = complete({
      domainTriple: { id: DOMAIN_TRIPLE, created: false },
    });
    expect(planEnforcerGraph(state).createDomainTriple).toBe(true);
  });

  it("creates the claim of each scheduled quest that lacks one, and only those", () => {
    const state = complete({
      quests: [
        { id: QUEST_1, claim: { id: claimOf(QUEST_1), created: true } },
        { id: QUEST_2, claim: { id: claimOf(QUEST_2), created: false } },
      ],
    });
    expect(planEnforcerGraph(state).subdomainClaims).toEqual([QUEST_2]);
  });

  it("creates no claim on a network where no admin has scheduled a quest", () => {
    expect(
      planEnforcerGraph(withoutTheTree({ quests: [] })).subdomainClaims,
    ).toEqual([]);
  });

  it("pins the account predicates a network lacks, as mainnet does", () => {
    const state = complete({
      chainId: 1155,
      predicates: {
        of: null,
        isDomainOf: null,
        isSubdomainOf: null,
        hasVotingAccountId: null,
        hasDelegationManagerId: null,
      },
      daoTriple: null,
      domainTriple: null,
    });
    expect(planEnforcerGraph(state).pin).toEqual([
      "of",
      "isDomainOf",
      "isSubdomainOf",
      "hasVotingAccountId",
      "hasDelegationManagerId",
    ]);
  });

  it("stops when a named atom is not an atom on the chain", () => {
    const state = complete({
      named: { dao: false, organization: true, quests: true },
    });
    expect(planEnforcerGraph(state).problems).toEqual([
      `The DAO atom ${ENFORCER_GRAPH_ATOMS[13579].dao} is not an atom on chain 13579`,
    ]);
  });

  it("stops when the quests atom is not an atom on the chain", () => {
    const state = complete({
      chainId: 1155,
      named: { dao: true, organization: true, quests: false },
    });
    expect(planEnforcerGraph(state).problems).toEqual([
      `The Intuition.box Quest atom ${ENFORCER_GRAPH_ATOMS[1155].quests} is not an atom on chain 1155`,
    ]);
  });

  it("stops when the manifest names another collection than the quests atom", () => {
    const other: Hex = `0x${"0c".repeat(32)}`;
    expect(
      planEnforcerGraph(complete(), { collectionId: other }).problems,
    ).toEqual([
      `The manifest names ${other} for the quests, the graph ${ENFORCER_GRAPH_ATOMS[13579].quests}`,
    ]);
  });

  it("stops when the manifest names another `is subdomain of` than the graph", () => {
    const other: Hex = `0x${"0e".repeat(32)}`;
    expect(
      planEnforcerGraph(complete(), { subdomainOfId: other }).problems,
    ).toEqual([
      `The manifest names ${other} for "is subdomain of", the graph ${IS_SUBDOMAIN_OF}`,
    ]);
  });

  it("stops when the manifest names another account predicate than the graph", () => {
    const other: Hex = `0x${"01".repeat(32)}`;
    const plan = planEnforcerGraph(complete(), {
      hasVotingAccountId: other,
      hasDelegationManagerId: HAS_DELEGATION_MANAGER,
    });
    expect(plan.problems).toEqual([
      `The manifest names ${other} for "has voting account", the graph ${HAS_VOTING_ACCOUNT}`,
    ]);
  });

  it("stops when the manifest names a predicate the graph does not hold", () => {
    const state = complete({
      predicates: { ...complete().predicates, hasDelegationManagerId: null },
    });
    const plan = planEnforcerGraph(state, {
      hasDelegationManagerId: HAS_DELEGATION_MANAGER,
    });
    expect(plan.problems).toEqual([
      `The manifest names ${HAS_DELEGATION_MANAGER} for "has delegation account", the graph none`,
    ]);
  });

  it("stops when the manifest names another DAO level than the triple", () => {
    const deployed: Hex = `0x${"de".repeat(32)}`;
    expect(planEnforcerGraph(complete(), { daoId: deployed }).problems).toEqual(
      [
        `The manifest names ${deployed} for the DAO level, the graph ${DAO_TRIPLE}`,
      ],
    );
  });

  it("compares the manifest's ids with the graph's whatever their case", () => {
    const plan = planEnforcerGraph(complete(), {
      hasVotingAccountId: HAS_VOTING_ACCOUNT.toUpperCase().replace(
        "0X",
        "0x",
      ) as Hex,
      daoId: DAO_TRIPLE,
    });
    expect(plan.problems).toEqual([]);
  });
});

describe("ENFORCER_GRAPH_ATOMS", () => {
  it("names one DAO atom on both networks and each network's intuition.box", () => {
    expect(ENFORCER_GRAPH_ATOMS[13579].dao).toBe(
      ENFORCER_GRAPH_ATOMS[1155].dao,
    );
    expect(ENFORCER_GRAPH_ATOMS[13579].organization).not.toBe(
      ENFORCER_GRAPH_ATOMS[1155].organization,
    );
  });

  it("names each network's Intuition.box Quest atom (ADRs 0008, 0123)", () => {
    expect(ENFORCER_GRAPH_ATOMS[1155].quests).toBe(
      "0x70e9055f0120aafbcea9d002f814de8b2bfdd45440a7b1c4497e8f0d39cb9f6c",
    );
    expect(ENFORCER_GRAPH_ATOMS[13579].quests).toBe(
      "0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659",
    );
  });
});

describe("ENFORCER_GRAPH_PREDICATES", () => {
  it("keeps the meeting's labels and generic descriptions (ADR 0134)", () => {
    expect(ENFORCER_GRAPH_PREDICATES.isDomainOf).toEqual({
      name: "is domain of",
      description: "Links a domain to the thing it belongs to.",
      image: "",
      url: "",
    });
    expect(ENFORCER_GRAPH_PREDICATES.isSubdomainOf).toEqual({
      name: "is subdomain of",
      description: "Links a domain to the domain it sits in.",
      image: "",
      url: "",
    });
  });
});

describe("pinThing", () => {
  const answering =
    (answer: unknown): PinRequest =>
    async () =>
      answer as { pinThing: { uri: string } };

  it("sends every field of the Thing with the pin key and returns its ipfs uri", async () => {
    const sent: unknown[] = [];
    const request: PinRequest = async (query, variables, apiKey) => {
      sent.push({ query, variables, apiKey });
      return { pinThing: { uri: "ipfs://bafkreiexample" } };
    };
    const uri = await pinThing(
      ENFORCER_GRAPH_PREDICATES.of,
      "the key",
      request,
    );
    expect(uri).toBe("ipfs://bafkreiexample");
    expect(sent).toEqual([
      {
        query: PIN_THING,
        variables: {
          name: "of",
          description: ENFORCER_GRAPH_PREDICATES.of.description,
          image: "",
          url: "",
        },
        apiKey: "the key",
      },
    ]);
  });

  it("pins through the pin API the app's server uses, since the indexers serve no mutation", () => {
    expect(PIN_API_URL).toBe("https://pin.intuition.systems/v1/graphql");
  });

  it("refuses an answer that is not an ipfs uri", async () => {
    await expect(
      pinThing(
        ENFORCER_GRAPH_PREDICATES.of,
        "the key",
        answering({ pinThing: { uri: "https://example.org/of.json" } }),
      ),
    ).rejects.toThrow('Pinning "of" returned no ipfs:// uri');
  });

  it("refuses an empty answer", async () => {
    await expect(
      pinThing(
        ENFORCER_GRAPH_PREDICATES.of,
        "the key",
        answering({ pinThing: null }),
      ),
    ).rejects.toThrow('Pinning "of" returned no ipfs:// uri');
  });
});

const MULTIVAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const COSTS = { multivault: MULTIVAULT, atomCost: 3n, tripleCost: 5n };
const IDS: EnforcerGraphIds = {
  predicates: PREDICATES,
  daoTriple: DAO_TRIPLE,
  domainTriple: DOMAIN_TRIPLE,
  claims: [QUEST_1, QUEST_2].map((quest) => ({ quest, id: claimOf(quest) })),
};
const pinned = (plan: ReturnType<typeof planEnforcerGraph>) =>
  plan.pin.map((key) => ({ key, data: stringToHex(`ipfs://${key}`) }));
const decoded = (calls: EnforcerGraphCall[]) =>
  calls.map(({ data }) => decodeFunctionData({ abi: multivaultV2Abi, data }));

describe("enforcerGraphCalls", () => {
  it("creates the predicates, the DAO triple, the quests' domain and the claims, in that order (ADR 0134)", () => {
    const plan = planEnforcerGraph(withoutTheTree());
    const calls = enforcerGraphCalls(13579, plan, pinned(plan), IDS, COSTS);
    const { dao, organization, quests } = ENFORCER_GRAPH_ATOMS[13579];
    expect(
      calls.map(({ what, to, value, creates }) => ({
        what,
        to,
        value,
        creates,
      })),
    ).toEqual([
      {
        what: 'create the predicates "of", "is domain of", "is subdomain of"',
        to: MULTIVAULT,
        value: 9n,
        creates: [OF, IS_DOMAIN_OF, IS_SUBDOMAIN_OF],
      },
      {
        what: "create (DAO, of, intuition.box)",
        to: MULTIVAULT,
        value: 5n,
        creates: [DAO_TRIPLE],
      },
      {
        what: "create (Intuition.box Quest, is domain of, (DAO, of, intuition.box))",
        to: MULTIVAULT,
        value: 5n,
        creates: [DOMAIN_TRIPLE],
      },
      {
        what: "create (quest, is subdomain of, Intuition.box Quest) for 2 scheduled quests",
        to: MULTIVAULT,
        value: 10n,
        creates: [claimOf(QUEST_1), claimOf(QUEST_2)],
      },
    ]);
    expect(decoded(calls)).toEqual([
      {
        functionName: "createAtoms",
        args: [pinned(plan).map(({ data }) => data), [3n, 3n, 3n]],
      },
      {
        functionName: "createTriples",
        args: [[dao], [OF], [organization], [5n]],
      },
      {
        functionName: "createTriples",
        args: [[quests], [IS_DOMAIN_OF], [DAO_TRIPLE], [5n]],
      },
      {
        functionName: "createTriples",
        args: [
          [QUEST_1, QUEST_2],
          [IS_SUBDOMAIN_OF, IS_SUBDOMAIN_OF],
          [quests, quests],
          [5n, 5n],
        ],
      },
    ]);
  });

  it("has no call once the network holds the tree", () => {
    expect(
      enforcerGraphCalls(13579, planEnforcerGraph(complete()), [], IDS, COSTS),
    ).toEqual([]);
  });

  it("creates only the claims that are missing", () => {
    const plan = planEnforcerGraph(
      complete({
        quests: [
          { id: QUEST_1, claim: { id: claimOf(QUEST_1), created: true } },
          { id: QUEST_2, claim: { id: claimOf(QUEST_2), created: false } },
        ],
      }),
    );
    const calls = enforcerGraphCalls(13579, plan, [], IDS, COSTS);
    const { quests } = ENFORCER_GRAPH_ATOMS[13579];
    expect(decoded(calls)).toEqual([
      {
        functionName: "createTriples",
        args: [[QUEST_2], [IS_SUBDOMAIN_OF], [quests], [5n]],
      },
    ]);
    expect(calls[0]?.what).toBe(
      "create (quest, is subdomain of, Intuition.box Quest) for 1 scheduled quest",
    );
  });

  it("creates no atom for a predicate the pin found already created", () => {
    const plan = planEnforcerGraph(withoutTheTree());
    const calls = enforcerGraphCalls(13579, plan, [], IDS, COSTS);
    expect(decoded(calls).map(({ functionName }) => functionName)).toEqual([
      "createTriples",
      "createTriples",
      "createTriples",
    ]);
  });

  it("links each network's own atoms", () => {
    const plan = planEnforcerGraph(
      complete({
        chainId: 1155,
        daoTriple: { id: DAO_TRIPLE, created: false },
      }),
    );
    const { dao, organization } = ENFORCER_GRAPH_ATOMS[1155];
    expect(decoded(enforcerGraphCalls(1155, plan, [], IDS, COSTS))).toEqual([
      {
        functionName: "createTriples",
        args: [[dao], [OF], [organization], [5n]],
      },
    ]);
  });

  it("throws when a quest to file has no claim id", () => {
    const plan = planEnforcerGraph(withoutTheTree());
    expect(() =>
      enforcerGraphCalls(13579, plan, [], { ...IDS, claims: [] }, COSTS),
    ).toThrow(`No "is subdomain of" claim id for the quest ${QUEST_1}`);
  });
});

describe("safeBatchFile", () => {
  const SAFE: Address = "0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658";
  const calls: EnforcerGraphCall[] = [
    {
      what: "create (DAO, of, intuition.box)",
      to: MULTIVAULT,
      value: 10n ** 18n,
      data: "0xabcd",
      creates: [DAO_TRIPLE],
    },
    {
      what: "create (Intuition.box Quest, is domain of, (DAO, of, intuition.box))",
      to: MULTIVAULT,
      value: 5n,
      data: "0x1234",
      creates: [DOMAIN_TRIPLE],
    },
  ];

  it("lists the calls in order for the Safe's Transaction Builder, values in wei (ADR 0138)", () => {
    expect(
      safeBatchFile(
        1155,
        SAFE,
        calls,
        1_766_448_000_000,
        "The enforcer's graph",
      ),
    ).toEqual({
      version: "1.0",
      chainId: "1155",
      createdAt: 1_766_448_000_000,
      meta: {
        name: "The enforcer's graph",
        description:
          "create (DAO, of, intuition.box); create (Intuition.box Quest, is domain of, (DAO, of, intuition.box))",
        createdFromSafeAddress: SAFE,
      },
      transactions: [
        { to: MULTIVAULT, value: "1000000000000000000", data: "0xabcd" },
        { to: MULTIVAULT, value: "5", data: "0x1234" },
      ],
    });
  });

  it("carries the name its caller gives the batch", () => {
    expect(
      safeBatchFile(1155, SAFE, calls, 1_766_448_000_000, "Schedule a quest")
        .meta.name,
    ).toBe("Schedule a quest");
  });
});

describe("findScheduledQuests", () => {
  const STARTS_ON: Hex =
    "0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c";
  const ADMIN: Address = "0x0478c3b20204ab3ab93241dff3a04fa178ae0f74";

  it("returns once each quest whose starts_on triple a listed admin holds", async () => {
    const sent: unknown[] = [];
    const quests = await findScheduledQuests(
      async (query, variables) => {
        sent.push({ query, variables });
        return {
          triples: [
            { subject_id: QUEST_1 },
            { subject_id: QUEST_2 },
            { subject_id: QUEST_1 },
          ],
        };
      },
      { startsOnId: STARTS_ON, admins: [ADMIN] },
    );
    expect(quests).toEqual([QUEST_1, QUEST_2]);
    expect(sent).toEqual([
      {
        query: SCHEDULED_QUESTS,
        variables: {
          startsOn: STARTS_ON,
          // the indexer's account ids are checksummed
          admins: ["0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74"],
          limit: SCHEDULED_QUESTS_LIMIT,
        },
      },
    ]);
  });

  it("stops when the indexer returns as many triples as it was asked for", async () => {
    await expect(
      findScheduledQuests(
        async () => ({
          triples: Array.from({ length: SCHEDULED_QUESTS_LIMIT }, () => ({
            subject_id: QUEST_1,
          })),
        }),
        { startsOnId: STARTS_ON, admins: [ADMIN] },
      ),
    ).rejects.toThrow(
      `The indexer returned ${SCHEDULED_QUESTS_LIMIT} schedule triples, its limit: some may be missing`,
    );
  });

  it("refuses an answer whose subjects are not term ids", async () => {
    await expect(
      findScheduledQuests(
        async () => ({ triples: [{ subject_id: "quest 1" }] }),
        { startsOnId: STARTS_ON, admins: [ADMIN] },
      ),
    ).rejects.toThrow(/subject_id/);
  });
});

describe("deployScriptEnv: the ids the graph script prints for the deploy script (ADRs 0136, 0166)", () => {
  const IDS: DeployScriptIds = {
    daoId: DAO_TRIPLE,
    collectionId: `0x${"c0".repeat(32)}`,
    bestOfId: `0x${"b0".repeat(32)}`,
    subdomainOfId: IS_SUBDOMAIN_OF,
    isDomainOfId: IS_DOMAIN_OF,
    startsOnId: `0x${"51".repeat(32)}`,
    endsOnId: `0x${"e0".repeat(32)}`,
  };

  it("names every term id DeployQuestVoteEnforcer.s.sol reads from the environment", () => {
    const script = readFileSync(
      new URL(
        "../../../../contracts/script/DeployQuestVoteEnforcer.s.sol",
        import.meta.url,
      ),
      "utf8",
    );
    const read = [...script.matchAll(/vm\.envBytes32\("(\w+)"\)/g)].map(
      ([, name]) => name,
    );
    const printed = deployScriptEnv(IDS)
      .split("\n")
      .map((line) => line.split("=")[0]);
    expect(printed.sort()).toEqual([...new Set(read)].sort());
  });

  it("writes each id beside the name the deploy script reads it by", () => {
    expect(deployScriptEnv(IDS)).toBe(
      [
        `DAO_TERM_ID=${DAO_TRIPLE}`,
        `COLLECTION_TERM_ID=0x${"c0".repeat(32)}`,
        `BEST_OF_TERM_ID=0x${"b0".repeat(32)}`,
        `SUBDOMAIN_OF_TERM_ID=${IS_SUBDOMAIN_OF}`,
        `IS_DOMAIN_OF_TERM_ID=${IS_DOMAIN_OF}`,
        `STARTS_ON_TERM_ID=0x${"51".repeat(32)}`,
        `ENDS_ON_TERM_ID=0x${"e0".repeat(32)}`,
      ].join("\n"),
    );
  });
});

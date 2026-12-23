// @vitest-environment node
import {
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  size,
  stringToHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { assert, describe, expect, it } from "vitest";

import { INTUITION_NETWORKS } from "../intuition/network";
import { ENFORCER_MANIFESTS } from "./deployments";
import {
  ARGS_ABI,
  DEFAULT_MAX_DEPTH,
  DELEGATE_CLOSES,
  MAX_PATH_HOPS,
  DELEGATE_OPENS,
  LINKED_TERMS_LENGTH,
  MANAGER_TERMS_LENGTH,
  MAX_TERMS_PER_CALL,
  TERMS_LENGTH,
  TREE_TERMS_LENGTH,
  decodeEnforcerTerms,
  decodeQuestVoteTerms,
  encodeLinkedTerms,
  encodeManagerLinkTerms,
  encodeQuestVoteArgs,
  encodeQuestVoteTerms,
  encodeTreeTerms,
  questVoteEnforcerAbi,
  questVoteEnforcerErrorsAbi,
  questVoteCaveat,
  questVoteEnforcerDeployment,
  readEntryWitness,
  readUsedFlags,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";

// Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
const MULTIVAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const ENFORCER: Address = "0x5555555555555555555555555555555555555555";
const WALLET: Address = "0x1111111111111111111111111111111111111111";
const ADMIN: Address = "0x2222222222222222222222222222222222222222";
const COLLECTION: Hex = `0x${"c0".repeat(32)}`;
const BEST_OF: Hex = `0x${"b0".repeat(32)}`;
const STARTS_ON: Hex = `0x${"51".repeat(32)}`;
const ENDS_ON: Hex = `0x${"e0".repeat(32)}`;
const QUEST: Hex = `0x${"0a".repeat(32)}`;

const manifest = {
  chainId: 13579,
  multivault: MULTIVAULT,
  questVoteEnforcer: ENFORCER.toLowerCase(),
  collectionId: COLLECTION,
  bestOfId: BEST_OF,
  startsOnId: STARTS_ON,
  endsOnId: ENDS_ON,
  deployBlock: 123,
};

const config: QuestVoteEnforcerConfig = {
  chainId: 13579,
  multivault: MULTIVAULT,
  enforcer: ENFORCER,
  daoId: null,
  collectionId: COLLECTION,
  bestOfId: BEST_OF,
  startsOnId: STARTS_ON,
  endsOnId: ENDS_ON,
};

describe("questVoteEnforcerDeployment: the per-chain manifest (ADR 0014)", () => {
  const load = (manifests: Record<number, unknown>, chainId = 13579) =>
    questVoteEnforcerDeployment(chainId, manifests, { multivault: MULTIVAULT });

  it('says "not deployed" when the chain has no manifest, inventing nothing', () => {
    expect(load({})).toEqual({ kind: "not-deployed", chainId: 13579 });
    expect(load({ 1155: manifest })).toEqual({
      kind: "not-deployed",
      chainId: 13579,
    });
  });

  it("reads the config of a valid manifest, addresses checksummed, ids lowercased", () => {
    expect(
      load({
        13579: {
          ...manifest,
          bestOfId: BEST_OF.toUpperCase().replace("0X", "0x"),
        },
      }),
    ).toEqual({
      kind: "deployed",
      config: { ...config, enforcer: getAddress(ENFORCER) },
      deployBlock: 123n,
      publisher: null,
      predicates: { hasVotingAccountId: null, hasDelegationManagerId: null },
      timelock: null,
      pauser: null,
    });
  });

  it("reads the has voting account and has delegation account predicates when the manifest names them", () => {
    const HAS_VA: Hex = `0x${"a1".repeat(32)}`;
    const HAS_DM: Hex = `0x${"d2".repeat(32)}`;
    expect(
      load({
        13579: {
          ...manifest,
          hasVotingAccountId: HAS_VA.toUpperCase().replace("0X", "0x"),
        },
      }),
    ).toMatchObject({
      kind: "deployed",
      predicates: { hasVotingAccountId: HAS_VA, hasDelegationManagerId: null },
    });
    expect(
      load({
        13579: {
          ...manifest,
          hasVotingAccountId: HAS_VA,
          hasDelegationManagerId: HAS_DM,
        },
      }),
    ).toMatchObject({
      kind: "deployed",
      predicates: {
        hasVotingAccountId: HAS_VA,
        hasDelegationManagerId: HAS_DM,
      },
    });
    expect(
      load({ 13579: { ...manifest, hasDelegationManagerId: zeroHash } }).kind,
    ).toBe("invalid");
    expect(
      load({ 13579: { ...manifest, hasVotingAccountId: "0xa1" } }).kind,
    ).toBe("invalid");
  });

  it("reads the Quest publisher’s wallet, checksummed, when the manifest names one (ADR 0027)", () => {
    const result = load({
      13579: {
        ...manifest,
        publisher: "0x0bca5bd498d089e4585c6e2d02dd73aaae28a234",
      },
    });
    expect(result).toMatchObject({
      kind: "deployed",
      publisher: "0x0bCA5Bd498d089e4585c6e2D02dD73AAaE28A234",
    });
    expect(
      load({
        13579: {
          ...manifest,
          publisher: "0x0000000000000000000000000000000000000000",
        },
      }).kind,
    ).toBe("invalid");
  });

  it("keeps fields the deployment adds (block, owner, admins) out of the config", () => {
    const result = load({
      13579: { ...manifest, owner: WALLET, admins: [ADMIN] },
    });
    assert(result.kind === "deployed", `loaded as ${result.kind}`);
    expect(Object.keys(result.config).sort()).toEqual(
      Object.keys(config).sort(),
    );
  });

  it.each([
    ["another chain", { ...manifest, chainId: 1155 }],
    [
      "a zero enforcer address",
      { ...manifest, questVoteEnforcer: zeroAddress },
    ],
    ["no enforcer address", { ...manifest, questVoteEnforcer: undefined }],
    ["a short collection id", { ...manifest, collectionId: "0xc0" }],
    ["a zero best of id", { ...manifest, bestOfId: `0x${"00".repeat(32)}` }],
    ["a missing ends_on id", { ...manifest, endsOnId: undefined }],
    [
      "no deployment block, where log scans start",
      { ...manifest, deployBlock: undefined },
    ],
    ["a negative deployment block", { ...manifest, deployBlock: -1 }],
    [
      "another vault",
      { ...manifest, multivault: "0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6" },
    ],
    ["not an object", "QuestVoteEnforcer"],
  ])("refuses a manifest with %s, saying why", (_label, bad) => {
    const result = load({ 13579: bad });
    expect(result).toMatchObject({
      kind: "invalid",
      reason: expect.stringMatching(/\S/),
    });
  });
});

describe("questVoteEnforcerDeployment: the DAO level, the Timelock and the pauser (ADR 0111)", () => {
  const load = (m: unknown) =>
    questVoteEnforcerDeployment(
      13579,
      { 13579: m },
      { multivault: MULTIVAULT },
    );
  // Placeholders: never the deployed ones.
  const DAO: Hex = `0x${"da".repeat(32)}`;
  const TIMELOCK: Address = "0x7171717171717171717171717171717171717171";
  const PAUSER: Address = "0x5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a";

  it("reads the DAO level’s term id into the config, lowercased as the indexer stores it", () => {
    expect(
      load({ ...manifest, daoId: DAO.toUpperCase().replace("0X", "0x") }),
    ).toMatchObject({ kind: "deployed", config: { daoId: DAO } });
  });

  it("has no DAO level when the manifest names none, as an enforcer deployed before it", () => {
    expect(load(manifest)).toMatchObject({
      kind: "deployed",
      config: { daoId: null },
    });
  });

  it("reads the Timelock and the pauser, checksummed, and null where the manifest names none", () => {
    expect(
      load({
        ...manifest,
        timelock: TIMELOCK.toLowerCase(),
        pauser: PAUSER.toLowerCase(),
      }),
    ).toMatchObject({
      kind: "deployed",
      timelock: getAddress(TIMELOCK),
      pauser: getAddress(PAUSER),
    });
    expect(load(manifest)).toMatchObject({
      kind: "deployed",
      timelock: null,
      pauser: null,
    });
  });

  it.each([
    ["a short DAO id", "daoId", "0xda"],
    ["a zero DAO id", "daoId", zeroHash],
    ["a DAO id that is not hex", "daoId", "(DAO, of, intuition.box)"],
    ["a Timelock that is not an address", "timelock", "0x7171"],
    ["a zero Timelock", "timelock", zeroAddress],
    ["a pauser that is not an address", "pauser", "the Safe"],
    ["a zero pauser", "pauser", zeroAddress],
  ])("refuses a manifest with %s, naming the field", (_label, field, bad) => {
    expect(load({ ...manifest, [field]: bad })).toMatchObject({
      kind: "invalid",
      reason: expect.stringContaining(field),
    });
  });
});

describe("shipped manifests", () => {
  it("are each valid for their chain and its vault", () => {
    for (const [chainId, json] of Object.entries(ENFORCER_MANIFESTS)) {
      const network = Object.values(INTUITION_NETWORKS).find(
        (n) => n.chain.id === Number(chainId),
      );
      expect(network, `chain ${chainId} is an Intuition network`).toBeDefined();
      const result = questVoteEnforcerDeployment(
        Number(chainId),
        { [chainId]: json },
        { multivault: network!.multivault },
      );
      expect(result.kind, `manifest for ${chainId}`).toBe("deployed");
    }
  });

  it("include the step 2 testnet deployment and the mainnet 1155 proxy, its Timelock and the Safe", () => {
    expect(
      questVoteEnforcerDeployment(13579, ENFORCER_MANIFESTS, {
        multivault: MULTIVAULT,
      }).kind,
    ).toBe("deployed");
    expect(
      questVoteEnforcerDeployment(1155, ENFORCER_MANIFESTS, {
        multivault: INTUITION_NETWORKS.mainnet.multivault,
      }),
    ).toMatchObject({
      kind: "deployed",
      config: { enforcer: "0x22AD5425b1e64e48D57f869C84b09853c31EdDC6" },
      timelock: "0x834307EAC7E3012e0B8f47200F0c518F69e1B696",
      pauser: "0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658",
    });
  });
});

describe("the window offsets", () => {
  it("are 3 days and 1 day on every chain (ADR 0008)", () => {
    expect(DELEGATE_OPENS).toBe(259_200n);
    expect(DELEGATE_CLOSES).toBe(86_400n);
  });
});

describe("QuestVoteEnforcer terms (ADR 0008)", () => {
  const terms = {
    wallet: WALLET,
    domainId: COLLECTION,
    capPerQuest: 2n * 10n ** 18n,
  };

  it("are abi.encode(address wallet, bytes32 domainId, uint256 capPerQuest), 96 bytes", () => {
    const encoded = encodeQuestVoteTerms(terms);
    expect(size(encoded)).toBe(96);
    expect(
      decodeAbiParameters(
        [{ type: "address" }, { type: "bytes32" }, { type: "uint256" }],
        encoded,
      ),
    ).toEqual([WALLET, COLLECTION, terms.capPerQuest]);
  });

  it("decode back to what was encoded", () => {
    expect(decodeQuestVoteTerms(encodeQuestVoteTerms(terms))).toEqual(terms);
  });

  it("decode to null at any other length", () => {
    expect(decodeQuestVoteTerms("0x")).toBeNull();
    expect(decodeQuestVoteTerms(`${encodeQuestVoteTerms(terms)}00`)).toBeNull();
    expect(
      decodeQuestVoteTerms(encodeQuestVoteTerms(terms).slice(0, 130) as Hex),
    ).toBeNull();
  });
});

describe("QuestVoteEnforcer terms of every layout (ADRs 0033, 0039)", () => {
  const MANAGER: Address = "0x3333333333333333333333333333333333333333";
  const LINK: Hex = `0x${"1e".repeat(32)}`;
  const base = {
    wallet: WALLET,
    domainId: COLLECTION,
    capPerQuest: 5n * 10n ** 18n,
  };
  /** What `getTermsInfo` reads on the three shorter layouts (ADR 0153). */
  const SHORT_LAYOUT = { maxDepth: DEFAULT_MAX_DEPTH, snapshotRoot: zeroHash };

  it("the lengths are the contract’s TERMS_LENGTH, MANAGER_TERMS_LENGTH, LINKED_TERMS_LENGTH, TREE_TERMS_LENGTH", () => {
    expect([
      TERMS_LENGTH,
      MANAGER_TERMS_LENGTH,
      LINKED_TERMS_LENGTH,
      TREE_TERMS_LENGTH,
    ]).toEqual([96, 128, 160, 224]);
  });

  it("a manager link is abi.encode(wallet, domainId, capPerQuest, manager), 128 bytes, and decodes back", () => {
    const encoded = encodeManagerLinkTerms({ ...base, manager: MANAGER });
    expect(size(encoded)).toBe(MANAGER_TERMS_LENGTH);
    expect(
      decodeAbiParameters(
        [
          { type: "address" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "address" },
        ],
        encoded,
      ),
    ).toEqual([WALLET, COLLECTION, base.capPerQuest, MANAGER]);
    expect(decodeEnforcerTerms(encoded)).toEqual({
      kind: "manager-link",
      ...base,
      manager: MANAGER,
      ...SHORT_LAYOUT,
    });
  });

  it("a manager link names a delegation account: the enforcer reverts ZeroAddress on a zero one", () => {
    expect(() =>
      encodeManagerLinkTerms({ ...base, manager: zeroAddress }),
    ).toThrow("A manager link names the owner’s delegation account");
  });

  it("linked terms are abi.encode(wallet, domainId, capPerQuest, manager, delegateLink), 160 bytes, and decode back", () => {
    const encoded = encodeLinkedTerms({
      ...base,
      manager: zeroAddress,
      delegateLink: LINK,
    });
    expect(size(encoded)).toBe(LINKED_TERMS_LENGTH);
    expect(
      decodeAbiParameters(
        [
          { type: "address" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "address" },
          { type: "bytes32" },
        ],
        encoded,
      ),
    ).toEqual([WALLET, COLLECTION, base.capPerQuest, zeroAddress, LINK]);
    expect(decodeEnforcerTerms(encoded)).toEqual({
      kind: "linked",
      ...base,
      manager: zeroAddress,
      delegateLink: LINK,
      ...SHORT_LAYOUT,
    });
  });

  it("linked terms may name a delegation account (a manager link with the check) or a zero link (no check)", () => {
    const withManager = encodeLinkedTerms({
      ...base,
      manager: MANAGER,
      delegateLink: zeroHash,
    });
    expect(decodeEnforcerTerms(withManager)).toEqual({
      kind: "linked",
      ...base,
      manager: MANAGER,
      delegateLink: zeroHash,
      ...SHORT_LAYOUT,
    });
  });

  it("a delegation’s 96-byte terms decode as a delegation", () => {
    expect(decodeEnforcerTerms(encodeQuestVoteTerms(base))).toEqual({
      kind: "delegation",
      ...base,
      ...SHORT_LAYOUT,
    });
  });

  it("128 bytes with a zero manager decode to null: the enforcer reverts ZeroAddress on them", () => {
    const zeroManager = encodeAbiParameters(
      [
        { type: "address" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
      ],
      [WALLET, COLLECTION, base.capPerQuest, zeroAddress],
    );
    expect(decodeEnforcerTerms(zeroManager)).toBeNull();
  });

  it.each([0, 32, 64, 95, 97, 127, 129, 159, 161, 192, 223, 225, 256])(
    "%i bytes decode to null: the enforcer reverts InvalidTermsLength",
    (n) => {
      expect(decodeEnforcerTerms(`0x${"11".repeat(n)}`)).toBeNull();
    },
  );

  it("a non-hex value decodes to null", () => {
    expect(decodeEnforcerTerms("not hex" as Hex)).toBeNull();
  });

  it("the 96-byte decoder still reads only a delegation’s terms", () => {
    expect(
      decodeQuestVoteTerms(
        encodeManagerLinkTerms({ ...base, manager: MANAGER }),
      ),
    ).toBeNull();
    expect(
      decodeQuestVoteTerms(
        encodeLinkedTerms({
          ...base,
          manager: zeroAddress,
          delegateLink: LINK,
        }),
      ),
    ).toBeNull();
  });
});

describe("QuestVoteEnforcer terms on the domain tree (ADRs 0151, 0153, 0159)", () => {
  const MANAGER: Address = "0x3333333333333333333333333333333333333333";
  const LINK: Hex = `0x${"1e".repeat(32)}`;
  const ROOT: Hex = `0x${"5a".repeat(32)}`;
  const tree = {
    wallet: WALLET,
    domainId: COLLECTION,
    capPerQuest: 5n * 10n ** 18n,
    manager: MANAGER,
    delegateLink: LINK,
    maxDepth: 8n,
    snapshotRoot: ROOT,
  };
  const TREE_TYPES = [
    { type: "address" },
    { type: "bytes32" },
    { type: "uint256" },
    { type: "address" },
    { type: "bytes32" },
    { type: "uint256" },
    { type: "bytes32" },
  ] as const;
  /**
   * `cast abi-encode "f(address,bytes32,uint256,address,bytes32,uint256,bytes32)"`
   * of `tree`: the words of `abi.encode(Terms)`, whose fields are all static.
   */
  const CAST_TREE: Hex = `0x${[
    "0000000000000000000000001111111111111111111111111111111111111111",
    "c0".repeat(32),
    "0000000000000000000000000000000000000000000000004563918244f40000",
    "0000000000000000000000003333333333333333333333333333333333333333",
    "1e".repeat(32),
    "0000000000000000000000000000000000000000000000000000000000000008",
    "5a".repeat(32),
  ].join("")}`;

  it("are abi.encode(Terms) with every field, TREE_TERMS_LENGTH bytes", () => {
    const encoded = encodeTreeTerms(tree);
    expect(encoded).toBe(CAST_TREE);
    expect(size(encoded)).toBe(TREE_TERMS_LENGTH);
  });

  it("decode to a manager link when they name a manager and no delegate link", () => {
    const managerLink = {
      ...tree,
      delegateLink: zeroHash,
      snapshotRoot: zeroHash,
    };
    expect(decodeEnforcerTerms(encodeTreeTerms(managerLink))).toEqual({
      kind: "manager-link",
      wallet: WALLET,
      domainId: COLLECTION,
      capPerQuest: tree.capPerQuest,
      manager: MANAGER,
      maxDepth: 8n,
      snapshotRoot: zeroHash,
    });
  });

  it("decode to linked terms when they name no manager: a delegation or a relay, its delegate link zero or not", () => {
    for (const delegateLink of [LINK, zeroHash]) {
      const linked = { ...tree, manager: zeroAddress, delegateLink };
      expect(decodeEnforcerTerms(encodeTreeTerms(linked))).toEqual({
        kind: "linked",
        ...linked,
      });
    }
  });

  it("decode to linked terms when they name a manager and a delegate link, as the 160-byte layout does", () => {
    expect(decodeEnforcerTerms(CAST_TREE)).toEqual({ kind: "linked", ...tree });
  });

  it("read every depth from 0 to MAX_PATH_HOPS", () => {
    for (const maxDepth of [0n, 1n, BigInt(MAX_PATH_HOPS)]) {
      expect(
        decodeEnforcerTerms(encodeTreeTerms({ ...tree, maxDepth }))?.maxDepth,
      ).toBe(maxDepth);
    }
  });

  it("decode to null deeper than MAX_PATH_HOPS: the enforcer reverts InvalidMaxDepth", () => {
    const tooDeep = encodeAbiParameters(TREE_TYPES, [
      WALLET,
      COLLECTION,
      tree.capPerQuest,
      zeroAddress,
      LINK,
      BigInt(MAX_PATH_HOPS) + 1n,
      zeroHash,
    ]);
    expect(decodeEnforcerTerms(tooDeep)).toBeNull();
  });

  it("are never encoded at a depth the enforcer refuses", () => {
    expect(() =>
      encodeTreeTerms({ ...tree, maxDepth: BigInt(MAX_PATH_HOPS) + 1n }),
    ).toThrow("A link’s depth is 0 to 8, not 9");
    expect(() => encodeTreeTerms({ ...tree, maxDepth: -1n })).toThrow(
      "A link’s depth is 0 to 8, not -1",
    );
  });

  it("the three shorter layouts read DEFAULT_MAX_DEPTH and no snapshot root, as getTermsInfo reads them", () => {
    expect(DEFAULT_MAX_DEPTH).toBe(5n);
    const base = {
      wallet: WALLET,
      domainId: COLLECTION,
      capPerQuest: tree.capPerQuest,
    };
    for (const terms of [
      encodeQuestVoteTerms(base),
      encodeManagerLinkTerms({ ...base, manager: MANAGER }),
      encodeLinkedTerms({ ...base, manager: zeroAddress, delegateLink: LINK }),
    ]) {
      expect(decodeEnforcerTerms(terms)).toMatchObject({
        maxDepth: DEFAULT_MAX_DEPTH,
        snapshotRoot: zeroHash,
      });
    }
  });

  it("the 96-byte decoder reads none of them", () => {
    expect(decodeQuestVoteTerms(CAST_TREE)).toBeNull();
  });
});

describe("questVoteEnforcerAbi: the deployment's settings", () => {
  it("reads every id and offset the enforcer pins, and whether an admin is listed", () => {
    const names = questVoteEnforcerAbi
      .filter((item) => item.type === "function")
      .map((item) => item.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "MULTI_VAULT",
        "DAO_ID",
        "COLLECTION_ID",
        "BEST_OF_ID",
        "SUBDOMAIN_OF_ID",
        "STARTS_ON_ID",
        "ENDS_ON_ID",
        "DELEGATE_OPENS",
        "DELEGATE_CLOSES",
        "isAdmin",
      ]),
    );
  });

  it("reads IS_DOMAIN_OF_ID, which only the enforcer on the domain tree answers (ADR 0150)", () => {
    const view = questVoteEnforcerAbi.find(
      (item) => item.type === "function" && item.name === "IS_DOMAIN_OF_ID",
    );
    expect(view).toMatchObject({
      inputs: [],
      outputs: [{ type: "bytes32" }],
      stateMutability: "view",
    });
  });
});

describe("questVoteEnforcerAbi: the manager-link surface", () => {
  it("reads votingAccountOf, votingAccountInitCode and the terms lengths", () => {
    const names = questVoteEnforcerAbi
      .filter((item) => item.type === "function")
      .map((item) => item.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "votingAccountOf",
        "votingAccountInitCode",
        "TERMS_LENGTH",
        "MANAGER_TERMS_LENGTH",
        "LINKED_TERMS_LENGTH",
      ]),
    );
  });

  it("decodes ManagerLinkNotFromVotingAccount and DelegateLinkDisabled", () => {
    const errors = questVoteEnforcerErrorsAbi.map(
      (e) => `${e.name}(${e.inputs.map((i) => i.type).join(",")})`,
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        "ManagerLinkNotFromVotingAccount(address,address)",
        "DelegateLinkDisabled(bytes32)",
      ]),
    );
  });

  it("decodes the errors of the enforcer on the domain tree (ADRs 0150, 0153, 0154)", () => {
    const errors = questVoteEnforcerErrorsAbi.map(
      (e) => `${e.name}(${e.inputs.map((i) => i.type).join(",")})`,
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        "InvalidMaxDepth(uint256,uint256)",
        "NotAnEntry(bytes32,bytes32,bytes32)",
        "PathTooLong(uint256,uint256)",
        "PathEndMismatch(bytes32,bytes32)",
        "HopAdminsMismatch(uint256,uint256)",
        "DomainNotOnPath(bytes32)",
        "SessionTooDeep(uint256,uint256)",
        "ProofsMismatch(uint256,uint256)",
        "LinkMissing(bytes32,bytes32,bytes32)",
        "LinkNotATriple(bytes32)",
        "LinkNotHeld(bytes32,address)",
        "LinkNotInSnapshot(bytes32,bytes32)",
      ]),
    );
  });

  it("keeps the errors of the enforcer on the quests, live until the Safe upgrades it", () => {
    const errors = questVoteEnforcerErrorsAbi.map(
      (e) => `${e.name}(${e.inputs.map((i) => i.type).join(",")})`,
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        "NotAQuestEntry(bytes32,bytes32,bytes32)",
        "QuestNotInCollection(bytes32)",
        "QuestNotInDomain(bytes32,bytes32)",
      ]),
    );
  });
});

describe("questVoteCaveat", () => {
  it("names the deployed enforcer and signs the wallet, domain and cap into its terms", () => {
    const terms = { wallet: WALLET, domainId: QUEST, capPerQuest: 10n ** 18n };
    expect(questVoteCaveat(config, terms)).toEqual({
      enforcer: ENFORCER,
      terms: encodeQuestVoteTerms(terms),
      args: "0x",
    });
  });

  it("refuses a zero wallet or a zero domain: nothing could ever pass", () => {
    expect(() =>
      questVoteCaveat(config, {
        wallet: zeroAddress,
        domainId: QUEST,
        capPerQuest: 1n,
      }),
    ).toThrow("A Quest delegation names its owner’s wallet");
    expect(() =>
      questVoteCaveat(config, {
        wallet: WALLET,
        domainId: `0x${"00".repeat(32)}`,
        capPerQuest: 1n,
      }),
    ).toThrow("A Quest delegation names a domain atom");
  });
});

describe("readEntryWitness: the quest and entries behind a vote’s term ids, read on chain", () => {
  const OTHER_QUEST: Hex = `0x${"0b".repeat(32)}`;
  const E1: Hex = `0x${"e1".repeat(32)}`;
  const E2: Hex = `0x${"e2".repeat(32)}`;
  const FOR_E1: Hex = `0x${"f1".repeat(32)}`;
  const AGAINST_E2: Hex = `0x${"a2".repeat(32)}`;
  const FOR_OTHER: Hex = `0x${"f3".repeat(32)}`;
  const ATOM: Hex = `0x${"aa".repeat(32)}`;
  const ZERO: Hex = `0x${"00".repeat(32)}`;

  /**
   * The MultiVault at the network boundary: `triple(id)` answers a
   * counter-triple with its triple's atoms and anything else with zeros, as
   * v1.1.0 does (checked by the fork test).
   */
  const vault = (): Pick<PublicClient, "readContract"> =>
    ({
      readContract: async ({
        address,
        functionName,
        args,
      }: {
        address: Address;
        functionName: string;
        args: [Hex];
      }) => {
        expect(address).toBe(MULTIVAULT);
        expect(functionName).toBe("triple");
        const triples: Record<Hex, [Hex, Hex, Hex]> = {
          [FOR_E1]: [E1, BEST_OF, QUEST],
          [AGAINST_E2]: [E2, BEST_OF, QUEST],
          [FOR_OTHER]: [E1, BEST_OF, OTHER_QUEST],
        };
        return triples[args[0]] ?? [ZERO, ZERO, ZERO];
      },
    }) as unknown as Pick<PublicClient, "readContract">; // only readContract is reached

  it("names the quest and the entry behind each term id, FOR and AGAINST alike", async () => {
    const witness = await readEntryWitness(vault(), {
      multivault: MULTIVAULT,
      termIds: [FOR_E1, AGAINST_E2],
    });
    expect(witness.kind).toBe("ok");
    if (witness.kind !== "ok") return;
    expect(witness.questId).toBe(QUEST);
    expect([FOR_E1, AGAINST_E2].map(witness.entryOf)).toEqual([E1, E2]);
    expect(witness.entryOf(ATOM)).toBeUndefined();
  });

  it("refuses a term id that is not a triple", async () => {
    expect(
      await readEntryWitness(vault(), {
        multivault: MULTIVAULT,
        termIds: [FOR_E1, ATOM],
      }),
    ).toEqual({
      kind: "not-a-triple",
      termId: ATOM,
    });
  });

  it("refuses term ids of two quests: the args carry one", async () => {
    expect(
      await readEntryWitness(vault(), {
        multivault: MULTIVAULT,
        termIds: [FOR_E1, FOR_OTHER],
      }),
    ).toEqual({
      kind: "mixed-quests",
    });
  });

  it("refuses an empty vote", async () => {
    expect(
      await readEntryWitness(vault(), { multivault: MULTIVAULT, termIds: [] }),
    ).toEqual({ kind: "empty" });
  });
});

describe("readUsedFlags: the use flags of delegations on a quest (ADR 0004)", () => {
  const H1: Hex = `0x${"01".repeat(32)}`;
  const H2: Hex = `0x${"02".repeat(32)}`;

  it("reads isUsed(DelegationAccount, hash, quest) on the enforcer for each hash", async () => {
    const calls: unknown[][] = [];
    const client = {
      readContract: async ({
        address,
        functionName,
        args,
      }: {
        address: Address;
        functionName: string;
        args: unknown[];
      }) => {
        expect(address).toBe(ENFORCER);
        expect(functionName).toBe("isUsed");
        calls.push(args);
        return args[1] === H2;
      },
    } as unknown as Pick<PublicClient, "readContract">; // only readContract is reached
    const flags = await readUsedFlags(client, {
      config,
      questId: QUEST,
      hashes: [H1, H2],
    });
    expect(flags).toEqual({ [H1]: false, [H2]: true });
    expect(calls).toEqual([
      ["0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3", H1, QUEST],
      ["0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3", H2, QUEST],
    ]);
  });
});

describe("QuestVoteEnforcer args (ADRs 0008, 0154, 0157)", () => {
  const E1: Hex = `0x${"e1".repeat(32)}`;
  const E2: Hex = `0x${"e2".repeat(32)}`;
  const DAO: Hex = `0x${"da".repeat(32)}`;
  const votePath = { path: [COLLECTION, DAO], hopAdmins: [ADMIN, ADMIN] };
  const witnesses = {
    startsOn: { timestamp: "1796688000", admin: ADMIN },
    endsOn: { timestamp: "1797292799", admin: ADMIN },
  };
  /**
   * `cast abi-encode "f((bytes32,bytes32[],(bytes,address),(bytes,address),
   * bytes32[],address[],bytes32[][]))"` of the same values: the layout
   * `abi.encode(Args)` gives in `QuestVoteEnforcer.sol`.
   */
  const CAST_VECTOR: Hex = `0x${[
    "0000000000000000000000000000000000000000000000000000000000000020",
    "0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a",
    "00000000000000000000000000000000000000000000000000000000000000e0",
    "0000000000000000000000000000000000000000000000000000000000000120",
    "00000000000000000000000000000000000000000000000000000000000001a0",
    "0000000000000000000000000000000000000000000000000000000000000220",
    "0000000000000000000000000000000000000000000000000000000000000280",
    "00000000000000000000000000000000000000000000000000000000000002e0",
    "0000000000000000000000000000000000000000000000000000000000000001",
    "e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1",
    "0000000000000000000000000000000000000000000000000000000000000040",
    "0000000000000000000000002222222222222222222222222222222222222222",
    "000000000000000000000000000000000000000000000000000000000000000a",
    "3137393636383830303000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000040",
    "0000000000000000000000002222222222222222222222222222222222222222",
    "000000000000000000000000000000000000000000000000000000000000000a",
    "3137393732393237393900000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000002",
    "c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0",
    "dadadadadadadadadadadadadadadadadadadadadadadadadadadadadadadada",
    "0000000000000000000000000000000000000000000000000000000000000002",
    "0000000000000000000000002222222222222222222222222222222222222222",
    "0000000000000000000000002222222222222222222222222222222222222222",
    "0000000000000000000000000000000000000000000000000000000000000000",
  ].join("")}`;
  /** `abi.encode(Args)` of the enforcer on the quests, live on 1155 until the upgrade (`80641d26`). */
  const QUESTS_ENFORCER_ARGS_ABI = [
    {
      type: "tuple",
      components: [
        { name: "questId", type: "bytes32" },
        { name: "entryIds", type: "bytes32[]" },
        {
          name: "startsOn",
          type: "tuple",
          components: [
            { name: "timestamp", type: "bytes" },
            { name: "admin", type: "address" },
          ],
        },
        {
          name: "endsOn",
          type: "tuple",
          components: [
            { name: "timestamp", type: "bytes" },
            { name: "admin", type: "address" },
          ],
        },
      ],
    },
  ] as const;

  it("are the contract’s abi.encode(Args), with the path up to the DAO and an admin per hop", () => {
    const args = encodeQuestVoteArgs({
      questId: QUEST,
      entryIds: [E1],
      ...witnesses,
      votePath,
    });
    expect(args).toBe(CAST_VECTOR);
  });

  it("decode as the session, its entries, the witnesses, the path, its admins and no proof", () => {
    const [decoded] = decodeAbiParameters(
      ARGS_ABI,
      encodeQuestVoteArgs({
        questId: QUEST,
        entryIds: [E1, E2],
        ...witnesses,
        votePath,
      }),
    );
    expect(decoded).toEqual({
      sessionId: QUEST,
      entryIds: [E1, E2],
      startsOn: { timestamp: stringToHex("1796688000"), admin: ADMIN },
      endsOn: { timestamp: stringToHex("1797292799"), admin: ADMIN },
      path: [COLLECTION, DAO],
      hopAdmins: [ADMIN, ADMIN],
      proofs: [],
    });
  });

  it("read as its own args by the enforcer on the quests, which ignores the path (ADR 0157)", () => {
    const [decoded] = decodeAbiParameters(
      QUESTS_ENFORCER_ARGS_ABI,
      encodeQuestVoteArgs({
        questId: QUEST,
        entryIds: [E1, E2],
        ...witnesses,
        votePath,
      }),
    );
    expect(decoded).toEqual({
      questId: QUEST,
      entryIds: [E1, E2],
      startsOn: { timestamp: stringToHex("1796688000"), admin: ADMIN },
      endsOn: { timestamp: stringToHex("1797292799"), admin: ADMIN },
    });
  });

  it("carry empty witnesses on the owner’s path, which ignores them", () => {
    const [decoded] = decodeAbiParameters(
      ARGS_ABI,
      encodeQuestVoteArgs({ questId: QUEST, entryIds: [E1], votePath }),
    );
    expect(decoded.startsOn).toEqual({ timestamp: "0x", admin: zeroAddress });
    expect(decoded.endsOn).toEqual({ timestamp: "0x", admin: zeroAddress });
  });

  it("carry 1 to MAX_TERMS_PER_CALL = 32 entries, as the enforcer bounds one execution", () => {
    expect(MAX_TERMS_PER_CALL).toBe(32);
    const encode = (entryIds: Hex[]) =>
      encodeQuestVoteArgs({ questId: QUEST, entryIds, votePath });
    expect(() => encode(Array<Hex>(32).fill(E1))).not.toThrow();
    expect(() => encode(Array<Hex>(33).fill(E1))).toThrow(/32/);
    expect(() => encode([])).toThrow("One execution names 1 to 32 term ids");
  });

  it("refuse a witness that is not a timestamp the enforcer parses", () => {
    const bad = { timestamp: "1796688000.5", admin: ADMIN };
    expect(() =>
      encodeQuestVoteArgs({
        questId: QUEST,
        entryIds: [E1],
        startsOn: bad,
        endsOn: bad,
        votePath,
      }),
    ).toThrow(/timestamp/);
  });

  it("refuse a path without one admin per hop, which the enforcer reverts", () => {
    expect(() =>
      encodeQuestVoteArgs({
        questId: QUEST,
        entryIds: [E1],
        votePath: { path: [COLLECTION, DAO], hopAdmins: [ADMIN] },
      }),
    ).toThrow("One admin per hop: 1 for a path of 2");
  });

  it("refuse a path longer than MAX_PATH_HOPS = 8, which the enforcer reverts", () => {
    expect(MAX_PATH_HOPS).toBe(8);
    const path = Array<Hex>(9).fill(COLLECTION);
    expect(() =>
      encodeQuestVoteArgs({
        questId: QUEST,
        entryIds: [E1],
        votePath: { path, hopAdmins: Array<Address>(9).fill(ADMIN) },
      }),
    ).toThrow("A path has at most 8 hops, not 9");
  });
});

// @vitest-environment node
import { getAddress, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { failedRead } from "../test/failed-read";
import {
  deploymentProblems,
  enforcerManifest,
  IMPLEMENTATION_SLOT,
  listedAdmins,
  readBroadcast,
  readDeployedEnforcer,
  roleMembers,
  TIMELOCK_ROLES,
  type DeployedEnforcer,
  type EnforcerChainReads,
} from "./enforcer-manifest";
import { FRAMEWORK } from "./framework";
import { questVoteEnforcerDeployment } from "./quest-vote-enforcer";

const CHAIN_ID = 13579;
const VAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const PROXY: Address = "0x7A9Ec1d04904907De0ED7b6839CcdD59c3716AC9";
const IMPLEMENTATION: Address = "0x367761085BF3C12e5DA2Df99AC6E1a824612b8fb";
const TIMELOCK: Address = "0x4C2F7092C2aE51D986bEFEe378e50BD4dB99C901";
const SAFE: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const ADMIN: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const OTHER: Address = "0x868fE5943fc9F1f515b72601951eFA20B693Daf0";
const PROXY_TX: Hex =
  "0xf46ab438920fbaceed61d60089420041acb06a47ae227bf31e885d365618bf4a";
const DAO: Hex =
  "0xeb74150de43dd428e03d2b84d1b85154b9b06a075290156b7e2e42d2d06f2882";
const COLLECTION: Hex =
  "0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659";
const BEST_OF: Hex =
  "0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313";
/** The `is subdomain of` atom, by its 1155 id: 13579 has none until the graph script creates it. */
const SUBDOMAIN_OF: Hex =
  "0x8231a9d7296bb8d87902636a5e32730edabcb8c0855bed88577b1a8f18702eea";
/** The `is domain of` atom, by its 1155 id, as `DeployQuestVoteEnforcer.t.sol` pins it. */
const IS_DOMAIN_OF: Hex =
  "0x53ad70aad2c86e2912836eaaabfbb4e8bbf5c292ded67f46ff1113a66d311f83";
const STARTS_ON: Hex =
  "0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c";
const ENDS_ON: Hex =
  "0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6";
const HAS_VOTING_ACCOUNT: Hex =
  "0x91f97f294ff358ba6a5111ead8b145313e35721b58b1fa71c90a6d738085595e";
const HAS_DELEGATION_MANAGER: Hex =
  "0xbc43dff9e1f9a03ac5a2d97fe35794c6178ccc68e240f11645b24a71ba507a87";
const DAYS = 86_400n;

/**
 * The fields `readBroadcast` reads of the deploy script's record, as forge
 * 1.7.1 wrote it on a local fork of 13579 (2026-12-22): addresses lowercased,
 * block numbers in hex, and each creation's receipt naming the contract it
 * created. `commit` is the short hash forge records in a git tree.
 */
const tx = (hash: Hex, contractName: string, contractAddress: string) => ({
  hash,
  transactionType: "CREATE",
  contractName,
  contractAddress,
});
const receipt = (
  transactionHash: Hex,
  contractAddress: string,
  blockNumber: string,
  status = "0x1",
) => ({
  status,
  transactionHash,
  contractAddress,
  blockNumber,
});
const IMPL_TX: Hex =
  "0x97ca31f41ed54a8c870629cf79207fbd29a9682821db155382c40f91433089b4";
const TIMELOCK_TX: Hex =
  "0x2fb0a6e7c38c0f0e5b17dd85a2ef62b36439dcb3165013941df5f5ad4bf68b3b";
const BROADCAST = {
  transactions: [
    tx(IMPL_TX, "QuestVoteEnforcer", IMPLEMENTATION.toLowerCase()),
    tx(TIMELOCK_TX, "TimelockController", TIMELOCK.toLowerCase()),
    tx(PROXY_TX, "ERC1967Proxy", PROXY.toLowerCase()),
  ],
  receipts: [
    receipt(IMPL_TX, IMPLEMENTATION.toLowerCase(), "0x9c6326"),
    receipt(TIMELOCK_TX, TIMELOCK.toLowerCase(), "0x9c6327"),
    receipt(PROXY_TX, PROXY.toLowerCase(), "0x9c6328"),
  ],
  chain: CHAIN_ID,
  commit: "d7ef74e",
};

/**
 * The deployment as the deploy script makes it, read back on chain: the Safe
 * owns the admin list and pauses (ADR 0133), and the Timelock's delay is the
 * launch's 0 (ADR 0132).
 */
const DEPLOYED: DeployedEnforcer = {
  implementation: IMPLEMENTATION,
  multiVault: VAULT,
  delegationManager: FRAMEWORK.delegationManager,
  daoId: DAO,
  collectionId: COLLECTION,
  bestOfId: BEST_OF,
  subdomainOfId: SUBDOMAIN_OF,
  isDomainOfId: IS_DOMAIN_OF,
  startsOnId: STARTS_ON,
  endsOnId: ENDS_ON,
  delegateOpens: 3n * DAYS,
  delegateCloses: DAYS,
  owner: SAFE,
  timelock: TIMELOCK,
  pauser: SAFE,
  paused: false,
  admins: [ADMIN, OTHER],
  timelockDelay: 0n,
  timelockRoles: {
    proposers: [SAFE],
    cancellers: [SAFE],
    executors: [SAFE],
    admins: [TIMELOCK],
  },
};

describe("readBroadcast: the contracts the deploy script created, from forge's record (ADR 0127)", () => {
  it("names the proxy, its implementation, the Timelock and its block, the proxy's transaction and block, and the commit", () => {
    expect(readBroadcast(BROADCAST, CHAIN_ID)).toEqual({
      proxy: PROXY,
      implementation: IMPLEMENTATION,
      timelock: TIMELOCK,
      timelockBlock: 0x9c6327n,
      deployTx: PROXY_TX,
      deployBlock: 0x9c6328n,
      commit: "d7ef74e",
    });
  });

  it("takes each contract's transaction and block from the receipt that created it, whichever hash forge wrote beside it", () => {
    // Forge 1.7.1 wrote the Timelock's and the proxy's hashes against each
    // other's entries when both were mined in one block, on a fork of 1155
    // (2026-12-22). Their receipts still named the contracts they created.
    const [impl, timelock, proxy] = BROADCAST.transactions;
    const swapped = {
      ...BROADCAST,
      transactions: [
        impl,
        { ...timelock, hash: PROXY_TX },
        { ...proxy, hash: TIMELOCK_TX },
      ],
    };
    expect(readBroadcast(swapped, CHAIN_ID)).toMatchObject({
      timelockBlock: 0x9c6327n,
      deployTx: PROXY_TX,
      deployBlock: 0x9c6328n,
    });
  });

  it("refuses a record of another chain", () => {
    expect(() =>
      readBroadcast({ ...BROADCAST, chain: 1155 }, CHAIN_ID),
    ).toThrow("The broadcast record is of chain 1155, not 13579");
  });

  it("refuses a record that lacks one of the three contracts, or holds two", () => {
    const [impl, timelock, proxy] = BROADCAST.transactions;
    expect(() =>
      readBroadcast({ ...BROADCAST, transactions: [impl, timelock] }, CHAIN_ID),
    ).toThrow("The broadcast record creates 0 ERC1967Proxy, not one");
    expect(() =>
      readBroadcast(
        { ...BROADCAST, transactions: [impl, timelock, proxy, proxy] },
        CHAIN_ID,
      ),
    ).toThrow("The broadcast record creates 2 ERC1967Proxy, not one");
  });

  it("refuses a creation whose receipt failed or is missing", () => {
    const [implReceipt, timelockReceipt] = BROADCAST.receipts;
    expect(() =>
      readBroadcast(
        {
          ...BROADCAST,
          receipts: [
            implReceipt,
            timelockReceipt,
            receipt(PROXY_TX, PROXY.toLowerCase(), "0x9c6328", "0x0"),
          ],
        },
        CHAIN_ID,
      ),
    ).toThrow(`ERC1967Proxy's transaction ${PROXY_TX} did not succeed`);
    expect(() =>
      readBroadcast(
        { ...BROADCAST, receipts: [implReceipt, timelockReceipt] },
        CHAIN_ID,
      ),
    ).toThrow(`ERC1967Proxy's transaction ${PROXY_TX} did not succeed`);
  });

  it("refuses a record without the commit forge deployed from (ADR 0127)", () => {
    const { commit: _commit, ...withoutCommit } = BROADCAST;
    expect(() => readBroadcast(withoutCommit, CHAIN_ID)).toThrow(
      "The broadcast record names no commit: deploy from the repository",
    );
  });

  it("refuses what is not a broadcast record", () => {
    expect(() => readBroadcast({ transactions: "none" }, CHAIN_ID)).toThrow(
      "Not a forge broadcast record",
    );
  });
});

describe("deploymentProblems: what differs from the deploy script's deployment (ADRs 0110, 0119, 0122)", () => {
  const broadcast = readBroadcast(BROADCAST, CHAIN_ID);
  const problems = (changes: Partial<DeployedEnforcer>) =>
    deploymentProblems(
      broadcast,
      { ...DEPLOYED, ...changes },
      { multivault: VAULT },
    );

  it("finds none in a deployment as the script makes it", () => {
    expect(problems({})).toEqual([]);
  });

  it("names a proxy that points to another implementation than the record's", () => {
    expect(problems({ implementation: OTHER })).toEqual([
      `The proxy points to ${OTHER}, not to the implementation ${IMPLEMENTATION} the record created`,
    ]);
  });

  it("names a vault, a DelegationManager or offsets the script does not set", () => {
    expect(
      problems({
        multiVault: OTHER,
        delegationManager: OTHER,
        delegateOpens: DAYS,
        delegateCloses: 0n,
      }),
    ).toEqual([
      `MULTI_VAULT() is ${OTHER}, not the network's vault ${VAULT}`,
      `DELEGATION_MANAGER() is ${OTHER}, not the framework's ${FRAMEWORK.delegationManager}`,
      "DELEGATE_OPENS() is 86400, not 259200",
      "DELEGATE_CLOSES() is 0, not 86400",
    ]);
  });

  it("names a Timelock other than the record's, or a delay neither the launch's 0 nor the raised 7 days (ADR 0132)", () => {
    expect(problems({ timelock: OTHER, timelockDelay: DAYS })).toEqual([
      `timelock() is ${OTHER}, not the Timelock ${TIMELOCK} the record created`,
      "The Timelock's delay is 86400 seconds, neither the launch's 0 nor the raised 604800",
    ]);
  });

  it("accepts the 7 days the Safe raises the delay to (ADRs 0132, 0141)", () => {
    expect(problems({ timelockDelay: 7n * DAYS })).toEqual([]);
  });

  it("names an owner other than the pauser, since the script makes the DAO's Safe both (ADR 0133)", () => {
    expect(problems({ owner: OTHER })).toEqual([
      `owner() is ${OTHER}, not the pauser ${SAFE}: the deploy script makes the DAO's Safe both`,
    ]);
  });

  it("names a role of the Timelock held by any other account than the pauser, or an admin other than the Timelock itself", () => {
    expect(
      problems({
        timelockRoles: {
          proposers: [SAFE, OTHER],
          cancellers: [],
          executors: [SAFE],
          admins: [TIMELOCK, ADMIN],
        },
      }),
    ).toEqual([
      `The Timelock's proposers are ${SAFE}, ${OTHER}, not the pauser ${SAFE} alone`,
      `The Timelock's cancellers are none, not the pauser ${SAFE} alone`,
      `The Timelock's admins are ${TIMELOCK}, ${ADMIN}, not the Timelock alone`,
    ]);
  });

  it("names a paused enforcer", () => {
    expect(problems({ paused: true })).toEqual(["The enforcer is paused"]);
  });
});

describe("listedAdmins and roleMembers: the accounts the events leave listed", () => {
  it("keeps the admins whose last event lists them, in the order of that event", () => {
    expect(
      listedAdmins([
        { admin: ADMIN, listed: true },
        { admin: OTHER, listed: true },
        { admin: ADMIN, listed: false },
        { admin: SAFE, listed: true },
        { admin: ADMIN, listed: true },
      ]),
    ).toEqual([OTHER, SAFE, ADMIN]);
  });

  it("keeps each Timelock role's accounts granted and not revoked since", () => {
    expect(
      roleMembers([
        { role: TIMELOCK_ROLES.proposers, account: SAFE, granted: true },
        { role: TIMELOCK_ROLES.proposers, account: OTHER, granted: true },
        { role: TIMELOCK_ROLES.proposers, account: OTHER, granted: false },
        { role: TIMELOCK_ROLES.admins, account: TIMELOCK, granted: true },
      ]),
    ).toEqual({
      proposers: [SAFE],
      cancellers: [],
      executors: [],
      admins: [TIMELOCK],
    });
  });
});

describe("enforcerManifest: the manifest the app reads, from the deployment (ADRs 0111, 0126)", () => {
  const broadcast = readBroadcast(BROADCAST, CHAIN_ID);
  const predicates = {
    hasVotingAccountId: HAS_VOTING_ACCOUNT,
    hasDelegationManagerId: HAS_DELEGATION_MANAGER,
  };

  it("is read back by the app as the proxy's deployment, with the DAO level, the Timelock, the pauser and the admins", () => {
    const manifest = enforcerManifest({
      chainId: CHAIN_ID,
      broadcast,
      deployed: DEPLOYED,
      previous: undefined,
      predicates,
    });
    expect(
      questVoteEnforcerDeployment(
        CHAIN_ID,
        { [CHAIN_ID]: manifest },
        {
          multivault: VAULT,
        },
      ),
    ).toEqual({
      kind: "deployed",
      config: {
        chainId: CHAIN_ID,
        multivault: VAULT,
        enforcer: PROXY,
        daoId: DAO,
        collectionId: COLLECTION,
        bestOfId: BEST_OF,
        startsOnId: STARTS_ON,
        endsOnId: ENDS_ON,
      },
      deployBlock: 0x9c6328n,
      publisher: null,
      predicates,
      timelock: TIMELOCK,
      pauser: SAFE,
      // the admins a vote's path is tried with (ADR 0192)
      admins: [ADMIN, OTHER],
    });
  });

  it("records the implementation, the owner, the admins, the transaction and the commit", () => {
    expect(
      enforcerManifest({
        chainId: CHAIN_ID,
        broadcast,
        deployed: DEPLOYED,
        previous: undefined,
        predicates,
      }),
    ).toMatchObject({
      implementation: IMPLEMENTATION,
      delegationManager: FRAMEWORK.delegationManager,
      owner: SAFE,
      admins: [ADMIN, OTHER],
      deployTx: PROXY_TX,
      commit: "d7ef74e",
      delegateOpens: 259_200,
      delegateCloses: 86_400,
    });
  });

  it("records the `is subdomain of` id the graph script checks, and the Timelock's creation block the raise reads from (ADRs 0134, 0141)", () => {
    expect(
      enforcerManifest({
        chainId: CHAIN_ID,
        broadcast,
        deployed: DEPLOYED,
        previous: undefined,
        predicates,
      }),
    ).toMatchObject({ subdomainOfId: SUBDOMAIN_OF, timelockBlock: 0x9c6327 });
  });

  it("records the `is domain of` id the DAO's domains hang from it by (ADRs 0134, 0163)", () => {
    expect(
      enforcerManifest({
        chainId: CHAIN_ID,
        broadcast,
        deployed: DEPLOYED,
        previous: undefined,
        predicates,
      }),
    ).toMatchObject({ isDomainOfId: IS_DOMAIN_OF });
  });

  it("keeps what the deployment does not set from the previous manifest, and replaces the rest", () => {
    const previous = {
      chainId: CHAIN_ID,
      questVoteEnforcer: OTHER,
      deployBlock: 1,
      publisher: "0x0bCA5Bd498d089e4585c6e2D02dD73AAaE28A234",
      hasVotingAccountId: HAS_VOTING_ACCOUNT,
      hasDelegationManagerId: HAS_DELEGATION_MANAGER,
      predicateAtoms: { found: "2026-12-08" },
    };
    const manifest = enforcerManifest({
      chainId: CHAIN_ID,
      broadcast,
      deployed: DEPLOYED,
      previous,
      predicates: { hasVotingAccountId: null, hasDelegationManagerId: null },
    });
    expect(manifest).toMatchObject({
      questVoteEnforcer: PROXY,
      deployBlock: 0x9c6328,
      publisher: getAddress("0x0bCA5Bd498d089e4585c6e2D02dD73AAaE28A234"),
      hasVotingAccountId: HAS_VOTING_ACCOUNT,
      hasDelegationManagerId: HAS_DELEGATION_MANAGER,
      predicateAtoms: { found: "2026-12-08" },
    });
  });

  it("refuses predicates the graph names differently from the previous manifest", () => {
    expect(() =>
      enforcerManifest({
        chainId: CHAIN_ID,
        broadcast,
        deployed: DEPLOYED,
        previous: { hasVotingAccountId: HAS_DELEGATION_MANAGER },
        predicates,
      }),
    ).toThrow(
      `hasVotingAccountId is ${HAS_DELEGATION_MANAGER} in the manifest and ${HAS_VOTING_ACCOUNT} on the graph`,
    );
  });

  it("leaves out the predicates and the publisher nobody names", () => {
    const manifest = enforcerManifest({
      chainId: CHAIN_ID,
      broadcast,
      deployed: DEPLOYED,
      previous: undefined,
      predicates: { hasVotingAccountId: null, hasDelegationManagerId: null },
    });
    expect(manifest).not.toHaveProperty("publisher");
    expect(manifest).not.toHaveProperty("hasVotingAccountId");
    expect(manifest).not.toHaveProperty("hasDelegationManagerId");
  });
});

describe("readDeployedEnforcer: the proxy, its settings and its Timelock, read on chain", () => {
  const broadcast = readBroadcast(BROADCAST, CHAIN_ID);
  const getters: Record<string, unknown> = {
    MULTI_VAULT: VAULT,
    DELEGATION_MANAGER: FRAMEWORK.delegationManager,
    DAO_ID: DAO,
    COLLECTION_ID: COLLECTION,
    BEST_OF_ID: BEST_OF,
    SUBDOMAIN_OF_ID: SUBDOMAIN_OF,
    IS_DOMAIN_OF_ID: IS_DOMAIN_OF,
    STARTS_ON_ID: STARTS_ON,
    ENDS_ON_ID: ENDS_ON,
    DELEGATE_OPENS: 3n * DAYS,
    DELEGATE_CLOSES: DAYS,
    owner: SAFE,
    timelock: TIMELOCK,
    pauser: SAFE,
    paused: false,
    getMinDelay: 0n,
  };
  const calls: string[] = [];
  const log = (blockNumber: bigint, logIndex: number, args: object) => ({
    blockNumber,
    logIndex,
    args,
  });
  /** The chain, its getters answering as `answers` says; a getter the contract lacks reverts. */
  const chainWith = (answers: Record<string, unknown>) =>
    ({
      readContract: async ({
        address,
        functionName,
      }: {
        address: Address;
        functionName: string;
      }) => {
        const onTimelock = functionName === "getMinDelay";
        // a read on the wrong contract answers nothing, so the result differs
        if (address !== (onTimelock ? TIMELOCK : PROXY)) return undefined;
        if (!(functionName in answers))
          throw await failedRead({ reverts: "0x" }, "call");
        const answer = answers[functionName];
        // a getter whose answer is an error fails with it, as a node that cannot be reached does
        if (answer instanceof Error) throw answer;
        return answer;
      },
      getStorageAt: async ({
        address,
        slot,
      }: {
        address: Address;
        slot: Hex;
      }) => {
        return address === PROXY && slot === IMPLEMENTATION_SLOT
          ? `0x000000000000000000000000${IMPLEMENTATION.slice(2).toLowerCase()}`
          : undefined;
      },
      getContractEvents: async ({
        address,
        eventName,
        fromBlock,
      }: {
        address: Address;
        eventName: string;
        fromBlock: bigint;
      }) => {
        calls.push(`${eventName} ${address} from ${fromBlock}`);
        if (eventName === "AdminSet")
          return [
            log(0x9c6328n, 4, { admin: OTHER, listed: true }),
            log(0x9c6328n, 2, { admin: ADMIN, listed: true }),
          ];
        if (eventName === "RoleGranted")
          return [
            log(0x9c6327n, 0, {
              role: TIMELOCK_ROLES.admins,
              account: TIMELOCK,
            }),
            log(0x9c6327n, 1, {
              role: TIMELOCK_ROLES.proposers,
              account: SAFE,
            }),
            log(0x9c6327n, 2, {
              role: TIMELOCK_ROLES.cancellers,
              account: SAFE,
            }),
            log(0x9c6327n, 3, {
              role: TIMELOCK_ROLES.executors,
              account: SAFE,
            }),
            log(0x9c6330n, 0, {
              role: TIMELOCK_ROLES.proposers,
              account: OTHER,
            }),
          ];
        return [
          log(0x9c6331n, 0, { role: TIMELOCK_ROLES.proposers, account: OTHER }),
        ];
      },
      // the three methods the reader calls, typed by their use above
    }) as unknown as EnforcerChainReads;
  const client = chainWith(getters);

  it("reads what the deployment holds, the events in their chain order", async () => {
    expect(await readDeployedEnforcer(client, broadcast)).toEqual(DEPLOYED);
  });

  it("stops on an enforcer without IS_DOMAIN_OF_ID(), one deployed before v3 (ADR 0163)", async () => {
    const { IS_DOMAIN_OF_ID: _, ...beforeV3 } = getters;
    await expect(
      readDeployedEnforcer(chainWith(beforeV3), broadcast),
    ).rejects.toThrow(
      `Could not read IS_DOMAIN_OF_ID() at ${PROXY}: only an enforcer v3 has it (ADR 0163)`,
    );
  });

  it("keeps the node's own failure when IS_DOMAIN_OF_ID() fails for another reason than the contract's", async () => {
    const unreachable = {
      ...getters,
      IS_DOMAIN_OF_ID: new Error("HTTP request failed. Status: 429"),
    };
    const reading = readDeployedEnforcer(chainWith(unreachable), broadcast);
    await expect(reading).rejects.toThrow("HTTP request failed. Status: 429");
    await expect(reading).rejects.not.toThrow("only an enforcer v3 has it");
  });

  it("keeps a node's internal error, though viem gives it a revert's error", async () => {
    const failure = await failedRead(
      { error: { code: -32603, message: "Internal error" } },
      "call",
    );
    const failing = { ...getters, IS_DOMAIN_OF_ID: failure };
    await expect(
      readDeployedEnforcer(chainWith(failing), broadcast),
    ).rejects.toBe(failure);
  });

  it("reads the enforcer's events from the proxy's block and the Timelock's from its own", async () => {
    calls.length = 0;
    await readDeployedEnforcer(client, broadcast);
    expect(calls.sort()).toEqual([
      `AdminSet ${PROXY} from ${0x9c6328n}`,
      `RoleGranted ${TIMELOCK} from ${0x9c6327n}`,
      `RoleRevoked ${TIMELOCK} from ${0x9c6327n}`,
    ]);
  });
});

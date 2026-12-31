import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  getAddress,
  isAddressEqual,
  keccak256,
  parseAbi,
  slice,
  toHex,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { z } from "zod";

import { FRAMEWORK } from "./framework";
import {
  DELEGATE_CLOSES,
  DELEGATE_OPENS,
  questVoteEnforcerAbi,
  type AccountPredicates,
} from "./quest-vote-enforcer";

/**
 * The manifest of a `QuestVoteEnforcer` deployment, written from the
 * deployment itself (ADRs 0126, 0127): forge's broadcast record of
 * `contracts/script/DeployQuestVoteEnforcer.s.sol` names what it created, the
 * chain says what those contracts hold, and nothing is copied by hand.
 */

/**
 * Whether a failed read is the contract's own answer, a revert or no data at
 * all, and not a failure of the node or of the network.
 */
const isTheContractsAnswer = (error: unknown): boolean =>
  error instanceof BaseError &&
  error.walk(
    (e) =>
      e instanceof ContractFunctionRevertedError ||
      e instanceof ContractFunctionZeroDataError,
  ) !== null;

/** The Timelock's delay the deploy script sets on every chain (ADR 0132). */
const LAUNCH_DELAY = 0n;

/** The delay the Safe raises it to with `RaiseUpgradeDelay` (ADRs 0132, 0141). */
const RAISED_DELAY = 7n * 86_400n;

/** OpenZeppelin `TimelockController` 5.0's roles, by the id it keys them with. */
export const TIMELOCK_ROLES = {
  proposers: keccak256(toHex("PROPOSER_ROLE")),
  cancellers: keccak256(toHex("CANCELLER_ROLE")),
  executors: keccak256(toHex("EXECUTOR_ROLE")),
  admins: zeroHash,
} as const;

type TimelockRole = keyof typeof TIMELOCK_ROLES;

/** ERC-1967's implementation slot, `keccak256("eip1967.proxy.implementation") - 1`. */
export const IMPLEMENTATION_SLOT: Hex =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

/** The parts of OpenZeppelin `TimelockController` 5.0 the manifest reads. */
export const timelockAbi = parseAbi([
  "function getMinDelay() view returns (uint256)",
  "event RoleGranted(bytes32 indexed role, address indexed account, address indexed sender)",
  "event RoleRevoked(bytes32 indexed role, address indexed account, address indexed sender)",
]);

/** What the deploy script's broadcast record says it created. */
export interface BroadcastDeployment {
  /** The ERC-1967 proxy, the address every delegation names. */
  proxy: Address;
  implementation: Address;
  timelock: Address;
  /** The Timelock's creation block, where its role events start. */
  timelockBlock: bigint;
  /** The proxy's creation, which also ran `initialize`. */
  deployTx: Hex;
  deployBlock: bigint;
  /** The short commit hash forge deployed from (ADR 0127). */
  commit: string;
}

/** The deployment as read on chain. */
export interface DeployedEnforcer {
  /** The proxy's ERC-1967 implementation slot. */
  implementation: Address;
  multiVault: Address;
  delegationManager: Address;
  daoId: Hex;
  collectionId: Hex;
  bestOfId: Hex;
  /** The `is subdomain of` predicate a quest is filed with (ADR 0134). */
  subdomainOfId: Hex;
  /** The `is domain of` predicate the DAO's domains hang from it by, which only an enforcer v3 has (ADRs 0134, 0163). */
  isDomainOfId: Hex;
  startsOnId: Hex;
  endsOnId: Hex;
  delegateOpens: bigint;
  delegateCloses: bigint;
  owner: Address;
  timelock: Address;
  pauser: Address;
  paused: boolean;
  /** The admins the `AdminSet` events leave listed (`listedAdmins`). */
  admins: Address[];
  timelockDelay: bigint;
  /** Each role's accounts, from the Timelock's role events (`roleMembers`). */
  timelockRoles: Record<TimelockRole, Address[]>;
}

/** The manifest's JSON, the fields `enforcerManifestSchema` reads and those the deployment records beside them. */
export interface EnforcerManifest {
  chainId: number;
  multivault: Address;
  questVoteEnforcer: Address;
  implementation: Address;
  timelock: Address;
  /** The Timelock's creation block, where `RaiseUpgradeDelay` starts reading its logs (ADR 0141). */
  timelockBlock: number;
  pauser: Address;
  delegationManager: Address;
  daoId: Hex;
  collectionId: Hex;
  bestOfId: Hex;
  subdomainOfId: Hex;
  isDomainOfId: Hex;
  startsOnId: Hex;
  endsOnId: Hex;
  delegateOpens: number;
  delegateCloses: number;
  owner: Address;
  admins: Address[];
  deployTx: Hex;
  deployBlock: number;
  commit: string;
  publisher?: Address;
  hasVotingAccountId?: Hex;
  hasDelegationManagerId?: Hex;
  /** How the predicates were found and created, kept as the manifest wrote it. */
  predicateAtoms?: unknown;
}

const broadcastSchema = z.object({
  transactions: z.array(
    z.object({
      hash: z.string(),
      transactionType: z.string(),
      contractName: z.string().nullish(),
      contractAddress: z.string().nullish(),
    }),
  ),
  receipts: z.array(
    z.object({
      status: z.string(),
      transactionHash: z.string(),
      contractAddress: z.string().nullish(),
      blockNumber: z.string(),
    }),
  ),
  chain: z.number().int(),
  commit: z.string().nullish(),
});

/** The deploy script creates these three, in this order (ADR 0119). */
const CREATED = ["QuestVoteEnforcer", "TimelockController", "ERC1967Proxy"];

/**
 * The contracts the deploy script created on `chainId`, from forge's
 * `run-latest.json`, each with the receipt that names it as created: forge
 * 1.7.1 may write the hashes of two creations mined in one block against each
 * other's entries, while each receipt is the chain's answer for its own hash.
 */
export function readBroadcast(
  json: unknown,
  chainId: number,
): BroadcastDeployment {
  const parsed = broadcastSchema.safeParse(json);
  if (!parsed.success) throw new Error("Not a forge broadcast record");
  const record = parsed.data;
  if (record.chain !== chainId)
    throw new Error(
      `The broadcast record is of chain ${record.chain}, not ${chainId}`,
    );
  const [implementation, timelock, proxy] = CREATED.map((name) => {
    const creations = record.transactions.filter(
      (t) => t.transactionType === "CREATE" && t.contractName === name,
    );
    if (creations.length !== 1)
      throw new Error(
        `The broadcast record creates ${creations.length} ${name}, not one`,
      );
    const [{ hash, contractAddress }] = creations;
    const receipt = contractAddress
      ? record.receipts.find(
          (r) =>
            r.contractAddress?.toLowerCase() === contractAddress.toLowerCase(),
        )
      : undefined;
    if (receipt?.status !== "0x1" || !contractAddress)
      throw new Error(
        `${name}'s transaction ${receipt?.transactionHash ?? hash} did not succeed`,
      );
    return {
      address: getAddress(contractAddress),
      // a receipt's hash, read as the 32-byte hex forge writes
      hash: receipt.transactionHash as Hex,
      block: BigInt(receipt.blockNumber),
    };
  });
  if (!record.commit)
    throw new Error(
      "The broadcast record names no commit: deploy from the repository",
    );
  return {
    proxy: proxy.address,
    implementation: implementation.address,
    timelock: timelock.address,
    timelockBlock: timelock.block,
    deployTx: proxy.hash,
    deployBlock: proxy.block,
    commit: record.commit,
  };
}

/** The reads `readDeployedEnforcer` makes. */
export type EnforcerChainReads = Pick<
  PublicClient,
  "readContract" | "getStorageAt" | "getContractEvents"
>;

/** Events in the order the chain emitted them. */
const inChainOrder = <T extends { blockNumber: bigint; logIndex: number }>(
  logs: readonly T[],
) =>
  [...logs].sort((a, b) =>
    a.blockNumber === b.blockNumber
      ? a.logIndex - b.logIndex
      : a.blockNumber < b.blockNumber
        ? -1
        : 1,
  );

/** The deployment `broadcast` names, as the chain holds it now. */
export async function readDeployedEnforcer(
  client: EnforcerChainReads,
  broadcast: BroadcastDeployment,
): Promise<DeployedEnforcer> {
  const proxy = {
    address: broadcast.proxy,
    abi: questVoteEnforcerAbi,
  } as const;
  const timelock = { address: broadcast.timelock, abi: timelockAbi } as const;
  const [
    slot,
    multiVault,
    delegationManager,
    daoId,
    collectionId,
    bestOfId,
    subdomainOfId,
    isDomainOfId,
    startsOnId,
    endsOnId,
    delegateOpens,
    delegateCloses,
    owner,
    timelockAddress,
    pauser,
    paused,
    timelockDelay,
    adminEvents,
    granted,
    revoked,
  ] = await Promise.all([
    client.getStorageAt({
      address: broadcast.proxy,
      slot: IMPLEMENTATION_SLOT,
    }),
    client.readContract({ ...proxy, functionName: "MULTI_VAULT" }),
    client.readContract({ ...proxy, functionName: "DELEGATION_MANAGER" }),
    client.readContract({ ...proxy, functionName: "DAO_ID" }),
    client.readContract({ ...proxy, functionName: "COLLECTION_ID" }),
    client.readContract({ ...proxy, functionName: "BEST_OF_ID" }),
    client.readContract({ ...proxy, functionName: "SUBDOMAIN_OF_ID" }),
    client
      .readContract({ ...proxy, functionName: "IS_DOMAIN_OF_ID" })
      .catch((cause: unknown) => {
        // a node or a network that fails says nothing of the enforcer: its own error stands
        if (!isTheContractsAnswer(cause)) throw cause;
        throw new Error(
          `Could not read IS_DOMAIN_OF_ID() at ${broadcast.proxy}: only an enforcer v3 has it (ADR 0163)`,
          { cause },
        );
      }),
    client.readContract({ ...proxy, functionName: "STARTS_ON_ID" }),
    client.readContract({ ...proxy, functionName: "ENDS_ON_ID" }),
    client.readContract({ ...proxy, functionName: "DELEGATE_OPENS" }),
    client.readContract({ ...proxy, functionName: "DELEGATE_CLOSES" }),
    client.readContract({ ...proxy, functionName: "owner" }),
    client.readContract({ ...proxy, functionName: "timelock" }),
    client.readContract({ ...proxy, functionName: "pauser" }),
    client.readContract({ ...proxy, functionName: "paused" }),
    client.readContract({ ...timelock, functionName: "getMinDelay" }),
    client.getContractEvents({
      ...proxy,
      eventName: "AdminSet",
      fromBlock: broadcast.deployBlock,
      strict: true,
    }),
    client.getContractEvents({
      ...timelock,
      eventName: "RoleGranted",
      fromBlock: broadcast.timelockBlock,
      strict: true,
    }),
    client.getContractEvents({
      ...timelock,
      eventName: "RoleRevoked",
      fromBlock: broadcast.timelockBlock,
      strict: true,
    }),
  ]);
  if (!slot) throw new Error(`No implementation slot at ${broadcast.proxy}`);
  const roleEvents = inChainOrder([
    ...granted.map((e) => ({ ...e, granted: true })),
    ...revoked.map((e) => ({ ...e, granted: false })),
  ]);
  return {
    implementation: getAddress(slice(slot, 12)),
    multiVault: getAddress(multiVault),
    delegationManager: getAddress(delegationManager),
    daoId,
    collectionId,
    bestOfId,
    subdomainOfId,
    isDomainOfId,
    startsOnId,
    endsOnId,
    delegateOpens,
    delegateCloses,
    owner: getAddress(owner),
    timelock: getAddress(timelockAddress),
    pauser: getAddress(pauser),
    paused,
    admins: listedAdmins(
      inChainOrder(adminEvents).map((e) => ({
        admin: getAddress(e.args.admin),
        listed: e.args.listed,
      })),
    ),
    timelockDelay,
    timelockRoles: roleMembers(
      roleEvents.map((e) => ({
        role: e.args.role,
        account: getAddress(e.args.account),
        granted: e.granted,
      })),
    ),
  };
}

const list = (accounts: readonly Address[]) =>
  accounts.length ? accounts.join(", ") : "none";
const only = (accounts: readonly Address[], account: Address) =>
  accounts.length === 1 && isAddressEqual(accounts[0], account);

/**
 * What differs from the deployment the deploy script makes: an empty list
 * when the proxy, its settings and its Timelock are as the script sets them
 * (ADRs 0110, 0119, 0122, 0132, 0133). The delay may also be the 7 days the
 * Safe raised it to, so the manifest can be written again after the raise.
 */
export function deploymentProblems(
  broadcast: BroadcastDeployment,
  deployed: DeployedEnforcer,
  { multivault }: { multivault: Address },
): string[] {
  const problems: string[] = [];
  if (!isAddressEqual(deployed.implementation, broadcast.implementation))
    problems.push(
      `The proxy points to ${deployed.implementation}, not to the implementation ${broadcast.implementation} the record created`,
    );
  if (!isAddressEqual(deployed.multiVault, multivault))
    problems.push(
      `MULTI_VAULT() is ${deployed.multiVault}, not the network's vault ${multivault}`,
    );
  if (!isAddressEqual(deployed.delegationManager, FRAMEWORK.delegationManager))
    problems.push(
      `DELEGATION_MANAGER() is ${deployed.delegationManager}, not the framework's ${FRAMEWORK.delegationManager}`,
    );
  if (deployed.delegateOpens !== DELEGATE_OPENS)
    problems.push(
      `DELEGATE_OPENS() is ${deployed.delegateOpens}, not ${DELEGATE_OPENS}`,
    );
  if (deployed.delegateCloses !== DELEGATE_CLOSES)
    problems.push(
      `DELEGATE_CLOSES() is ${deployed.delegateCloses}, not ${DELEGATE_CLOSES}`,
    );
  if (!isAddressEqual(deployed.timelock, broadcast.timelock))
    problems.push(
      `timelock() is ${deployed.timelock}, not the Timelock ${broadcast.timelock} the record created`,
    );
  if (
    deployed.timelockDelay !== LAUNCH_DELAY &&
    deployed.timelockDelay !== RAISED_DELAY
  )
    problems.push(
      `The Timelock's delay is ${deployed.timelockDelay} seconds, neither the launch's ${LAUNCH_DELAY} nor the raised ${RAISED_DELAY}`,
    );
  if (!isAddressEqual(deployed.owner, deployed.pauser))
    problems.push(
      `owner() is ${deployed.owner}, not the pauser ${deployed.pauser}: the deploy script makes the DAO's Safe both`,
    );
  for (const role of ["proposers", "cancellers", "executors"] as const) {
    const accounts = deployed.timelockRoles[role];
    if (!only(accounts, deployed.pauser))
      problems.push(
        `The Timelock's ${role} are ${list(accounts)}, not the pauser ${deployed.pauser} alone`,
      );
  }
  if (!only(deployed.timelockRoles.admins, broadcast.timelock))
    problems.push(
      `The Timelock's admins are ${list(deployed.timelockRoles.admins)}, not the Timelock alone`,
    );
  if (deployed.paused) problems.push("The enforcer is paused");
  return problems;
}

/** The accounts whose last event lists them, in the order of that event. */
function lastListed<T>(
  events: readonly T[],
  account: (event: T) => Address,
  listed: (event: T) => boolean,
): Address[] {
  const accounts = new Map<string, Address>();
  for (const event of events) {
    const key = account(event).toLowerCase();
    accounts.delete(key);
    if (listed(event)) accounts.set(key, account(event));
  }
  return [...accounts.values()];
}

/** The admins the enforcer's `AdminSet` events leave listed, in the order of their last listing. */
export function listedAdmins(
  events: readonly { admin: Address; listed: boolean }[],
): Address[] {
  return lastListed(
    events,
    (e) => e.admin,
    (e) => e.listed,
  );
}

/** Each Timelock role's accounts, from its `RoleGranted` and `RoleRevoked` events in order. */
export function roleMembers(
  events: readonly { role: Hex; account: Address; granted: boolean }[],
): Record<TimelockRole, Address[]> {
  const of = (role: TimelockRole) =>
    lastListed(
      events.filter((e) => e.role.toLowerCase() === TIMELOCK_ROLES[role]),
      (e) => e.account,
      (e) => e.granted,
    );
  return {
    proposers: of("proposers"),
    cancellers: of("cancellers"),
    executors: of("executors"),
    admins: of("admins"),
  };
}

const keptSchema = z
  .object({
    publisher: z.string(),
    hasVotingAccountId: z.string(),
    hasDelegationManagerId: z.string(),
    predicateAtoms: z.unknown(),
  })
  .partial();

/**
 * The manifest of the deployment. The enforcer's fields come from the chain;
 * the publisher and the account predicates, which the deployment does not
 * set, are kept from `previous`, the manifest the deployment replaces, or
 * taken from the graph where it names none.
 */
export function enforcerManifest({
  chainId,
  broadcast,
  deployed,
  previous,
  predicates,
}: {
  chainId: number;
  broadcast: BroadcastDeployment;
  deployed: DeployedEnforcer;
  previous: unknown;
  /** The predicates as found on the graph, null where none is. */
  predicates: AccountPredicates;
}): EnforcerManifest {
  const kept = keptSchema.safeParse(previous ?? {});
  if (!kept.success) throw new Error("The previous manifest is malformed");
  const predicate = (key: keyof AccountPredicates): Hex | undefined => {
    // a term id the app's schema lowercases on read
    const inManifest = kept.data[key]?.toLowerCase() as Hex | undefined;
    const onGraph = predicates[key]?.toLowerCase() as Hex | undefined;
    if (inManifest && onGraph && inManifest !== onGraph)
      throw new Error(
        `${key} is ${inManifest} in the manifest and ${onGraph} on the graph`,
      );
    return inManifest ?? onGraph;
  };
  const optional = {
    publisher: kept.data.publisher && getAddress(kept.data.publisher),
    hasVotingAccountId: predicate("hasVotingAccountId"),
    hasDelegationManagerId: predicate("hasDelegationManagerId"),
    predicateAtoms: kept.data.predicateAtoms,
  };
  return {
    chainId,
    multivault: deployed.multiVault,
    questVoteEnforcer: broadcast.proxy,
    implementation: deployed.implementation,
    timelock: deployed.timelock,
    timelockBlock: Number(broadcast.timelockBlock),
    pauser: deployed.pauser,
    delegationManager: deployed.delegationManager,
    daoId: deployed.daoId,
    collectionId: deployed.collectionId,
    bestOfId: deployed.bestOfId,
    subdomainOfId: deployed.subdomainOfId,
    isDomainOfId: deployed.isDomainOfId,
    startsOnId: deployed.startsOnId,
    endsOnId: deployed.endsOnId,
    delegateOpens: Number(deployed.delegateOpens),
    delegateCloses: Number(deployed.delegateCloses),
    owner: deployed.owner,
    admins: deployed.admins,
    deployTx: broadcast.deployTx,
    deployBlock: Number(broadcast.deployBlock),
    commit: broadcast.commit,
    ...Object.fromEntries(
      Object.entries(optional).filter(([, value]) => value !== undefined),
    ),
  };
}

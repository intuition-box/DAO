import { readFileSync } from "node:fs";
import {
  createWalletClient,
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  stringToHex,
  zeroAddress,
  type Abi,
  type Address,
  type createTestClient,
  type Hex,
  type PublicClient,
  type Transport,
} from "viem";

import { loadQuestVoteEnforcer } from "../delegation/deployments";
import {
  questVoteEnforcerAbi,
  type QuestVoteEnforcerConfig,
} from "../delegation/quest-vote-enforcer";
import { multivaultV2Abi } from "../intuition/abi";
import {
  INTUITION_NETWORKS,
  intuitionMainnet,
  intuitionTestnet,
} from "../intuition/network";
import { voteForkSettings } from "./vote-fork-settings";

export const voteChain =
  voteForkSettings(process.env).chainId === 1155
    ? intuitionMainnet
    : intuitionTestnet;

/**
 * The setup reads the public RPC through the fork, which can take longer than
 * Vitest's default ten seconds. On 1155 it also deploys v3.
 */
export const VOTE_SETUP_TIMEOUT = 600_000;

/** Never use the upstream URL as the wallet transport. */
export async function checkVoteFork(
  url: string | undefined,
  client: Pick<PublicClient, "getChainId">,
  anvil: Pick<ReturnType<typeof createTestClient>, "getAutomine">,
): Promise<void> {
  if (
    !url ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)
  )
    throw new Error("FORK_RPC_URL must point to a local Anvil fork");
  const id = await client.getChainId();
  if (id !== voteChain.id)
    throw new Error(`Expected a fork of ${voteChain.id}, got ${id}`);
  if (!(await anvil.getAutomine())) throw new Error("Anvil must be automining");
}

export interface VoteQuest {
  id: Hex;
  entryA: Hex;
  entryB: Hex;
  startsOn: string;
  endsOn: string;
}

/**
 * Quests of the collection and two entries each, `(entry, best of, quest)`
 * term ids and schedule timestamps from 13579's indexer on 2026-12-08.
 * E2E, Y and Z share one schedule. W has its own.
 * The admin 0x0478…0F74 withdrew E2E's, Y's and Z's at block 9953419, and
 * filed none of them under the quests: the suite schedules and files them on
 * its fork.
 */
const TESTNET_QUESTS = {
  E2E: {
    id: "0x5a3b92868c5fe6b2fb5153022ed0977cd59b80a905158042864806cccb512322",
    entryA:
      "0x36098f5a2fc0e42d353e1ee5dedd3d39c34a2be4caba131ab6808e8742a3ce3b",
    entryB:
      "0xde10b63e7ff1899680129c7688d6bba0a4b4dcdc26688cd3841e910a486c047f",
    startsOn: "1796169600",
    endsOn: "1797033599",
  },
  Y: {
    id: "0xa8254390aa3dd7e68fd38a5e192872f6a490ed6c8adcdaf87444663da851e6d3",
    entryA:
      "0xb7f115a6884907d080f56d100541debec1577846dbddd6fa61c69cf8172395e9",
    entryB:
      "0xd8240a5e5a56996993186f96c024d5a030a0a78310514db045e0eb97d32eb059",
    startsOn: "1796169600",
    endsOn: "1797033599",
  },
  Z: {
    id: "0x48247e7c4eafb4eb6ca416bd17d2545ab93a8fcf7935f1d45fb63f15d2e038c8",
    entryA:
      "0x04d88a24d45df038b759747c5e0e7864b567d28ee4d122936a85e4d25b44f165",
    entryB:
      "0x33d593d7acc12af9cc8776fd8b589009d40d98b421fc242b7cd7e1fe87330a8a",
    startsOn: "1796169600",
    endsOn: "1797033599",
  },
  W: {
    id: "0x1c60bb00c33f779d7cd88a90b3eb853bb52770839fe3adf29e88da82b0a918f8",
    entryA:
      "0xaddaaa5ce206469fff82727af06d655a904f4abbb62ffbd021f00b1301b1d2a1",
    entryB:
      "0xb7992233ec050e60e3ac17c2237025c45780958cced07c106ab8ccb27d5967ed",
    startsOn: "1796256000",
    endsOn: "1796774399",
  },
} as const satisfies Record<string, VoteQuest>;

export type VoteQuests = Record<keyof typeof TESTNET_QUESTS, VoteQuest>;

export interface VoteFork {
  config: QuestVoteEnforcerConfig;
  /** Whoever may schedule a quest, the first one used by default. */
  admins: Address[];
  quests: VoteQuests;
}

export async function prepareVoteFork(
  client: PublicClient,
  transport: Transport,
): Promise<VoteFork> {
  if (voteChain.id === 1155) return mainnetVoteFork(client, transport);
  const deployment = loadQuestVoteEnforcer(
    voteChain.id,
    INTUITION_NETWORKS.testnet.multivault,
  );
  if (deployment.kind !== "deployed")
    throw new Error(`No QuestVoteEnforcer on 13579: ${deployment.kind}`);
  if (!deployment.admins.length)
    throw new Error("No schedule admin in deployments/13579.json");
  return {
    config: deployment.config,
    admins: deployment.admins,
    quests: TESTNET_QUESTS,
  };
}

/** Read only when a 1155 fork needs a fresh proxy (ADR 0163). */
function artifact(name: string) {
  const file = new URL(
    `../../../../contracts/out/${name}.sol/${name.split(".")[0]}.json`,
    import.meta.url,
  );
  try {
    // forge's own output: a wrong shape fails the deployment that reads it
    return JSON.parse(readFileSync(file, "utf8")) as {
      abi: Abi;
      bytecode: { object: Hex };
      deployedBytecode: { object: Hex };
    };
  } catch (cause) {
    throw new Error(
      `Cannot read ${name}. Run forge build in contracts/ first.`,
      { cause },
    );
  }
}

async function mainnetVoteFork(
  client: PublicClient,
  transport: Transport,
): Promise<VoteFork> {
  const chain = intuitionMainnet;
  const wallet = createWalletClient({ chain, transport });
  const [account] = await wallet.getAddresses();
  if (!account)
    throw new Error("The fork needs an unlocked Anvil test account");
  const sender = { account, chain, gas: 12_000_000n };
  const mined = async (hash: Hex) => {
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success")
      throw new Error(`Fork setup reverted: ${hash}`);
    return receipt;
  };

  // Ask the build for its pins by eth_call. Never run the script's broadcast.
  async function deployV3() {
    const script = artifact("DeployQuestVoteEnforcer.s");
    const settings = {
      abi: script.abi,
      address: zeroAddress,
      stateOverride: [
        { address: zeroAddress, code: script.deployedBytecode.object },
      ],
    };
    const pins = await client.readContract({
      ...settings,
      functionName: "mainnetConfig",
    });
    const safe = await client.readContract({
      ...settings,
      functionName: "MAINNET_SAFE",
    });
    const upgradeDelay = await client.readContract({
      ...settings,
      functionName: "UPGRADE_DELAY",
    });
    const deploy = async (name: string, args: unknown[] = []) => {
      const { abi, bytecode } = artifact(name);
      const receipt = await mined(
        await wallet.deployContract({
          ...sender,
          abi,
          bytecode: bytecode.object,
          args,
        }),
      );
      if (!receipt.contractAddress) throw new Error(`No address for ${name}`);
      return receipt.contractAddress;
    };
    const implementation = await deploy("QuestVoteEnforcer");
    const timelock = await deploy("TimelockController", [
      upgradeDelay,
      [safe],
      [safe],
      zeroAddress,
    ]);
    const init = encodeFunctionData({
      abi: artifact("QuestVoteEnforcer").abi,
      functionName: "initialize",
      args: [pins, safe, timelock, safe, [safe]],
    });
    return deploy("ERC1967Proxy", [implementation, init]);
  }

  const enforcer = process.env.FORK_V3_PROXY
    ? getAddress(process.env.FORK_V3_PROXY)
    : await deployV3();
  const proxy = { address: enforcer, abi: questVoteEnforcerAbi } as const;
  await client.readContract({ ...proxy, functionName: "IS_DOMAIN_OF_ID" });
  const [
    multivault,
    admin,
    daoId,
    collectionId,
    bestOfId,
    startsOnId,
    endsOnId,
  ] = await Promise.all([
    client.readContract({ ...proxy, functionName: "MULTI_VAULT" }),
    client.readContract({ ...proxy, functionName: "owner" }),
    client.readContract({ ...proxy, functionName: "DAO_ID" }),
    client.readContract({ ...proxy, functionName: "COLLECTION_ID" }),
    client.readContract({ ...proxy, functionName: "BEST_OF_ID" }),
    client.readContract({ ...proxy, functionName: "STARTS_ON_ID" }),
    client.readContract({ ...proxy, functionName: "ENDS_ON_ID" }),
  ]);
  if (
    !isAddressEqual(multivault, INTUITION_NETWORKS.mainnet.multivault) ||
    !(await client.readContract({
      ...proxy,
      functionName: "isAdmin",
      args: [admin],
    }))
  )
    throw new Error(
      `Expected the 1155 vault and the Safe as admin on v3 at ${enforcer}`,
    );
  const config: QuestVoteEnforcerConfig = {
    chainId: chain.id,
    enforcer,
    multivault,
    daoId,
    collectionId,
    bestOfId,
    startsOnId,
    endsOnId,
  };

  // Only the dates carry across. Create the quests and their entry triples
  // on this fork, so the same window and use-flag assertions apply.
  const vault = { address: multivault, abi: multivaultV2Abi } as const;
  const atomCost = await client.readContract({
    ...vault,
    functionName: "getAtomCost",
  });
  const tripleCost = await client.readContract({
    ...vault,
    functionName: "getTripleCost",
  });
  const names = ["E2E", "Y", "Z", "W"] as const;
  const data = [...names, "A", "B"].map((name) =>
    stringToHex(`vote fork: ${name}`),
  );
  const atoms = await client.simulateContract({
    ...sender,
    ...vault,
    functionName: "createAtoms",
    args: [data, data.map(() => atomCost)],
    value: BigInt(data.length) * atomCost,
  });
  await mined(await wallet.writeContract(atoms.request));
  const ids = atoms.result;
  const subjects = names.flatMap(() => [ids[4], ids[5]]);
  const entries = await client.simulateContract({
    ...sender,
    ...vault,
    functionName: "createTriples",
    args: [
      subjects,
      subjects.map(() => bestOfId),
      names.flatMap((_, i) => [ids[i], ids[i]]),
      subjects.map(() => tripleCost),
    ],
    value: BigInt(subjects.length) * tripleCost,
  });
  await mined(await wallet.writeContract(entries.request));
  const quests: VoteQuests = { ...TESTNET_QUESTS };
  names.forEach((name, i) => {
    quests[name] = {
      ...quests[name],
      id: ids[i],
      entryA: entries.result[2 * i],
      entryB: entries.result[2 * i + 1],
    };
  });
  return { config, admins: [admin], quests };
}

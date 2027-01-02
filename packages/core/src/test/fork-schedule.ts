import {
  createWalletClient,
  parseEther,
  stringToHex,
  type Address,
  type createTestClient,
  type Hex,
  type PublicClient,
  type Transport,
} from "viem";

import {
  questVoteEnforcerAbi,
  type QuestVoteEnforcerConfig,
} from "../delegation/quest-vote-enforcer";
import { multivaultV2Abi } from "../intuition/abi";
import { readDaoLink } from "../quests/dao-link";
import { safeScheduleCalls } from "../quests/safe-schedule";
import {
  planDateSchedule,
  timestampAtomText,
  utcDayEnd,
  utcDayStart,
} from "../quests/schedule";

/** Explicit gas: estimation on a forked Nitro chain is not to be trusted. */
const GAS = 3_000_000n;

/** The UTC day a timestamp atom's seconds fall on, "YYYY-MM-DD". */
const dayOf = (text: string) =>
  new Date(Number(text) * 1_000).toISOString().slice(0, 10);

/**
 * Schedules a quest on an anvil fork as a listed admin does, and
 * files it under the quests (ADRs 0002, 0011, 0134, 0154): the calls are the
 * Safe's schedule batch (`safeScheduleCalls`), sent one by one from the
 * admin's address through anvil's impersonation, so the enforcer reads the
 * dates and the quest's path as it reads a real schedule. For the fork
 * suites, whose quests 13579 no longer schedules and never filed under the
 * quests. `startsOn` and `endsOn` are the timestamp atoms' texts, the bounds
 * of two UTC days. Writes only to the fork.
 */
export async function scheduleOnFork(
  client: PublicClient,
  anvil: ReturnType<typeof createTestClient>,
  {
    transport,
    config,
    admin,
    questId,
    startsOn,
    endsOn,
  }: {
    /** the fork's, for the admin's transactions */
    transport: Transport;
    config: QuestVoteEnforcerConfig;
    admin: Address;
    questId: Hex;
    startsOn: string;
    endsOn: string;
  },
): Promise<void> {
  const chain = client.chain;
  if (chain?.id !== config.chainId)
    throw new Error(`Expected the schedule client on ${config.chainId}`);
  const startDay = dayOf(startsOn);
  const endDay = dayOf(endsOn);
  const texts = [
    timestampAtomText(utcDayStart(startDay)),
    timestampAtomText(utcDayEnd(endDay)),
  ];
  if (texts[0] !== startsOn || texts[1] !== endsOn)
    throw new Error(
      `${startsOn} to ${endsOn} is not the start of one UTC day to the end of another`,
    );
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const;
  const enforcer = {
    address: config.enforcer,
    abi: questVoteEnforcerAbi,
  } as const;
  const [subdomainOfId, daoId, curve, atomCost, tripleCost, atomIds, plan] =
    await Promise.all([
      client.readContract({ ...enforcer, functionName: "SUBDOMAIN_OF_ID" }),
      client.readContract({ ...enforcer, functionName: "DAO_ID" }),
      client.readContract({ ...vault, functionName: "getBondingCurveConfig" }),
      client.readContract({ ...vault, functionName: "getAtomCost" }),
      client.readContract({ ...vault, functionName: "getTripleCost" }),
      Promise.all(
        texts.map((text) =>
          client.readContract({
            ...vault,
            functionName: "calculateAtomId",
            args: [stringToHex(text)],
          }),
        ),
      ),
      planDateSchedule(client, {
        multivault: config.multivault,
        questId,
        admin,
        startsOnId: config.startsOnId,
        endsOnId: config.endsOnId,
        startDay,
        endDay,
        previous: [],
      }),
    ]);
  const curveId = curve.defaultCurveId;
  const claimId = await client.readContract({
    ...vault,
    functionName: "calculateTripleId",
    args: [questId, subdomainOfId, config.collectionId],
  });
  const [isClaimCreated, claimShares, daoLink] = await Promise.all([
    client.readContract({
      ...vault,
      functionName: "isTermCreated",
      args: [claimId],
    }),
    client.readContract({
      ...vault,
      functionName: "getShares",
      args: [admin, claimId, curveId],
    }),
    readDaoLink(client, {
      enforcer: config.enforcer,
      multivault: config.multivault,
      daoId,
      collectionId: config.collectionId,
      safe: admin,
      curveId,
    }),
  ]);
  const calls = safeScheduleCalls({
    multivault: config.multivault,
    safe: admin,
    questId,
    startsOnId: config.startsOnId,
    plan,
    atomIds: Object.fromEntries(texts.map((text, i) => [text, atomIds[i]])),
    curveId,
    atomCost,
    tripleCost,
    redeemShares: [],
    claim: {
      id: claimId,
      subdomainOfId,
      collectionId: config.collectionId,
      status: !isClaimCreated
        ? "missing"
        : claimShares > 0n
          ? "held"
          : "created",
    },
    daoLink:
      daoLink.kind === "not-read"
        ? undefined
        : {
            id: daoLink.id,
            isDomainOfId: daoLink.isDomainOfId,
            daoId,
            status: daoLink.kind,
          },
  });
  const value = calls.reduce((sum, call) => sum + call.value, 0n);
  await anvil.setBalance({
    address: admin,
    value:
      (await client.getBalance({ address: admin })) + value + parseEther("1"),
  });
  await anvil.impersonateAccount({ address: admin });
  try {
    const wallet = createWalletClient({
      chain,
      transport,
      account: admin,
    });
    for (const call of calls) {
      const hash = await wallet.sendTransaction({
        to: call.to,
        data: call.data,
        value: call.value,
        gas: GAS,
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success")
        throw new Error(`The fork refused to ${call.what}`);
    }
  } finally {
    await anvil.stopImpersonatingAccount({ address: admin });
  }
}

/**
 * Prepares the batch with which the DAO's Safe, the enforcer's only admin
 * (ADR 0139), schedules a quest (ADRs 0002, 0011, 0134): the timestamp atoms
 * and schedule triples its dates need, each link of the quest's path nobody
 * created, the vault's minimum FOR deposit for the Safe on both schedule
 * triples and on each link of the path the Safe holds none of, since the
 * enforcer on the domain tree refuses a link no listed admin holds (ADRs
 * 0154, 0189), and the redemption of the Safe's earlier schedule of the
 * quest, so that one stays. The path is the quest's claim
 * `(quest, is subdomain of, Intuition.box Quest)`, then
 * `(Intuition.box Quest, is domain of, DAO)` on an enforcer that reads it.
 *
 *   cd packages/core && bun scripts/schedule-quest-as-safe.ts --chain 1155|13579
 *     --enforcer address --safe address --quest id --start YYYY-MM-DD
 *     --end YYYY-MM-DD [--rpc url] [--out batch.json] [--simulate]
 *
 * Every id comes from the deployed enforcer's getters, so the batch schedules
 * what the enforcer reads. The script stops unless the enforcer runs against
 * the network's MultiVault, lists the Safe as an admin, and the quest is a
 * proposal of its collection, `(quest, best of, Intuition.box Quest)`. It
 * also stops while the Safe lets another account deposit or redeem for it on
 * the MultiVault, since that account schedules in its name (ADR 0198). The
 * Safe's earlier schedule comes from the indexer and is checked on chain;
 * other admins' schedules are not looked for, since the Safe is the only one.
 * The quest's reward is not part of the batch: the enforcer does not read it.
 *
 * Dry: it prints the calls, and with `--out` writes them in the Safe
 * Transaction Builder's format; it sends nothing. With `--simulate` and the
 * `--rpc` of a local anvil fork, it first runs the calls from the Safe's
 * address, then reads the schedule as the enforcer reads it: both dates held
 * by the Safe on the default curve, every link of the path created and held
 * by the Safe, the earlier schedule redeemed. It fails if one is not.
 */
import { writeFileSync } from "node:fs";
import {
  createPublicClient,
  formatEther,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  stringToHex,
  type Address,
  type Hex,
} from "viem";

import { readDelegationWindow } from "../src/delegation/delegation-window";
import { safeBatchFile } from "../src/delegation/enforcer-graph";
import { questVoteEnforcerAbi } from "../src/delegation/quest-vote-enforcer";
import { approvalLabel, readApprovals } from "../src/delegation/voting-account";
import { multivaultV2Abi } from "../src/intuition/abi";
import { gqlRequest } from "../src/intuition/graphql";
import {
  INTUITION_NETWORKS,
  setNetworkResolver,
} from "../src/intuition/network";
import { readDaoLink } from "../src/quests/dao-link";
import {
  foreignApprovals,
  safeScheduleCalls,
} from "../src/quests/safe-schedule";
import {
  findHeldScheduleTriples,
  planDateSchedule,
  timestampAtomText,
  utcDayEnd,
  utcDayStart,
} from "../src/quests/schedule";
import { runAsTheSafe } from "./safe-fork";

const USAGE =
  "usage: bun scripts/schedule-quest-as-safe.ts --chain 1155|13579 --enforcer address --safe address --quest id --start YYYY-MM-DD --end YYYY-MM-DD [--rpc url] [--out batch.json] [--simulate]";
const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const fail = (message: string): never => {
  console.error(`schedule-quest-as-safe: ${message}`);
  process.exit(1);
};
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const required = (name: string) =>
  option(name) ?? fail(`${name} is missing\n${USAGE}`);
const addressOption = (name: string): Address => {
  const value = required(name);
  // a mixed-case address must carry a valid checksum
  return isAddress(value)
    ? getAddress(value)
    : fail(`${name} ${value} is not an address`);
};
const isTermId = (value: string): value is Hex =>
  /^0x[0-9a-fA-F]{64}$/.test(value);

const SIMULATE = args.includes("--simulate");
const OUT = option("--out");
const RPC = option("--rpc");
if (SIMULATE && !RPC) fail("--simulate needs --rpc, the local fork's url");

const requested = Number(required("--chain"));
const network =
  Object.values(INTUITION_NETWORKS).find((n) => n.chain.id === requested) ??
  fail(`unknown chain ${requested}`);
setNetworkResolver(() => network.key);
const chainId = network.chain.id;
const MV = network.multivault;
const ENFORCER = addressOption("--enforcer");
const SAFE = addressOption("--safe");
const questOption = required("--quest");
const QUEST = isTermId(questOption)
  ? questOption
  : fail(`--quest ${questOption} is not a term id`);
const startDay = required("--start");
const endDay = required("--end");
const [startSec, endSec] = (() => {
  try {
    return [utcDayStart(startDay), utcDayEnd(endDay)];
  } catch (error) {
    return fail(messageOf(error));
  }
})();
if (endSec < startSec)
  fail(`the end day ${endDay} is before the start day ${startDay}`);

const trust = (wei: bigint) => `${formatEther(wei)} ${network.currencySymbol}`;
const utc = (seconds: bigint) =>
  new Date(Number(seconds) * 1000)
    .toISOString()
    .replace("T", " ")
    .replace(".000Z", " UTC");

const client = createPublicClient({
  chain: network.chain,
  transport: http(RPC, { timeout: 120_000 }),
});
const rpcChainId = await client.getChainId();
if (rpcChainId !== chainId)
  fail(`the RPC serves chain ${rpcChainId}, not ${chainId}`);
if ((await client.getCode({ address: ENFORCER })) === undefined)
  fail(`no contract at --enforcer ${ENFORCER}`);

// ------------------------------------------------------------------ what the enforcer reads

const enforcer = { address: ENFORCER, abi: questVoteEnforcerAbi } as const;
const [
  enforcerVault,
  daoId,
  collectionId,
  bestOfId,
  subdomainOfId,
  startsOnId,
  endsOnId,
  opens,
  closes,
  isSafeListed,
  isPaused,
] = await Promise.all([
  client.readContract({ ...enforcer, functionName: "MULTI_VAULT" }),
  client.readContract({ ...enforcer, functionName: "DAO_ID" }),
  client.readContract({ ...enforcer, functionName: "COLLECTION_ID" }),
  client.readContract({ ...enforcer, functionName: "BEST_OF_ID" }),
  client.readContract({ ...enforcer, functionName: "SUBDOMAIN_OF_ID" }),
  client.readContract({ ...enforcer, functionName: "STARTS_ON_ID" }),
  client.readContract({ ...enforcer, functionName: "ENDS_ON_ID" }),
  client.readContract({ ...enforcer, functionName: "DELEGATE_OPENS" }),
  client.readContract({ ...enforcer, functionName: "DELEGATE_CLOSES" }),
  client.readContract({ ...enforcer, functionName: "isAdmin", args: [SAFE] }),
  client.readContract({ ...enforcer, functionName: "paused" }),
]).catch((error: unknown) =>
  fail(
    `--enforcer ${ENFORCER} does not read as QuestVoteEnforcer: ${messageOf(error)}`,
  ),
);
if (!isAddressEqual(enforcerVault, MV))
  fail(
    `the enforcer runs against the MultiVault ${enforcerVault}, not the network's ${MV}`,
  );
if (!isSafeListed)
  fail(
    `the enforcer does not list the Safe ${SAFE} as an admin: its schedule would not count`,
  );

// The enforcer reads what an admin holds as the admin's decision, whoever
// deposited it (ADR 0198).
const [approvals, safeVotingAccount] = await Promise.all([
  readApprovals(client, { receiver: SAFE, multivault: MV }),
  client.readContract({
    ...enforcer,
    functionName: "votingAccountOf",
    args: [SAFE],
  }),
]).catch((error: unknown) =>
  fail(
    `could not read the Safe's approvals on the MultiVault: ${messageOf(error)}`,
  ),
);
const foreign = foreignApprovals(approvals, safeVotingAccount);
if (foreign.length)
  fail(
    `the Safe ${SAFE} lets ${foreign
      .map(
        ({ sender, approvalType }) =>
          `${sender} (${approvalLabel(approvalType)})`,
      )
      .join(
        ", ",
      )} act for it on the MultiVault: an account that may deposit for the Safe may have scheduled or filed in its name, and one that may redeem for it may have withdrawn its schedule. The Safe takes each approval back with approve(account, 0), checks what it holds, then this script runs again`,
  );
const takenBack = approvals.filter(({ approvalType }) => approvalType === 0);
if (takenBack.length)
  console.log(
    `note: the Safe approved ${takenBack
      .map(({ sender }) => sender)
      .join(
        ", ",
      )} on the MultiVault earlier and took it back; what was deposited for it then is still held`,
  );

const vault = { address: MV, abi: multivaultV2Abi } as const;
const tripleIdOf = (subject: Hex, predicate: Hex, object: Hex) =>
  client.readContract({
    ...vault,
    functionName: "calculateTripleId",
    args: [subject, predicate, object],
  });
const isCreated = (id: Hex) =>
  client.readContract({ ...vault, functionName: "isTermCreated", args: [id] });
if (!(await isCreated(await tripleIdOf(QUEST, bestOfId, collectionId))))
  fail(
    `${QUEST} is not a quest of the collection: no (quest, best of, Intuition.box Quest) claim`,
  );

// ------------------------------------------------------------------ the batch

const previous = await findHeldScheduleTriples(gqlRequest, {
  questId: QUEST,
  predicateIds: [startsOnId, endsOnId],
  admin: SAFE,
});
const plan = await planDateSchedule(client, {
  multivault: MV,
  questId: QUEST,
  admin: SAFE,
  startsOnId,
  endsOnId,
  startDay,
  endDay,
  previous,
});
const texts = [timestampAtomText(startSec), timestampAtomText(endSec)];
const [atomIdList, curve, atomCost, tripleCost, claimId] = await Promise.all([
  Promise.all(
    texts.map((text) =>
      client.readContract({
        ...vault,
        functionName: "calculateAtomId",
        args: [stringToHex(text)],
      }),
    ),
  ),
  client.readContract({ ...vault, functionName: "getBondingCurveConfig" }),
  client.readContract({ ...vault, functionName: "getAtomCost" }),
  client.readContract({ ...vault, functionName: "getTripleCost" }),
  tripleIdOf(QUEST, subdomainOfId, collectionId),
]);
const curveId = curve.defaultCurveId;
const sharesOf = (termId: Hex) =>
  client.readContract({
    ...vault,
    functionName: "getShares",
    args: [SAFE, termId, curveId],
  });
const redeemShares = await Promise.all(
  plan.redeem.map(async (termId) => ({
    termId,
    shares: await client.readContract({
      ...vault,
      functionName: "maxRedeem",
      args: [SAFE, termId, curveId],
    }),
  })),
);
const [isClaimCreated, claimShares, daoLink] = await Promise.all([
  isCreated(claimId),
  sharesOf(claimId),
  readDaoLink(client, {
    enforcer: ENFORCER,
    multivault: MV,
    daoId,
    collectionId,
    safe: SAFE,
    curveId,
  }).catch((error: unknown) =>
    fail(`the link from the quests to the DAO: ${messageOf(error)}`),
  ),
]);
const calls = safeScheduleCalls({
  multivault: MV,
  safe: SAFE,
  questId: QUEST,
  startsOnId,
  plan,
  atomIds: Object.fromEntries(texts.map((text, i) => [text, atomIdList[i]])),
  curveId,
  atomCost,
  tripleCost,
  redeemShares,
  claim: {
    id: claimId,
    subdomainOfId,
    collectionId,
    status: !isClaimCreated ? "missing" : claimShares > 0n ? "held" : "created",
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
/** The links the Safe must hold once the batch has run, as the batch's lines name them. */
const path = [
  { id: claimId, label: "(quest, is subdomain of, Intuition.box Quest)" },
  ...(daoLink.kind === "not-read"
    ? []
    : [{ id: daoLink.id, label: "(Intuition.box Quest, is domain of, DAO)" }]),
];
const total = calls.reduce((sum, { value }) => sum + value, 0n);

// ------------------------------------------------------------------ the report

const start = BigInt(startSec);
const end = BigInt(endSec);
const opensAt = start + opens;
const closesAt = end - closes;
const now = (await client.getBlock()).timestamp;
console.log(`The quest ${QUEST}, scheduled by the Safe ${SAFE}`);
console.log(`on the enforcer ${ENFORCER} (chain ${chainId}):`);
console.log(`  starts ${utc(start)}, ends ${utc(end)}`);
console.log(`  delegated votes from ${utc(opensAt)} to ${utc(closesAt)}`);
if (opensAt > closesAt)
  console.log("  warning: the quest is too short to have a delegation window");
else if (closesAt < now)
  console.log(
    `  warning: the window closed before the latest block (${utc(now)}): no delegated vote will count`,
  );
if (isPaused)
  console.log(
    "  warning: the enforcer is paused: no delegated vote counts until the Safe unpauses it",
  );
console.log(
  `  the Safe's earlier schedule triples of the quest: ${previous.length} per the indexer, ${plan.redeem.length} still held on chain`,
);

if (!calls.length) {
  console.log("The Safe already holds this schedule: nothing to batch.");
  process.exit(0);
}
console.log(
  `The Safe's batch, ${calls.length} call(s) in this order, ${trust(total)} in all:`,
);
calls.forEach((call, i) => {
  console.log(`${i + 1}. ${call.what}`);
  console.log(`   to    ${call.to}`);
  console.log(`   value ${call.value} wei (${trust(call.value)})`);
  console.log(`   data  ${call.data}`);
});
const balance = await client.getBalance({ address: SAFE });
console.log(
  `The Safe ${SAFE} holds ${trust(balance)}; the batch needs ${trust(total)}.`,
);
if (OUT) {
  writeFileSync(
    OUT,
    `${JSON.stringify(safeBatchFile(chainId, SAFE, calls, Date.now(), "Schedule a quest"), null, 2)}\n`,
  );
  console.log(`Wrote the batch to ${OUT}.`);
}
if (SIMULATE) await simulate();
else
  console.log(
    "Not simulated: run it with --simulate against a local fork before signing.",
  );
process.exit(0);

/** Runs the batch from the Safe's address on the local fork, then reads the schedule as the enforcer does. */
async function simulate() {
  await runAsTheSafe({
    rpc: RPC ?? fail("--simulate needs --rpc, the local fork's url"),
    chain: network.chain,
    multivault: MV,
    safe: SAFE,
    calls,
    trust,
  }).catch((error: unknown) => fail(messageOf(error)));
  const window = await readDelegationWindow(client, {
    config: {
      chainId,
      multivault: MV,
      enforcer: ENFORCER,
      daoId,
      collectionId,
      bestOfId,
      startsOnId,
      endsOnId,
    },
    questId: QUEST,
    candidates: {
      startsOn: [{ timestamp: texts[0], admin: SAFE, seconds: startSec }],
      endsOn: [{ timestamp: texts[1], admin: SAFE, seconds: endSec }],
    },
  });
  if (window.kind !== "scheduled")
    fail(
      "after the batch on the fork, the enforcer does not read the Safe's schedule",
    );
  for (const id of plan.redeem)
    if ((await sharesOf(id)) > 0n)
      fail(
        `after the batch on the fork, the Safe still holds shares on the earlier schedule triple ${id}`,
      );
  for (const { id, label } of path) {
    if (!(await isCreated(id)))
      fail(
        `after the batch on the fork, nobody created the link ${label} ${id}: the enforcer on the domain tree would refuse every vote (LinkMissing)`,
      );
    if ((await sharesOf(id)) === 0n)
      fail(
        `after the batch on the fork, the Safe holds no shares on the link ${label} ${id}: the enforcer on the domain tree would refuse every vote (LinkNotHeld)`,
      );
  }
  console.log(
    `Simulated as the Safe on the fork: the enforcer reads the Safe's schedule, the Safe holds ${path.length === 1 ? "the quest's claim" : "every link of the quest's path"} and no earlier schedule.`,
  );
}

/**
 * Sets the Intuition Box DAO up on Intuition MAINNET (1155), from one OWS
 * wallet: the quest ontology's atoms, the delegation predicates, the
 * QuestVoteEnforcer, the first two quests with their schedule and reward, and
 * the DAO's values.
 *
 *   cd packages/core && bun --env-file=../../apps/web/.env scripts/setup-mainnet.ts          # dry run
 *   cd packages/core && bun --env-file=../../apps/web/.env scripts/setup-mainnet.ts --send   # sends
 *
 * A dry run pins (IPFS, no chain write), reads the chain and simulates what it
 * can; it sends nothing. Every transaction is signed by OWS without
 * broadcasting, its signer recovered and checked, and only then sent.
 * Re-runnable: what exists is reused.
 *
 * Needs INTUITION_PIN_API_KEY and the OWS wallet `MAINNET_WALLET` (default
 * "trust-testing-account1", index 0). Needs `forge build` in contracts/.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient,
  encodeDeployData,
  encodeFunctionData,
  formatEther,
  getAddress,
  getContractAddress,
  http,
  parseAbi,
  parseEther,
  recoverTransactionAddress,
  serializeTransaction,
  stringToHex,
  type Abi,
  type Address,
  type Hex,
  type TransactionSerializableEIP1559,
} from "viem";

import { DAO_CLAIMS, DAO_LABEL } from "../src/dao/claims";
import { findCanonicalAtomByLabel } from "../src/intuition/atoms";
import {
  INTUITION_NETWORKS,
  setNetworkResolver,
} from "../src/intuition/network";
import {
  findHeldScheduleTriples,
  planDateSchedule,
} from "../src/quests/schedule";
import { VALUES } from "./dao-values";

setNetworkResolver(() => "mainnet");
const NETWORK = INTUITION_NETWORKS.mainnet;
/** A local fork's RPC (anvil --fork-url …): the whole run is sent there, nothing reaches mainnet. */
const FORK_RPC = process.env.FORK_RPC;
const SEND = process.argv.includes("--send") || Boolean(FORK_RPC);
/** The enforcer and its delegation predicates wait for the DAO domain rework (spec/plan/dao-delegation-domain.md). */
const WITH_ENFORCER = process.argv.includes("--with-enforcer");
const WALLET = process.env.MAINNET_WALLET ?? "trust-testing-account1";
const INDEX = Number(process.env.MAINNET_WALLET_INDEX ?? 0);
const EXPECTED = getAddress("0x868fE5943fc9F1f515b72601951eFA20B693Daf0");
const MV = NETWORK.multivault;
const PIN_API = "https://pin.intuition.systems/v1/graphql";
const QUESTS_REPO = "https://github.com/intuition-box/quests";
/** FOR stake on each value claim, on top of the triple's creation cost. */
const VALUE_STAKE = parseEther("0.01");
/** ADR 0008: 3 days after the start, 1 day before the end. */
const DELEGATE_OPENS = 3n * 86_400n;
const DELEGATE_CLOSES = 86_400n;

const QUESTS = [
  {
    name: "Give actionable feedback",
    description:
      "Use dao.intuition.box, atlas.box, the Intuition docs (v2 beta) or the onboarding at learn.intuition.box, ideally with someone new to it. Document one obstacle with evidence, and recommend one specific improvement.",
    url: `${QUESTS_REPO}/blob/main/quests/001-give-actionable-feedback.md`,
    start: "2026-12-21",
    end: "2026-12-27",
  },
  {
    name: "Implement a feedback",
    description:
      "Pick a feedback from quest 1, implement it, and open a pull request on the product's repository. Link the pull request.",
    url: `${QUESTS_REPO}/blob/main/quests/002-implement-a-feedback.md`,
    start: "2026-12-28",
    end: "2027-01-03",
  },
];
const REWARDS: Array<[string, string]> = [
  ["total cash prize", "250 USDC"],
  ["First Place", "125 USDC"],
  ["Second Place", "75 USDC"],
  ["Third Place", "50 USDC"],
];

const abi = parseAbi([
  "function getAtomCost() view returns (uint256)",
  "function getTripleCost() view returns (uint256)",
  "function calculateAtomId(bytes data) pure returns (bytes32)",
  "function calculateTripleId(bytes32 s, bytes32 p, bytes32 o) pure returns (bytes32)",
  "function isTermCreated(bytes32 id) view returns (bool)",
  "function getBondingCurveConfig() view returns ((address registry, uint256 defaultCurveId))",
  "function previewDeposit(bytes32 termId, uint256 curveId, uint256 assets) view returns (uint256 shares, uint256 assetsAfterFees)",
  "function createAtoms(bytes[] atomDatas, uint256[] assets) payable returns (bytes32[])",
  "function createTriples(bytes32[] s, bytes32[] p, bytes32[] o, uint256[] assets) payable returns (bytes32[])",
  "function depositBatch(address receiver, bytes32[] termIds, uint256[] curveIds, uint256[] assets, uint256[] minShares) payable returns (uint256[])",
]);
const client = createPublicClient({
  chain: NETWORK.chain,
  transport: http(FORK_RPC, { timeout: 180_000 }),
});
const read = <T>(functionName: string, args: unknown[] = []) =>
  client.readContract({
    address: MV,
    abi,
    functionName: functionName as never,
    args: args as never,
  }) as Promise<T>;

// ------------------------------------------------------------------ signing

/** OWS signs without broadcasting; the signed transaction is put together here. */
function owsSign(tx: TransactionSerializableEIP1559): Hex {
  const out = execFileSync(
    "ows",
    [
      "sign",
      "tx",
      "--wallet",
      WALLET,
      "--index",
      String(INDEX),
      "--chain",
      `eip155:${NETWORK.chain.id}`,
      "--tx",
      serializeTransaction(tx),
      "--json",
    ],
    { encoding: "utf8" },
  );
  const json = JSON.parse(
    out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1),
  ) as { signature?: string; recovery_id?: number };
  const signature = json.signature?.replace(/^0x/, "");
  if (!signature || signature.length < 128 || json.recovery_id === undefined)
    throw new Error("OWS returned no signature.");
  return serializeTransaction(tx, {
    r: `0x${signature.slice(0, 64)}`,
    s: `0x${signature.slice(64, 128)}`,
    yParity: json.recovery_id,
  });
}

// The signer, read from a probe signature (never sent): it must be account 1.
const from = await recoverTransactionAddress({
  serializedTransaction: owsSign({
    chainId: NETWORK.chain.id,
    type: "eip1559",
    to: MV,
    nonce: 0,
    gas: 21_000n,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
    value: 0n,
  }) as never,
});
if (from !== EXPECTED)
  throw new Error(`${WALLET} signs as ${from}, expected ${EXPECTED}`);

let total = 0n;
let txCount = 0;
const pending: string[] = [];

/**
 * Sends one transaction (or, in a dry run, simulates it when its inputs exist
 * already). `to` undefined deploys `data`. Returns the receipt's contract
 * address on a deployment.
 */
async function send(
  what: string,
  data: Hex,
  value: bigint,
  {
    to = MV,
    dependsOnEarlier = false,
  }: { to?: Address | null; dependsOnEarlier?: boolean } = {},
): Promise<Address | undefined> {
  txCount++;
  total += value;
  console.log(`  tx ${txCount}: ${what} (${formatEther(value)} TRUST)`);
  if (!SEND) {
    if (dependsOnEarlier) {
      console.log("    simulation: after the transactions above");
      pending.push(what);
      return undefined;
    }
    try {
      await client.call({ account: from, to: to ?? undefined, data, value });
      console.log("    simulation: ok");
    } catch (e) {
      console.log(
        `    simulation: FAILS ${(e as Error).message.split("\n")[0]}`,
      );
    }
    return undefined;
  }
  const [nonce, gas, fees] = await Promise.all([
    client.getTransactionCount({ address: from, blockTag: "pending" }),
    client.estimateGas({ account: from, to: to ?? undefined, data, value }),
    client.estimateFeesPerGas(),
  ]);
  const tx: TransactionSerializableEIP1559 = {
    chainId: NETWORK.chain.id,
    type: "eip1559",
    ...(to ? { to } : {}),
    data,
    value,
    nonce,
    gas: (gas * 12n) / 10n,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
  };
  const signed = owsSign(tx);
  const signer = await recoverTransactionAddress({
    serializedTransaction: signed as never,
  });
  if (signer !== from) throw new Error(`Signed by ${signer}, not ${from}`);
  const hash = await client.sendRawTransaction({
    serializedTransaction: signed,
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success")
    throw new Error(`${what} reverted: ${hash}`);
  console.log(`    ✓ ${hash}`);
  return (
    receipt.contractAddress ??
    (to ? undefined : getContractAddress({ from, nonce: BigInt(nonce) }))
  );
}

// ------------------------------------------------------------------ atoms

type Thing = { name: string; description?: string; url?: string };
const pinned = new Map<string, string>();
async function pin(t: Thing): Promise<string> {
  const key = JSON.stringify(t);
  const known = pinned.get(key);
  if (known) return known;
  const res = await fetch(PIN_API, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: process.env.INTUITION_PIN_API_KEY ?? "",
    },
    body: JSON.stringify({
      query: "mutation($t: PinThingInput!) { pinThing(thing: $t) { uri } }",
      variables: {
        t: {
          name: t.name,
          description: t.description ?? "",
          image: "",
          url: t.url ?? "",
        },
      },
    }),
  });
  const body = (await res.json()) as { data?: { pinThing?: { uri?: string } } };
  const uri = body.data?.pinThing?.uri;
  if (!uri) throw new Error(`Pin failed for "${t.name}"`);
  pinned.set(key, uri);
  return uri;
}

const created = new Set<Hex>();
const exists = async (id: Hex) =>
  created.has(id) || (await read<boolean>("isTermCreated", [id]));

/** Atom ids for the data, creating the missing ones in one transaction. */
async function atomsFromData(datas: Hex[], labels: string[], what: string) {
  const ids = await Promise.all(
    datas.map((d) => read<Hex>("calculateAtomId", [d])),
  );
  const missing = [
    ...new Map(
      (
        await Promise.all(
          ids.map(async (id, i) => [id, i, await exists(id)] as const),
        )
      )
        .filter(([, , e]) => !e)
        .map(([id, i]) => [id, i] as const),
    ).values(),
  ];
  for (const [i, id] of ids.entries())
    console.log(
      `    ${labels[i]}: ${id}${missing.includes(i) ? " (new)" : " (exists)"}`,
    );
  if (missing.length) {
    const cost = await read<bigint>("getAtomCost");
    await send(
      `create ${missing.length} atom(s): ${what}`,
      encodeFunctionData({
        abi,
        functionName: "createAtoms",
        args: [missing.map((i) => datas[i]), missing.map(() => cost)],
      }),
      cost * BigInt(missing.length),
    );
    for (const i of missing) created.add(ids[i]);
  }
  return ids;
}
const thingAtoms = async (things: Thing[], what: string) =>
  atomsFromData(
    (await Promise.all(things.map(pin))).map((u) => stringToHex(u)),
    things.map((t) => t.name),
    what,
  );

/** Triple ids, creating the missing ones in one transaction; `extra` is deposited FOR on each new one. */
async function triples(list: Array<[Hex, Hex, Hex]>, what: string, extra = 0n) {
  const ids = await Promise.all(
    list.map((t) => read<Hex>("calculateTripleId", t)),
  );
  const missing = [
    ...new Map(
      (
        await Promise.all(
          ids.map(async (id, i) => [id, i, await exists(id)] as const),
        )
      )
        .filter(([, , e]) => !e)
        .map(([id, i]) => [id, i] as const),
    ).values(),
  ];
  if (missing.length) {
    const cost = (await read<bigint>("getTripleCost")) + extra;
    const pick = (k: 0 | 1 | 2) => missing.map((i) => list[i][k]);
    // its atoms may be new in this run: a dry run can't simulate it then
    const dependsOnEarlier = missing.some((i) =>
      list[i].some((t) => created.has(t)),
    );
    await send(
      `create ${missing.length} triple(s): ${what}`,
      encodeFunctionData({
        abi,
        functionName: "createTriples",
        args: [pick(0), pick(1), pick(2), missing.map(() => cost)],
      }),
      cost * BigInt(missing.length),
      { dependsOnEarlier },
    );
    for (const i of missing) created.add(ids[i]);
  } else console.log(`  ${what}: all exist`);
  return ids;
}

// ------------------------------------------------------------------ run

if (!process.env.INTUITION_PIN_API_KEY)
  throw new Error("INTUITION_PIN_API_KEY is not set");
const balance = await client.getBalance({ address: from });
const curveId = (
  await read<{ defaultCurveId: bigint }>("getBondingCurveConfig")
).defaultCurveId;
console.log(
  `${FORK_RPC ? `Rehearsal on a fork (${FORK_RPC}) of` : SEND ? "SENDING on" : "Dry run on"} ${NETWORK.chain.name} (${NETWORK.chain.id})\n  signer ${from} (${WALLET}, index ${INDEX}), ${formatEther(balance)} TRUST`,
);

console.log("\n1. The quest ontology");
const [bestOf, collection, startsOn, endsOn] = await thingAtoms(
  [
    { name: "best of" },
    { name: "Intuition.box Quest", url: QUESTS_REPO },
    { name: "starts_on" },
    { name: "ends_on" },
  ],
  "ontology",
);

async function deployEnforcer() {
  console.log("\n2. QuestVoteEnforcer (owner and only admin: the signer)");
  const [hasVotingAccount, hasDelegationManager] = await thingAtoms(
    [{ name: "has voting account" }, { name: "has delegation manager" }],
    "delegation predicates",
  );
  const artifact = JSON.parse(
    readFileSync(
      new URL(
        "../../../contracts/out/QuestVoteEnforcer.sol/QuestVoteEnforcer.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as { abi: Abi; bytecode: { object: Hex } };
  const config = {
    multiVault: MV,
    collectionId: collection,
    bestOfId: bestOf,
    startsOnId: startsOn,
    endsOnId: endsOn,
    delegateOpens: DELEGATE_OPENS,
    delegateCloses: DELEGATE_CLOSES,
  };
  const admins = [from];
  const deployNonce =
    BigInt(await client.getTransactionCount({ address: from })) +
    BigInt(txCount);
  const enforcer =
    (await send(
      "deploy QuestVoteEnforcer",
      encodeDeployData({
        abi: artifact.abi,
        bytecode: artifact.bytecode.object,
        args: [config, from, admins],
      }),
      0n,
      { to: null, dependsOnEarlier: true },
    )) ?? getContractAddress({ from, nonce: deployNonce });
  console.log(
    `    address ${enforcer}${SEND ? "" : " (expected, if no other transaction goes first)"}`,
  );

  return { enforcer, admins, hasVotingAccount, hasDelegationManager };
}
const deployed = WITH_ENFORCER ? await deployEnforcer() : null;
if (!deployed)
  console.log("\n2. QuestVoteEnforcer: skipped (pass --with-enforcer)");

console.log("\n3. Quests 1 and 2: proposals, schedule, reward");
const questIds = await thingAtoms(
  QUESTS.map(({ name, description, url }) => ({ name, description, url })),
  "quests",
);
await triples(
  questIds.map((q) => [q, bestOf, collection]),
  "quest proposals",
);
const rewardIds = await thingAtoms(
  REWARDS.flatMap(([p, o]) => [{ name: p }, { name: o }]),
  "reward labels",
);
const stakes: Hex[] = [];
let scheduleStake = 0n;
for (const [i, q] of QUESTS.entries()) {
  const plan = await planDateSchedule(client as never, {
    multivault: MV,
    questId: questIds[i],
    admin: from,
    startsOnId: startsOn,
    endsOnId: endsOn,
    startDay: q.start,
    endDay: q.end,
    previous: await findHeldScheduleTriples(
      async (query, variables) => {
        const res = await fetch(NETWORK.graphqlUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query, variables }),
        });
        return ((await res.json()) as { data: unknown }).data;
      },
      { questId: questIds[i], predicateIds: [startsOn, endsOn], admin: from },
    ),
  });
  console.log(`  quest ${i + 1}: ${q.start} 00:00:00 → ${q.end} 23:59:59 UTC`);
  await atomsFromData(
    plan.atoms.map((t) => stringToHex(t)),
    plan.atoms,
    `timestamps of quest ${i + 1}`,
  );
  await triples(
    [
      ...plan.create.map(
        (t) => [t.subjectId, t.predicateId, t.objectId] as [Hex, Hex, Hex],
      ),
      ...REWARDS.map(
        (_, k) =>
          [questIds[i], rewardIds[2 * k], rewardIds[2 * k + 1]] as [
            Hex,
            Hex,
            Hex,
          ],
      ),
    ],
    `schedule and reward of quest ${i + 1}`,
  );
  if (plan.redeem.length)
    throw new Error(`Quest ${i + 1} has an earlier schedule: not handled here`);
  stakes.push(...plan.stakes);
  scheduleStake = plan.stake;
}
if (stakes.length) {
  const minShares = await Promise.all(
    stakes.map(async (t) =>
      created.has(t)
        ? 0n
        : ((
            await read<[bigint, bigint]>("previewDeposit", [
              t,
              curveId,
              scheduleStake,
            ])
          )[0] *
            99n) /
          100n,
    ),
  );
  await send(
    `the admin holds both schedules (${stakes.length} FOR deposits)`,
    encodeFunctionData({
      abi,
      functionName: "depositBatch",
      args: [
        from,
        stakes,
        stakes.map(() => curveId),
        stakes.map(() => scheduleStake),
        minShares,
      ],
    }),
    scheduleStake * BigInt(stakes.length),
    { dependsOnEarlier: stakes.some((t) => created.has(t)) },
  );
}

console.log(`\n4. The DAO's ${VALUES.length} values`);
const dao = await findCanonicalAtomByLabel(DAO_LABEL);
if (!dao) throw new Error(`No "${DAO_LABEL}" atom on mainnet`);
console.log(`    ${DAO_LABEL}: ${dao.term_id} (exists)`);
const predicateLabel = DAO_CLAIMS.value.predicates[0];
const existingPredicate = await findCanonicalAtomByLabel(predicateLabel);
const [isValueOf] = existingPredicate
  ? [existingPredicate.term_id as Hex]
  : await thingAtoms([{ name: predicateLabel }], "value predicate");
if (existingPredicate)
  console.log(`    ${predicateLabel}: ${isValueOf} (exists)`);
const valueIds = await thingAtoms(VALUES, "values");
await triples(
  valueIds.map((v) => [v, isValueOf, dao.term_id as Hex]),
  `values claimed with ${formatEther(VALUE_STAKE)} TRUST FOR each`,
  VALUE_STAKE,
);

// ------------------------------------------------------------------ manifest

console.log(
  `\nTotal: ${txCount} transactions, ${formatEther(total)} TRUST (gas apart), balance ${formatEther(balance)} TRUST`,
);
if (pending.length)
  console.log(
    `Not simulated (they need earlier transactions): ${pending.length}`,
  );
if (deployed) {
  const manifest = {
    chainId: NETWORK.chain.id,
    multivault: MV,
    questVoteEnforcer: deployed.enforcer,
    collectionId: collection,
    bestOfId: bestOf,
    startsOnId: startsOn,
    endsOnId: endsOn,
    delegateOpens: Number(DELEGATE_OPENS),
    delegateCloses: Number(DELEGATE_CLOSES),
    owner: from,
    admins: deployed.admins,
    hasVotingAccountId: deployed.hasVotingAccount,
    hasDelegationManagerId: deployed.hasDelegationManager,
  };
  if (SEND && !FORK_RPC) {
    const path = new URL(
      `../deployments/${NETWORK.chain.id}.json`,
      import.meta.url,
    );
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Manifest written: deployments/${NETWORK.chain.id}.json`);
  } else {
    console.log(
      `\nManifest it would write:\n${JSON.stringify(manifest, null, 2)}`,
    );
  }
}

/**
 * Sets up what `QuestVoteEnforcer`'s deployment reads from the graph, on one
 * network per run (ADRs 0127, 0134): the predicates `of`, `is domain of` and
 * `is subdomain of`, the DAO's triple `(DAO, of, intuition.box)`, the quests'
 * domain `(Intuition.box Quest, is domain of, the DAO's triple)`, the claim
 * `(quest, is subdomain of, Intuition.box Quest)` of each quest a listed admin
 * scheduled, and the predicates the publisher links accounts with.
 *
 *   cd packages/core && bun scripts/setup-enforcer-graph.ts --chain 13579|1155
 *     [--rpc url] [--admins a,b] [--best-of id] [--starts-on id] [--ends-on id]
 *     [--send [--wallet name] | --safe address [--out batch.json] [--simulate]]
 *
 * Dry by default: it reads the chain and the network's indexer, prints what it
 * would create, and pins and sends nothing. The admins, `best of`, `starts_on`
 * and `ends_on` come from the network's manifest, or from the options where
 * the manifest names none.
 *
 * Pinning goes through the pin API the app's server uses, with its key in
 * `INTUITION_PIN_API_KEY` (`bun --env-file=<the app's .env>`).
 *
 * With `--send` (13579, ADR 0138) it pins what is missing, then OWS signs each
 * call without broadcasting it; the script recovers the signer, compares it with the wallet's address,
 * and only then sends. The wallet defaults to `trust-testing-account1` and
 * signs at its own derivation index.
 *
 * With `--safe` (1155, ADR 0138) it pins what is missing, prints the calls for
 * the Safe to batch, and with `--out` writes them in the Safe Transaction
 * Builder's format; it sends nothing. With `--simulate` and the `--rpc` of a
 * local anvil fork, it first runs the same calls from the Safe's address and
 * checks that nothing is left to create.
 */
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  formatEther,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  recoverTransactionAddress,
  serializeTransaction,
  stringToHex,
  type Address,
  type Hex,
  type TransactionSerializableEIP1559,
  type TransactionSerializedEIP1559,
} from "viem";
import { z } from "zod";

import {
  ENFORCER_GRAPH_ATOMS,
  ENFORCER_GRAPH_PREDICATE_KEYS,
  ENFORCER_GRAPH_PREDICATES,
  deployScriptEnv,
  enforcerGraphCalls,
  findScheduledQuests,
  pinThing,
  planEnforcerGraph,
  safeBatchFile,
  type EnforcerGraphCall,
  type EnforcerGraphChain,
  type EnforcerGraphIds,
  type EnforcerGraphManifest,
  type EnforcerGraphPlan,
  type EnforcerGraphPredicate,
  type EnforcerGraphState,
  type GraphTerm,
  type PinnedPredicate,
} from "../src/delegation/enforcer-graph";
import { multivaultV2Abi } from "../src/intuition/abi";
import { findCanonicalAtomByLabel } from "../src/intuition/atoms";
import { gqlRequest } from "../src/intuition/graphql";
import {
  INTUITION_NETWORKS,
  setNetworkResolver,
} from "../src/intuition/network";
import { runAsTheSafe } from "./safe-fork";

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE =
  "usage: bun scripts/setup-enforcer-graph.ts --chain 13579|1155 [--rpc url] [--admins a,b] [--best-of id] [--starts-on id] [--ends-on id] [--send [--wallet name] | --safe address [--out batch.json] [--simulate]]";
const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const fail = (message: string): never => {
  console.error(`setup-enforcer-graph: ${message}`);
  process.exit(1);
};
const asAddress = (value: string, what: string): Address =>
  // a mixed-case address must carry a valid checksum
  isAddress(value)
    ? getAddress(value)
    : fail(`${what} ${value} is not an address`);

const SEND = args.includes("--send");
const SIMULATE = args.includes("--simulate");
const OUT = option("--out");
const RPC = option("--rpc");
const safeOption = option("--safe");
const SAFE = safeOption === undefined ? null : asAddress(safeOption, "--safe");
const WALLET = option("--wallet") ?? "trust-testing-account1";
if (SEND && SAFE) fail("--send and --safe exclude each other");
if ((SIMULATE || OUT) && !SAFE) fail("--simulate and --out go with --safe");
if (SIMULATE && !RPC) fail("--simulate needs --rpc, the local fork's url");

const isGraphChain = (id: number): id is EnforcerGraphChain =>
  id in ENFORCER_GRAPH_ATOMS;
const requested = Number(option("--chain") ?? fail(USAGE));
const chainId = isGraphChain(requested)
  ? requested
  : fail(`no DAO atoms are named for chain ${requested}`);
const network =
  Object.values(INTUITION_NETWORKS).find((n) => n.chain.id === chainId) ??
  fail(`unknown chain ${chainId}`);
setNetworkResolver(() => network.key);
const MV = network.multivault;
const atoms = ENFORCER_GRAPH_ATOMS[chainId];
const symbol = network.currencySymbol;
const trust = (wei: bigint) => `${formatEther(wei)} ${symbol}`;

const client = createPublicClient({
  chain: network.chain,
  transport: http(RPC, { timeout: 120_000 }),
});
const rpcChainId = await client.getChainId();
if (rpcChainId !== chainId)
  fail(`the RPC serves chain ${rpcChainId}, not ${chainId}`);

const read = { address: MV, abi: multivaultV2Abi } as const;
const [atomCost, tripleCost] = await Promise.all([
  client.readContract({ ...read, functionName: "getAtomCost" }),
  client.readContract({ ...read, functionName: "getTripleCost" }),
]);
const isAtom = (id: Hex) =>
  client.readContract({ ...read, functionName: "isAtom", args: [id] });
const isCreated = (id: Hex) =>
  client.readContract({ ...read, functionName: "isTermCreated", args: [id] });
const atomIdOf = (data: Hex) =>
  client.readContract({
    ...read,
    functionName: "calculateAtomId",
    args: [data],
  });
const tripleIdOf = (subject: Hex, predicate: Hex, object: Hex) =>
  client.readContract({
    ...read,
    functionName: "calculateTripleId",
    args: [subject, predicate, object],
  });
const term = async (id: Hex): Promise<GraphTerm> => ({
  id,
  created: await isCreated(id),
});

// ------------------------------------------------------------------ settings

const termIdPattern = /^0x[0-9a-fA-F]{64}$/;
const termId = z.custom<Hex>(
  (value) => typeof value === "string" && termIdPattern.test(value),
  "a 32-byte term id",
);
const manifestPath = resolve(HERE, `../deployments/${chainId}.json`);
const manifest: EnforcerGraphManifest & {
  bestOfId?: Hex;
  startsOnId?: Hex;
  endsOnId?: Hex;
  admins?: string[];
} = existsSync(manifestPath)
  ? z
      .object({
        hasVotingAccountId: termId.optional(),
        hasDelegationManagerId: termId.optional(),
        daoId: termId.optional(),
        collectionId: termId.optional(),
        subdomainOfId: termId.optional(),
        bestOfId: termId.optional(),
        startsOnId: termId.optional(),
        endsOnId: termId.optional(),
        admins: z.array(z.string()).optional(),
      })
      .parse(JSON.parse(readFileSync(manifestPath, "utf8")))
  : {};

/** A term id the run reads: the option's, or the manifest's, and the same when both name one. */
const setting = (name: string, named: Hex | undefined): Hex => {
  const given = option(`--${name}`);
  if (given === undefined)
    return (
      named ??
      fail(`pass --${name}: the manifest of chain ${chainId} names none`)
    );
  const id = termId.safeParse(given);
  if (!id.success) return fail(`--${name} ${given} is not a term id`);
  if (named && named.toLowerCase() !== id.data.toLowerCase())
    fail(`--${name} ${id.data} differs from the manifest's ${named}`);
  return id.data;
};
const bestOfId = setting("best-of", manifest.bestOfId);
const startsOnId = setting("starts-on", manifest.startsOnId);
const endsOnId = setting("ends-on", manifest.endsOnId);
const admins = (
  option("--admins")?.split(",") ??
  manifest.admins ??
  fail(`pass --admins: the manifest of chain ${chainId} names none`)
).map((admin) => asAddress(admin.trim(), "the admin"));
for (const [name, id] of [
  ["best of", bestOfId],
  ["starts_on", startsOnId],
  ["ends_on", endsOnId],
] as const)
  if (!(await isAtom(id)))
    fail(`${name} ${id} is not an atom on chain ${chainId}`);

// ------------------------------------------------------------------ read

/** The skill's predicate rule: the label's most used atom that is not a plain string. */
const predicateByLabel = async (
  key: EnforcerGraphPredicate,
): Promise<Hex | null> => {
  const found = await findCanonicalAtomByLabel(
    ENFORCER_GRAPH_PREDICATES[key].name,
  );
  // the indexer returns a term id as 32-byte hex
  return found ? (found.term_id as Hex) : null;
};
const found: Record<EnforcerGraphPredicate, Hex | null> = {
  of: await predicateByLabel("of"),
  isDomainOf: await predicateByLabel("isDomainOf"),
  isSubdomainOf: await predicateByLabel("isSubdomainOf"),
  hasVotingAccountId: await predicateByLabel("hasVotingAccountId"),
  hasDelegationManagerId: await predicateByLabel("hasDelegationManagerId"),
};
const named = {
  dao: await isAtom(atoms.dao),
  organization: await isAtom(atoms.organization),
  quests: await isAtom(atoms.quests),
};

// The indexer finds the schedules; the chain says which are proposals of the quests.
const scheduled = await findScheduledQuests(
  (query, variables) => gqlRequest(query, variables, network.graphqlUrl),
  { startsOnId, admins },
);
const proposals: Hex[] = [];
const elsewhere: Hex[] = [];
for (const quest of scheduled)
  ((await isCreated(await tripleIdOf(quest, bestOfId, atoms.quests)))
    ? proposals
    : elsewhere
  ).push(quest);

/** What the network holds once the predicates are these. */
async function readState(
  predicates: Record<EnforcerGraphPredicate, Hex | null>,
): Promise<EnforcerGraphState> {
  const { of, isDomainOf, isSubdomainOf } = predicates;
  const daoTriple = of
    ? await term(await tripleIdOf(atoms.dao, of, atoms.organization))
    : null;
  const domainTriple =
    isDomainOf && daoTriple
      ? await term(await tripleIdOf(atoms.quests, isDomainOf, daoTriple.id))
      : null;
  const quests = await Promise.all(
    proposals.map(async (id) => ({
      id,
      claim: isSubdomainOf
        ? await term(await tripleIdOf(id, isSubdomainOf, atoms.quests))
        : null,
    })),
  );
  return { chainId, named, predicates, daoTriple, domainTriple, quests };
}

const isDone = (plan: EnforcerGraphPlan) =>
  !plan.pin.length &&
  !plan.createDaoTriple &&
  !plan.createDomainTriple &&
  !plan.subdomainClaims.length;
const stopOnProblems = (plan: EnforcerGraphPlan) => {
  if (plan.problems.length)
    fail(
      `the graph differs from what the deployment needs:\n  ${plan.problems.join("\n  ")}`,
    );
};
/** The ids the deploy script pins for this network (ADRs 0136, 0166). */
const printDeployIds = (daoId: Hex, subdomainOfId: Hex, isDomainOfId: Hex) =>
  console.log(
    deployScriptEnv({
      daoId,
      collectionId: atoms.quests,
      bestOfId,
      subdomainOfId,
      isDomainOfId,
      startsOnId,
      endsOnId,
    }),
  );

const state = await readState(found);
const plan = planEnforcerGraph(state, manifest);

const show = (t: GraphTerm | null, after: string) =>
  t ? `${t.id}${t.created ? "" : " to create"}` : `to create, after ${after}`;
console.log(
  `${network.chain.name} (${chainId}), MultiVault ${MV}: an atom costs ${trust(atomCost)}, a triple ${trust(tripleCost)}`,
);
console.log(
  `  DAO                      ${atoms.dao} ${named.dao ? "" : "MISSING"}`,
);
console.log(
  `  intuition.box            ${atoms.organization} ${named.organization ? "" : "MISSING"}`,
);
console.log(
  `  Intuition.box Quest      ${atoms.quests} ${named.quests ? "" : "MISSING"}`,
);
for (const key of ENFORCER_GRAPH_PREDICATE_KEYS)
  console.log(
    `  ${ENFORCER_GRAPH_PREDICATES[key].name.padEnd(24)} ${found[key] ?? "to pin and create"}`,
  );
console.log(`  (DAO, of, intuition.box) ${show(state.daoTriple, "`of`")}`);
console.log(
  `  (Intuition.box Quest, is domain of, the DAO triple) ${show(state.domainTriple, "`is domain of`")}`,
);
console.log(
  `  best of ${bestOfId}, starts_on ${startsOnId}, ends_on ${endsOnId}`,
);
console.log(`  admins ${admins.join(", ")}`);
console.log(
  `  ${proposals.length} scheduled quest(s) among the quests, each filed by (quest, is subdomain of, Intuition.box Quest):`,
);
for (const quest of state.quests)
  console.log(`    ${quest.id} ${show(quest.claim, "`is subdomain of`")}`);
if (elsewhere.length)
  console.log(
    `  left out, scheduled but not a proposal of Intuition.box Quest: ${elsewhere.join(", ")}`,
  );
stopOnProblems(plan);
if (isDone(plan)) {
  console.log("Nothing to create.");
  printDeployIds(
    state.daoTriple?.id ?? fail("no DAO triple"),
    found.isSubdomainOf ?? fail("no `is subdomain of`"),
    found.isDomainOf ?? fail("no `is domain of`"),
  );
  process.exit(0);
}

// ------------------------------------------------------------------ dry run

if (!SEND && !SAFE) {
  if (plan.pin.length)
    console.log(
      `Would pin ${plan.pin.map((key) => `"${ENFORCER_GRAPH_PREDICATES[key].name}"`).join(", ")}, then create them.`,
    );
  if (plan.createDaoTriple) console.log("Would create the DAO triple.");
  if (plan.createDomainTriple) console.log("Would create the quests' domain.");
  if (plan.subdomainClaims.length)
    console.log(
      `Would create the claim of ${plan.subdomainClaims.length} scheduled quest(s).`,
    );
  console.log(
    "Dry run: nothing pinned or sent. Add --send to send from a test wallet, or --safe <address> to print the Safe's batch.",
  );
  process.exit(0);
}

// ------------------------------------------------------------------ pin

const PIN_KEY = plan.pin.length
  ? (process.env.INTUITION_PIN_API_KEY ??
    fail(
      "INTUITION_PIN_API_KEY is not set: run with bun --env-file=<the app's .env>",
    ))
  : "";
const pinnedIds = { ...found };
const newPredicates: PinnedPredicate[] = [];
for (const key of plan.pin) {
  const thing = ENFORCER_GRAPH_PREDICATES[key];
  const uri = await pinThing(thing, PIN_KEY);
  const data = stringToHex(uri);
  const id = await atomIdOf(data);
  const exists = await isCreated(id);
  console.log(
    `  pinned "${thing.name}": ${uri}, atom ${id}${exists ? ", already created" : ""}`,
  );
  pinnedIds[key] = id;
  if (!exists) newPredicates.push({ key, data });
}
const idOf = (key: EnforcerGraphPredicate): Hex =>
  pinnedIds[key] ??
  fail(`"${ENFORCER_GRAPH_PREDICATES[key].name}" has no atom after pinning`);
const predicates: Record<EnforcerGraphPredicate, Hex> = {
  of: idOf("of"),
  isDomainOf: idOf("isDomainOf"),
  isSubdomainOf: idOf("isSubdomainOf"),
  hasVotingAccountId: idOf("hasVotingAccountId"),
  hasDelegationManagerId: idOf("hasDelegationManagerId"),
};

// The plan again, with every predicate known: a pinned atom may already exist.
const pinnedState = await readState(predicates);
const pinnedPlan = planEnforcerGraph(pinnedState, manifest);
stopOnProblems(pinnedPlan);
const ids: EnforcerGraphIds = {
  predicates,
  daoTriple: pinnedState.daoTriple?.id ?? fail("no DAO triple id"),
  domainTriple: pinnedState.domainTriple?.id ?? fail("no domain triple id"),
  claims: pinnedState.quests.map(({ id: quest, claim }) => ({
    quest,
    id: claim?.id ?? fail(`no claim id for ${quest}`),
  })),
};
const calls = enforcerGraphCalls(chainId, pinnedPlan, newPredicates, ids, {
  multivault: MV,
  atomCost,
  tripleCost,
});
const total = calls.reduce((sum, { value }) => sum + value, 0n);

/** Reads the network again and stops unless nothing is left to create. */
async function checkDone(where: string) {
  const after = planEnforcerGraph(await readState(predicates), manifest);
  stopOnProblems(after);
  if (!isDone(after)) fail(`${where}, the graph still lacks terms`);
}

// ------------------------------------------------------------------ the Safe

if (SAFE) {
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
      `${JSON.stringify(safeBatchFile(chainId, SAFE, calls, Date.now(), "The enforcer's graph"), null, 2)}\n`,
    );
    console.log(`Wrote the batch to ${OUT}.`);
  }
  if (SIMULATE) await simulate(SAFE);
  else
    console.log(
      "Not simulated: run it with --simulate against a local fork before signing.",
    );
  console.log("The ids, once the batch ran:");
  printDeployIds(
    ids.daoTriple,
    predicates.isSubdomainOf,
    predicates.isDomainOf,
  );
  process.exit(0);
}

/** Runs the batch from the Safe's address on the local fork, then checks the graph. */
async function simulate(safe: Address) {
  await runAsTheSafe({
    rpc: RPC ?? fail("--simulate needs --rpc, the local fork's url"),
    chain: network.chain,
    multivault: MV,
    safe,
    calls,
    trust,
  }).catch((error: unknown) =>
    fail(error instanceof Error ? error.message : String(error)),
  );
  await checkDone("After the batch on the fork");
  console.log("Simulated as the Safe on the fork: nothing is left to create.");
}

// ------------------------------------------------------------------ signing

const require = createRequire(import.meta.url);
const ows = require(
  `${execSync("npm root -g").toString().trim()}/@open-wallet-standard/core`,
) as {
  listWallets: () => Array<{
    name: string;
    accounts: Array<{
      chainId: string;
      address: string;
      derivationPath?: string;
    }>;
  }>;
};
const account =
  ows
    .listWallets()
    .find((w) => w.name === WALLET)
    ?.accounts.find((a) => a.chainId.startsWith("eip155:")) ??
  fail(`no OWS wallet ${WALLET} with an EVM account`);
const FROM: Address = getAddress(account.address);
// Wallets can share one mnemonic: sign at this wallet's own index, the last
// segment of its EVM derivation path (CLAUDE.md, test wallets).
const INDEX = Number(account.derivationPath?.split("/").pop() ?? Number.NaN);
if (!Number.isInteger(INDEX)) fail(`${WALLET} lists no EVM derivation path`);

const owsSignature = z.object({
  signature: z.string().regex(/^(0x)?[0-9a-fA-F]{128,130}$/),
  recovery_id: z.number().int().min(0).max(1),
});

/** OWS signs without broadcasting; the signed transaction is put together here. */
function owsSign(
  tx: TransactionSerializableEIP1559,
): TransactionSerializedEIP1559 {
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
      `eip155:${chainId}`,
      "--tx",
      serializeTransaction(tx),
      "--json",
    ],
    { encoding: "utf8" },
  );
  const signed = owsSignature.safeParse(
    JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)),
  );
  if (!signed.success) return fail("OWS returned no signature");
  const signature = signed.data.signature.replace(/^0x/, "");
  return serializeTransaction(tx, {
    r: `0x${signature.slice(0, 64)}`,
    s: `0x${signature.slice(64, 128)}`,
    yParity: signed.data.recovery_id,
  });
}

// A probe signature, never sent: OWS must sign as the wallet's address.
const probe = await recoverTransactionAddress({
  serializedTransaction: owsSign({
    chainId,
    type: "eip1559",
    to: MV,
    nonce: 0,
    gas: 21_000n,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
    value: 0n,
  }),
});
if (!isAddressEqual(probe, FROM))
  fail(`${WALLET} signs as ${probe} at index ${INDEX}, not ${FROM}`);

async function send(call: EnforcerGraphCall) {
  const { what, to, data, value } = call;
  await client
    .call({ account: FROM, to, data, value })
    .catch((error: Error) =>
      fail(`${what}: simulation fails ${error.message.split("\n")[0]}`),
    );
  const [nonce, gas, fees] = await Promise.all([
    client.getTransactionCount({ address: FROM, blockTag: "pending" }),
    client.estimateGas({ account: FROM, to, data, value }),
    client.estimateFeesPerGas(),
  ]);
  const signed = owsSign({
    chainId,
    type: "eip1559",
    to,
    data,
    value,
    nonce,
    gas: (gas * 12n) / 10n,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
  });
  const signer = await recoverTransactionAddress({
    serializedTransaction: signed,
  });
  if (!isAddressEqual(signer, FROM))
    fail(`${what} is signed by ${signer}, not ${FROM}`);
  const hash = await client.sendRawTransaction({
    serializedTransaction: signed,
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") fail(`${what} reverted: ${hash}`);
  for (const id of call.creates)
    if (!(await isCreated(id))) fail(`${what} did not create ${id}`);
  console.log(`  ${what}: ${hash}, block ${receipt.blockNumber}`);
}

// ------------------------------------------------------------------ send

console.log(
  `Sending ${calls.length} call(s), ${trust(total)} in all, from ${WALLET} (${FROM}, index ${INDEX}).`,
);
for (const call of calls) await send(call);
await checkDone("After sending");
printDeployIds(ids.daoTriple, predicates.isSubdomainOf, predicates.isDomainOf);

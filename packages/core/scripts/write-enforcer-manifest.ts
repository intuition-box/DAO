/**
 * Writes `packages/core/deployments/<chainId>.json` from the enforcer's
 * deployment (ADRs 0126, 0127): forge's broadcast record of
 * `contracts/script/DeployQuestVoteEnforcer.s.sol` names what it created, and
 * the chain says what those contracts hold.
 *
 *   cd packages/core && bun scripts/write-enforcer-manifest.ts --chain 13579 [--rpc url] [--broadcast file] [--write]
 *
 * Read only on chain: no key, no transaction. Without `--write` it prints the
 * manifest it would write. It stops, writing nothing, when the deployment
 * differs from what the deploy script makes, or when its enforcer is not a v3
 * (ADR 0163). The publisher and the account predicates, which the deployment
 * does not set, are kept from the manifest it replaces, or found on the graph
 * by their labels.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, http, type Hex } from "viem";

import {
  deploymentProblems,
  enforcerManifest,
  readBroadcast,
  readDeployedEnforcer,
} from "../src/delegation/enforcer-manifest";
import {
  ACCOUNT_PREDICATE_LABELS,
  type AccountPredicates,
} from "../src/delegation/quest-vote-enforcer";
import { findCanonicalAtomByLabel } from "../src/intuition/atoms";
import {
  INTUITION_NETWORKS,
  setNetworkResolver,
} from "../src/intuition/network";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const fail = (message: string): never => {
  console.error(`write-enforcer-manifest: ${message}`);
  process.exit(1);
};
/** Runs a step whose errors are sentences that name the cause, and stops on one. */
const orFail = <T>(step: () => T): T => {
  try {
    return step();
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
};

const chainId = Number(
  option("--chain") ??
    fail(
      "usage: bun scripts/write-enforcer-manifest.ts --chain 13579|1155 [--rpc url] [--broadcast file] [--write]",
    ),
);
const network =
  Object.values(INTUITION_NETWORKS).find((n) => n.chain.id === chainId) ??
  fail(`unknown chain ${chainId}`);
setNetworkResolver(() => network.key);

const client = createPublicClient({
  chain: network.chain,
  transport: http(option("--rpc")),
});
const rpcChainId = await client.getChainId();
if (rpcChainId !== chainId)
  fail(`the RPC serves chain ${rpcChainId}, not ${chainId}`);

const broadcastPath = resolve(
  option("--broadcast") ??
    resolve(
      HERE,
      `../../../contracts/broadcast/DeployQuestVoteEnforcer.s.sol/${chainId}/run-latest.json`,
    ),
);
const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(path, "utf8"));
if (!existsSync(broadcastPath))
  fail(`no broadcast record at ${broadcastPath}: run the deploy script first`);
const broadcast = orFail(() => readBroadcast(readJson(broadcastPath), chainId));

const manifestPath = resolve(HERE, `../deployments/${chainId}.json`);
const previous = existsSync(manifestPath) ? readJson(manifestPath) : undefined;

console.log(
  `${network.chain.name} (${chainId}): proxy ${broadcast.proxy}, implementation ${broadcast.implementation}, Timelock ${broadcast.timelock}, commit ${broadcast.commit}`,
);
const deployed = await readDeployedEnforcer(client, broadcast).catch(
  (error: unknown) =>
    fail(error instanceof Error ? error.message : String(error)),
);
const problems = deploymentProblems(broadcast, deployed, {
  multivault: network.multivault,
});
if (problems.length)
  fail(
    `the deployment differs from the deploy script's:\n  ${problems.join("\n  ")}`,
  );

const found = async (label: string) =>
  // a term id as the indexer returns it, 32-byte hex
  ((await findCanonicalAtomByLabel(label))?.term_id as Hex | undefined) ?? null;
const predicates: AccountPredicates = {
  hasVotingAccountId: await found(ACCOUNT_PREDICATE_LABELS.hasVotingAccountId),
  hasDelegationManagerId: await found(
    ACCOUNT_PREDICATE_LABELS.hasDelegationManagerId,
  ),
};

const manifest = orFail(() =>
  enforcerManifest({ chainId, broadcast, deployed, previous, predicates }),
);
const json = `${JSON.stringify(manifest, null, 2)}\n`;
if (args.includes("--write")) {
  writeFileSync(manifestPath, json);
  console.log(`Manifest written: ${manifestPath}`);
} else {
  console.log(`Manifest it would write (pass --write):\n${json}`);
}

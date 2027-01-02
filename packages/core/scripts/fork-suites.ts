/**
 * Runs every fork suite, `packages/core` and `contracts/`, each on its own fresh
 * anvil fork of 13579 or 1155. The voting suites default to 13579. Solidity
 * suites reading INTUITION_MAINNET_RPC use 1155. The nightly workflow runs this file.
 *
 *   cd packages/core && bun run test:fork [part of a suite's path]
 *
 * Needs anvil and forge on PATH, `bun install`, and `forge soldeer install` in
 * contracts/. No key: every suite writes only to its fork.
 * FORK_UPSTREAM_URL and FORK_MAINNET_UPSTREAM_URL fork another 13579 or 1155
 * RPC; FORK_LOG_DIR keeps the logs there. FORK_CHAIN_ID=1155 runs the voting
 * suites against v3 on 1155, built first with `forge build`.
 *
 * A suite that fails is reported as TEST or RPC. Anvil reaches the chain through
 * a local proxy that waits and retries when the public RPC throttles, and counts
 * what it refused. A failure is the RPC's only if a request was never answered,
 * or requests were refused and the failure reads as one of the node's. A suite
 * that passed no test fails, and so does a skipped test, unless it is a Solidity
 * test that states why it is skipped: that one is listed. When a chain has not
 * answered through the whole wait, the next suite on it tries only once.
 */
import { spawn, type ChildProcess } from "node:child_process";
import {
  appendFileSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { voteForkSettings } from "../src/test/vote-fork-settings.ts";

interface SuiteSetup {
  /** anvil flags beyond the fork itself, as the suite's header gives them. */
  flags?: string[];
  /** The block and chain of a voting suite. */
  chainId?: number;
  block?: number;
}

const GAS_LIMIT = ["--gas-limit", "30000000"];
const voteFork = voteForkSettings(process.env);

/** By file name. A suite not listed forks the latest block with no flag. */
const SETUP: Record<string, SuiteSetup> = {
  "agent-account.fork.test.ts": { flags: ["--hardfork", "prague"] },
  "browser-key.fork.test.ts": { flags: GAS_LIMIT },
  "delegation-account.fork.test.ts": voteFork,
  "scenarios-keys.fork.test.ts": voteFork,
  "scenarios-loop.fork.test.ts": voteFork,
  "scenarios-rules.fork.test.ts": voteFork,
  "voting-account.fork.test.ts": { flags: GAS_LIMIT },
  "DelegationManager.fork.t.sol": { flags: GAS_LIMIT },
  "DeployQuestVoteEnforcer.fork.t.sol": { flags: GAS_LIMIT },
  // Arrives with #100; an entry for a suite not there yet changes nothing.
  "MultiVault.fork.t.sol": { flags: GAS_LIMIT },
  "QuestVoteEnforcer.fork.t.sol": { flags: GAS_LIMIT },
};

interface Chain {
  id: number;
  /** The variable a Solidity suite reads its fork's URL from. */
  variable: string;
  upstream: string;
}

const TESTNET: Chain = {
  id: 13579,
  variable: "INTUITION_TESTNET_RPC",
  upstream:
    process.env.FORK_UPSTREAM_URL ??
    "https://testnet.rpc.intuition.systems/http",
};
const MAINNET: Chain = {
  id: 1155,
  variable: "INTUITION_MAINNET_RPC",
  upstream:
    process.env.FORK_MAINNET_UPSTREAM_URL ??
    "https://rpc.intuition.systems/http",
};
const ROOT = resolve(fileURLToPath(import.meta.url), "../../../..");
const CORE = join(ROOT, "packages/core");
const CONTRACTS = join(ROOT, "contracts");
const LOGS = process.env.FORK_LOG_DIR ?? mkdtempSync(join(tmpdir(), "fork-"));

/** Upstream tries the RPC refused, and requests given up, since the reset. */
let refused: string[] = [];
let unanswered = 0;

/** JSON-RPC errors that are the node's trouble, not a call's own revert. */
const NODE_FAULT =
  /rate.?limit|bandwidth limit|too many requests|internal error|missing trie node|header not found|unavailable/i;
/** A suite's fault that a refusing node explains. */
const NODE_SYMPTOM =
  /\b429\b|bandwidth|rate.?limit|too long|timed? ?out|max retries|failed to get|http request failed|internal error/i;
/** A test that could not read the fork: the node's, whatever the proxy saw. */
const FORK_LOST = /database error|failed to get (account|storage|fork)/i;
/** How long to wait before each new try of a refused request, in seconds. */
const BACKOFF = [2, 5, 10, 20];

/** One try upstream; throws when the RPC did not serve the request. */
async function ask(url: string, body: string): Promise<string> {
  const upstream = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await upstream.text();
  if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
  const replies = [JSON.parse(text)].flat() as {
    error?: { message?: string };
  }[];
  for (const reply of replies) {
    const message = reply.error?.message ?? "";
    if (NODE_FAULT.test(message)) throw new Error(message);
  }
  return text;
}

/** Forwards anvil's requests to its chain's RPC and records the failures. */
const proxy = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    void (async () => {
      const body = Buffer.concat(chunks).toString();
      const chain = request.url === `/${MAINNET.id}` ? MAINNET : TESTNET;
      for (let attempt = 0; ; attempt++) {
        try {
          const text = await ask(chain.upstream, body);
          response.writeHead(200, { "content-type": "application/json" });
          response.end(text);
          return;
        } catch (error) {
          refused.push(String(error));
          const delay = BACKOFF[attempt];
          if (delay === undefined) {
            unanswered++;
            response.writeHead(502).end();
            return;
          }
          await sleep(delay * 1_000);
        }
      }
    })();
  });
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function rpc(url: string, method: string): Promise<unknown> {
  const reply = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
    signal: AbortSignal.timeout(20_000),
  });
  return ((await reply.json()) as { result?: unknown }).result;
}

const isChain = async (url: string, chain: Chain) =>
  Number(await rpc(url, "eth_chainId")) === chain.id;

/** Chains that did not answer the last time they were asked. */
const down = new Set<number>();

/**
 * Whether the upstream answers as the chain; waits out a few minutes of limit.
 * A chain already down is asked once, so the wait is not repeated by every suite.
 */
async function isUpstreamUp(chain: Chain): Promise<boolean> {
  const delays = down.has(chain.id) ? [0] : [0, 5, 15, 30, 60, 120];
  for (const delay of delays) {
    await sleep(delay * 1_000);
    try {
      if (await isChain(chain.upstream, chain)) {
        down.delete(chain.id);
        return true;
      }
    } catch {
      // Tried again; the caller reports the RPC.
    }
  }
  down.add(chain.id);
  return false;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

/** A fork ready to answer, or null when anvil could not build it. */
async function startAnvil(
  setup: SuiteSetup,
  chain: Chain,
  forkUrl: string,
  log: string,
): Promise<{ url: string; child: ChildProcess } | null> {
  const port = await freePort();
  const out = openSync(log, "a");
  const block = setup.block ? ["--fork-block-number", `${setup.block}`] : [];
  const child = spawn(
    "anvil",
    [
      "--fork-url",
      forkUrl,
      "--port",
      `${port}`,
      // Longer than the proxy takes to give a request up.
      "--timeout",
      "200000",
      ...block,
      ...(setup.flags ?? []),
    ],
    { stdio: ["ignore", out, out] },
  );
  let isGone = false;
  child.on("error", () => (isGone = true));
  child.on("exit", () => (isGone = true));
  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 90 && !isGone; attempt++) {
    await sleep(1_000);
    try {
      if (await isChain(url, chain)) return { url, child };
    } catch {
      // Not listening yet.
    }
  }
  child.kill();
  return null;
}

/**
 * Runs a command without blocking the proxy; its output goes to the log.
 * Gives back its standard output, and both streams together.
 */
function run(
  command: string,
  args: string[],
  cwd: string,
  env: Record<string, string>,
  log: string,
): Promise<{ stdout: string; output: string; code: number | null }> {
  return new Promise((done) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 45 * 60_000,
    });
    let stdout = "";
    let output = "";
    const keep = (chunk: Buffer) => {
      output += chunk.toString();
      appendFileSync(log, chunk);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      keep(chunk);
    });
    child.stderr.on("data", keep);
    child.on("error", (error) => appendFileSync(log, String(error)));
    child.on("close", (code) => done({ stdout, output, code }));
  });
}

interface Outcome {
  passed: number;
  /** Why the suite does not count as passed, one line each. */
  faults: string[];
  /** Tests the suite itself skips, each with its reason. */
  notes?: string[];
}

async function runVitest(
  file: string,
  url: string,
  log: string,
): Promise<Outcome> {
  const report = `${log}.json`;
  // A Vitest that cannot start must not leave an earlier run's report to read.
  rmSync(report, { force: true });
  const { output, code } = await run(
    "bunx",
    [
      "vitest",
      "run",
      file,
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${report}`,
    ],
    CORE,
    { FORK_RPC_URL: url },
    log,
  );
  const result = JSON.parse(readFileSync(report, "utf8")) as {
    success: boolean;
    numPassedTests: number;
    numTotalTests: number;
    testResults: {
      message: string;
      assertionResults: { fullName: string; status: string }[];
    }[];
  };
  const tests = result.testResults.flatMap((suite) => suite.assertionResults);
  const faults = tests
    .filter((test) => test.status === "failed")
    .map((test) => `failed: ${test.fullName}`);
  const skipped = result.numTotalTests - result.numPassedTests - faults.length;
  if (skipped) faults.push(`${skipped} tests did not run`);
  // The report passes a run with an error thrown outside a test; the exit code
  // does not.
  const isFailed = code !== 0 || !result.success;
  // The report leaves out why a hook failed; the reporter's output has it, with
  // colour codes inside "Error:" where colour is on, as on CI.
  if (isFailed) {
    const lines =
      stripVTControlCharacters(output).match(/^.*(Error|details):.*$/gm) ?? [];
    const errors = new Set(lines.map((line) => line.trim().slice(0, 300)));
    // Capped apart, so many failed names do not push the reasons out.
    faults.splice(12);
    faults.push(...[...errors].slice(0, 12));
  }
  if (isFailed && !faults.length) faults.push(`vitest exited with ${code}`);
  if (!result.numTotalTests) faults.push("no test ran");
  return { passed: result.numPassedTests, faults };
}

async function runForge(
  file: string,
  chain: Chain,
  url: string,
  log: string,
): Promise<Outcome> {
  const { stdout } = await run(
    "forge",
    ["test", "--match-path", file, "--json"],
    CONTRACTS,
    { [chain.variable]: url },
    log,
  );
  const line = stdout.split("\n").find((text) => text.startsWith("{"));
  if (!line)
    return { passed: 0, faults: ["forge gave no result: see the log"] };
  const result = JSON.parse(line) as Record<
    string,
    { test_results: Record<string, { status: string; reason?: string | null }> }
  >;
  const tests = Object.values(result).flatMap((contract) =>
    Object.entries(contract.test_results),
  );
  const passed = tests.filter(([, test]) => test.status === "Success").length;
  const notes: string[] = [];
  const faults: string[] = [];
  for (const [name, test] of tests) {
    const line = `${test.status}: ${name} ${test.reason ?? ""}`;
    if (test.status === "Skipped" && test.reason) notes.push(line);
    else if (test.status !== "Success") faults.push(line);
  }
  if (!passed && !faults.length) faults.push("no test ran");
  return { passed, faults, notes };
}

interface Verdict extends Outcome {
  suite: string;
  kind: "PASS" | "TEST" | "RPC";
}

async function runSuite(path: string, proxyUrl: string): Promise<Verdict> {
  const name = basename(path);
  const setup = SETUP[name] ?? {};
  const log = join(LOGS, `${name}.log`);
  const isMainnet =
    path.endsWith(".sol") &&
    readFileSync(join(ROOT, path), "utf8").includes(`"${MAINNET.variable}"`);
  const chain = isMainnet || setup.chainId === MAINNET.id ? MAINNET : TESTNET;
  const failed = (kind: "TEST" | "RPC", passed: number, faults: string[]) => ({
    suite: path,
    kind,
    passed,
    faults,
  });
  // A failure while the RPC was also refusing gets one more run on a new fork.
  for (let attempt = 1; ; attempt++) {
    if (!(await isUpstreamUp(chain))) {
      return failed("RPC", 0, [
        `${chain.upstream} does not answer as chain ${chain.id}`,
      ]);
    }
    refused = [];
    unanswered = 0;
    const forkUrl = `${proxyUrl}/${chain.id}`;
    const anvil = await startAnvil(setup, chain, forkUrl, log);
    if (!anvil) {
      if (attempt === 1) continue;
      return refused.length
        ? failed("RPC", 0, refused.slice(0, 5))
        : failed("TEST", 0, ["anvil did not start: see the log"]);
    }
    let outcome: Outcome;
    try {
      outcome = path.endsWith(".sol")
        ? await runForge(path.slice("contracts/".length), chain, anvil.url, log)
        : await runVitest(path.slice("packages/core/".length), anvil.url, log);
    } catch (error) {
      outcome = { passed: 0, faults: [String(error)] };
    } finally {
      anvil.child.kill();
    }
    if (!outcome.faults.length)
      return { suite: path, kind: "PASS", ...outcome };
    const isRpc =
      unanswered > 0 ||
      outcome.faults.some((fault) => FORK_LOST.test(fault)) ||
      (refused.length > 0 &&
        outcome.faults.some((fault) => NODE_SYMPTOM.test(fault)));
    if (!isRpc) return failed("TEST", outcome.passed, outcome.faults);
    if (attempt > 1) {
      return failed("RPC", outcome.passed, [
        `${refused.length} requests refused, first: ${refused[0]}`,
        ...outcome.faults,
      ]);
    }
  }
}

const found = [
  ...globSync("packages/core/src/**/*.fork.test.ts", { cwd: ROOT }),
  ...globSync("contracts/test/fork/*.fork.t.sol", { cwd: ROOT }),
].sort();
const filter = process.argv[2] ?? "";
const suites = found.filter((path) => path.includes(filter));
if (!suites.length) throw new Error(`no fork suite matches "${filter}"`);

mkdirSync(LOGS, { recursive: true });
console.log(`logs: ${LOGS}`);
await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
const proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

// Those suites deploy v3 from contracts/out, which must match the sources.
if (
  voteFork.chainId === MAINNET.id &&
  !process.env.FORK_V3_PROXY &&
  suites.some((path) => SETUP[basename(path)] === voteFork)
) {
  const log = join(LOGS, "forge-build.log");
  const { code } = await run("forge", ["build"], CONTRACTS, {}, log);
  if (code !== 0) throw new Error(`forge build failed: see ${log}`);
}

const verdicts: Verdict[] = [];
for (const path of suites) {
  const verdict = await runSuite(path, proxyUrl);
  verdicts.push(verdict);
  console.log(`${verdict.kind}  ${path}  ${verdict.passed} passed`);
  for (const line of [...verdict.faults, ...(verdict.notes ?? [])]) {
    console.log(`      ${line}`);
  }
}
proxy.close();
proxy.closeAllConnections();

const total = verdicts.reduce((sum, verdict) => sum + verdict.passed, 0);
const bad = verdicts.filter((verdict) => verdict.kind !== "PASS");
const summary = [
  `## Fork suites: ${bad.length ? "failed" : "passed"}`,
  "",
  `${total} tests passed in ${verdicts.length - bad.length} of ${verdicts.length} suites.`,
  "",
  "| Result | Suite | Tests passed |",
  "| --- | --- | --- |",
  ...verdicts.map(
    (verdict) =>
      `| ${verdict.kind} | \`${verdict.suite}\` | ${verdict.passed} |`,
  ),
  ...verdicts.flatMap((verdict) =>
    (verdict.notes ?? []).map((note) => `\n- \`${verdict.suite}\`, ${note}`),
  ),
  ...bad.flatMap((verdict) => [
    "",
    `### ${verdict.kind}: ${verdict.suite}`,
    "",
    "```",
    ...verdict.faults,
    "```",
  ]),
  "",
].join("\n");
console.log(`\n${summary}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}
process.exitCode = bad.length ? 1 : 0;

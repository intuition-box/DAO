/**
 * ADR 0205 on Intuition TESTNET 13579: a delegation and a relay signed with
 * their end through the app's code path, published on the v3 deployment, and
 * their end read back from the chain and from the indexer. Nothing votes, so
 * no delegation window is needed, and none is opened.
 *
 *   cd packages/core && bun --env-file=<path to apps/web/.env> \
 *     scripts/ends-testnet.ts --state=<file outside the repo> \
 *     --keys=<an earlier run's state file> --total=<TRUST per quest> \
 *     [--app=<the app served against 13579>] [--publisher] [--dry-run]
 *
 * Wallets 6, 7 and 8 (OWS, each at its own HD index) set up on v3 as the
 * app's setup does. Wallet 6 then saves 7 as its delegate, and wallet 7 saves
 * 8 as its delegate, which also passes 6's voice on to 8: the relay. Each save
 * reads the chain's clock and signs its links to end a year later, as "My
 * delegates" does; `--total` is the total per quest each save gives its one
 * delegate. The browser keys are the throwaway testnet keys `--keys` holds,
 * read only; `--state` keeps this run's steps and signed links.
 *
 * Every publication asks the Quest publisher first, as the hooks do. With
 * `--publisher` it must publish: the app at `--app` holds the publisher's
 * wallet, which the run first checks signs as the manifest's publisher.
 * Without it, a publisher that is not available leaves the signer's wallet to
 * publish, as the app does. Each wallet transaction is signed by OWS without
 * being broadcast, its signer recovered and compared with the wallet, and
 * only then sent.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  hexToString,
  isAddressEqual,
  maxUint256,
  parseEther,
  recoverTransactionAddress,
  recoverTypedDataAddress,
  serializeTransaction,
  type Address,
  type Hex,
} from "viem";
import { z } from "zod";

import {
  DEFAULT_SETUP_OPTIONS,
  buildSetupCall,
  planSetup,
  readSetupState,
  type SetupAmounts,
  type SetupContext,
  type SetupState,
} from "../src/delegation/account-setup";
import { activeManager } from "../src/delegation/active-manager";
import {
  liveRelaysThroughManager,
  readCarriedVoicesThroughManager,
} from "../src/delegation/carried-voices";
import { findCycle } from "../src/delegation/cycles";
import type { CurrentDelegation } from "../src/delegation/delegate-split";
import {
  DELEGATION_LIFETIME,
  buildDelegation,
  buildRelay,
  delegationEndsAt,
  delegationTerms,
  expiryOf,
  hasEnded,
} from "../src/delegation/delegations";
import { FRAMEWORK } from "../src/delegation/framework";
import {
  signDelegationWithKey,
  type ManagerKey,
} from "../src/delegation/manager-key";
import {
  loadManagerKey,
  type KeyStorage,
} from "../src/delegation/manager-key-store";
import {
  buildManagerLink,
  requireReadableTerms,
  signManagerLink,
} from "../src/delegation/manager-link";
import {
  accountLinkTriples,
  checkManagerPublication,
  decodeManagerPublication,
  prepareAccountLinks,
  prepareManagerLinkPublication,
  prepareManagerPublication,
  type ManagerPublication,
  type PublishPlan,
} from "../src/delegation/publication";
import {
  checkPublicationThroughManager,
  delegationEdgesThroughManager,
  listPublishedThroughManager,
} from "../src/delegation/published-delegations";
import { askPublisher } from "../src/delegation/publisher-client";
import { planSave } from "../src/delegation/relay-plan";
import { isDisabled } from "../src/delegation/revocation";
import {
  delegationTypedData,
  type SignedDelegation,
} from "../src/delegation/signing";
import type { WalletCall } from "../src/delegation/voting-account";
import { multivaultV2Abi } from "../src/intuition/abi";
import {
  CHAIN_ID,
  DrySkip,
  assertTestnet,
  cliFlags,
  client,
  config,
  createRun,
  deployBlock,
  iso,
  json,
  owsWallet,
  pin,
  predicates,
  publishedContext,
  publisher,
  selfTest,
  waitUntil,
  type BaseState,
  type Wallet,
} from "./testnet-harness";

// --------------------------------------------------------------- configuration

const {
  dry: DRY,
  stateFile: STATE_FILE,
  only: ONLY,
  flag,
} = cliFlags(process.argv.slice(2));
const APP_URL = flag("app");
const KEYS_FILE = flag("keys");
const TOTAL = flag("total");
const NEEDS_PUBLISHER = process.argv.includes("--publisher");

function noPublisher(): never {
  throw new Error("The 13579 manifest names no Quest publisher");
}
/** The Quest publisher the manifest names (ADR 0027). */
const PUBLISHER: Address = publisher ?? noPublisher();

/**
 * The delegation's owner, the carrier that relays its voice, and the relay's
 * delegate.
 */
const OWNER = 6;
const CARRIER = 7;
const NEXT = 8;

/**
 * The manager link's cap per quest: uncapped, as the app's setup signs it
 * (ADR 0073).
 */
const MANAGER_LINK_CAP = maxUint256;
/**
 * The run funds nothing (amounts are the user's): a setup step that needs an
 * amount stops it, so these are never sent.
 */
const NO_AMOUNTS: SetupAmounts = { budget: 0n, float: 0n };
/**
 * The gateways the app reads pinned files from
 * (`apps/web/src/lib/constants.ts`, `apps/web/src/quests/use-quests.ts`), the
 * second when the first fails.
 */
const IPFS_GATEWAYS = [
  "https://ipfs.io/ipfs",
  "https://gateway.pinata.cloud/ipfs",
] as const;

/** One delegate, all of the total, on every quest: the editor's new row. */
const rowFor = (delegate: Address) => ({
  delegate,
  percent: 100,
  domainId: config.collectionId,
});

// ----------------------------------------------------------------------- state

/** A link this run signed: when it ends, and where it was published. */
type Signed = {
  kind: "delegation" | "relay";
  by: number;
  to: number;
  delegation: SignedDelegation;
  /** The chain's block timestamp the save read before signing. */
  signedAt: bigint;
  tripleId: Hex | null;
  publishedBy: "publisher" | "wallet" | null;
};

type State = BaseState & {
  /** Each wallet's v3 manager link, by wallet number. */
  links: Record<string, SignedDelegation>;
  /** The links the saves signed: `6-7`, `7-8` and the relay `relay-7-8`. */
  signed: Record<string, Signed>;
};

const run = createRun<State>({
  dry: DRY,
  stateFile: STATE_FILE,
  only: ONLY,
  initial: () => ({ done: {}, keys: {}, links: {}, signed: {} }),
});
const { state, save, step, assert, note } = run;

const keysFileSchema = z.object({ keys: z.record(z.string(), z.string()) });
function earlierKeys(): Record<string, string> {
  if (!KEYS_FILE) return {};
  const parsed = keysFileSchema.safeParse(
    JSON.parse(readFileSync(KEYS_FILE, "utf8")),
  );
  // the file holds browser keys: its content is never printed
  if (!parsed.success) throw new Error("--keys names no run's state file");
  return parsed.data.keys;
}
const earlier = earlierKeys();
/** This run's keys first, then the earlier run's, which are only read. */
const keys: KeyStorage = {
  get: async (id) => (await run.keys.get(id)) ?? earlier[id] ?? null,
  set: (id, value) => run.keys.set(id, value),
  delete: (id) => run.keys.delete(id),
};

const { published, links } = await publishedContext();
const setupCtx: SetupContext = {
  config,
  client,
  keys,
  links,
  fromBlock: deployBlock,
};

type Member = { n: number; w: Wallet; wallet: Address; key: ManagerKey };
const members = new Map<number, Member>();
const M = (n: number): Member => {
  const m = members.get(n);
  if (!m) throw new Error(`Wallet ${n} not loaded`);
  return m;
};
const short = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;
const day = (s: bigint) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Number(s) * 1000));

function requireTotal(): bigint {
  if (TOTAL) return parseEther(TOTAL);
  const why =
    "--total=<TRUST per quest> is required: the cap a save signs is the user's";
  throw DRY ? new DrySkip(why) : new Error(why);
}

// --------------------------------------------------------------------- sending

/**
 * A wallet transaction: OWS signs it, its signer is recovered and compared,
 * then it is sent.
 */
async function sendChecked(
  m: Member,
  call: WalletCall,
  what: string,
): Promise<Hex> {
  if (DRY) throw new DrySkip(`${what} (wallet ${m.n} transaction)`);
  const request = await m.w.prepareTransactionRequest({
    to: call.to,
    data: call.data,
    value: call.value,
  });
  const serializedTransaction = await m.w.signTransaction(request);
  const signer = await recoverTransactionAddress({ serializedTransaction });
  assert(
    `${what}: signed, not sent, by ${short(signer)}, wallet ${m.n}'s address`,
    isAddressEqual(signer, m.wallet),
    signer,
  );
  const hash = await client.sendRawTransaction({ serializedTransaction });
  const receipt = await client.waitForTransactionReceipt({ hash });
  run.record(what, hash, receipt.gasUsed);
  if (receipt.status !== "success")
    throw new Error(`${what} reverted on chain: ${hash}`);
  return hash;
}

type Ows = {
  signTransaction(
    wallet: string,
    chain: string,
    txHex: string,
    passphrase?: string | null,
    index?: number | null,
    vaultPath?: string | null,
  ): { signature: string; recoveryId?: number | null };
};

/** The OWS bindings the app's server loads (`apps/web`) to sign. */
function appOws(): Ows {
  // require returns any: the shape above is the subset this script calls
  return createRequire(
    new URL("../../../apps/web/package.json", import.meta.url),
  )("@open-wallet-standard/core") as Ows;
}

/**
 * Who an OWS wallet signs as at `index` (null: what the publisher's
 * `signAndSend` passes): it signs, without sending, a transaction a million
 * nonces ahead of `from`'s, which can never be mined, and the signer is
 * recovered (`CLAUDE.md`, "Test wallets").
 */
async function owsSignsAs(
  wallet: string,
  from: Address,
  opts: {
    token: string | null;
    index: number | null;
    vaultPath: string | null;
  },
): Promise<Address> {
  const [nonce, fees] = await Promise.all([
    client.getTransactionCount({ address: from }),
    client.estimateFeesPerGas(),
  ]);
  const tx = {
    chainId: CHAIN_ID,
    type: "eip1559",
    to: config.multivault,
    value: 0n,
    data: "0x",
    nonce: nonce + 1_000_000,
    gas: 21_000n,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
  } as const;
  const { signature, recoveryId } = appOws().signTransaction(
    wallet,
    `eip155:${CHAIN_ID}`,
    serializeTransaction(tx),
    opts.token,
    opts.index,
    opts.vaultPath,
  );
  const raw = signature.replace(/^0x/, "");
  const v = Number.parseInt(raw.slice(128, 130) || "0", 16);
  return recoverTransactionAddress({
    serializedTransaction: serializeTransaction(tx, {
      r: `0x${raw.slice(0, 64)}`,
      s: `0x${raw.slice(64, 128)}`,
      yParity: recoveryId ?? (v >= 27 ? v - 27 : v),
    }),
  });
}

/**
 * The browser's `fetch` of the app's routes, sent to `--app` with the wallet
 * cookie the app sets on connect.
 */
function appFetch(wallet: Address): typeof fetch {
  const base = APP_URL;
  if (!base) throw new Error("--app is required to ask the Quest publisher");
  const call = (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(new URL(input instanceof Request ? input.url : input, base), {
      ...init,
      headers: {
        ...Object.fromEntries(new Headers(init?.headers)),
        cookie: `bp-wallet=${wallet}`,
      },
    });
  // the publisher client only calls it, never `fetch.preconnect`
  return call as typeof fetch;
}

/**
 * The hooks' order (ADR 0027): the publisher's own check, then the Quest
 * publisher, then the signer's wallet when the publisher is not available.
 */
async function publish(
  m: Member,
  publication: ManagerPublication,
  what: string,
): Promise<{ tripleId: Hex; by: "publisher" | "wallet" }> {
  const verdict = await checkPublicationThroughManager(published, publication);
  assert(
    `${what}: the check the Quest publisher runs accepts it (checkPublicationThroughManager)`,
    verdict.ok,
    verdict.ok ? "" : json(verdict.fault),
  );
  if (DRY) throw new DrySkip(`${what}: its publication`);
  const asked = APP_URL
    ? await askPublisher(publication, appFetch(m.wallet))
    : ({ kind: "unavailable" } as const);
  if (asked.kind === "refused")
    throw new Error(
      `${what}: the Quest publisher refused it: ${asked.message}`,
    );
  if (asked.kind === "published") {
    for (const t of asked.transactions) {
      const [tx, receipt] = await Promise.all([
        client.getTransaction({ hash: t.hash }),
        client.getTransactionReceipt({ hash: t.hash }),
      ]);
      run.record(`publisher: ${what} (${t.part})`, t.hash, receipt.gasUsed);
      assert(
        `${what}: the publisher's ${t.part} transaction comes from the manifest's publisher`,
        isAddressEqual(tx.from, PUBLISHER),
        tx.from,
      );
    }
    if (!asked.tripleId)
      throw new Error(`${what}: the publisher names no triple`);
    return { tripleId: asked.tripleId, by: "publisher" };
  }
  assert(
    `${what}: no Quest publisher answers${APP_URL ? ` at ${APP_URL}` : ""}, so wallet ${m.n} publishes it, as the app does`,
    !NEEDS_PUBLISHER,
    "--publisher: the Quest publisher must publish it",
  );
  const isLink = publication.kind === "manager-link";
  const plan = await publishPlan(publication);
  if (plan.kind !== "ready") throw new Error(`${what}: ${plan.reason}`);
  const accountCalls = isLink
    ? await prepareAccountLinks({
        client,
        multivault: config.multivault,
        triples: accountLinkTriples({
          predicates,
          wallet: m.wallet,
          votingAccount: publication.delegation.delegator,
        }),
      })
    : [];
  for (const [i, call] of plan.calls.entries())
    await sendChecked(m, call, `${what} (${plan.parts[i].kind})`);
  for (const call of accountCalls)
    await sendChecked(m, call, `${what} (wallet, has voting account, VA)`);
  return { tripleId: plan.tripleId, by: "wallet" };
}

/** The pin and the transactions that publish it from the signer's wallet. */
function publishPlan(publication: ManagerPublication): Promise<PublishPlan> {
  const args = { client, pin, multivault: config.multivault, publication };
  if (publication.kind !== "manager-link")
    return prepareManagerPublication({
      ...args,
      predicateId: published.predicateId,
    });
  const predicateId = predicates.hasDelegationManagerId;
  if (!predicateId)
    throw new Error("The manifest names no has delegation account predicate");
  return prepareManagerLinkPublication({ ...args, predicateId });
}

// ----------------------------------------------------------------------- reads

/**
 * The wallet's live v3 manager link, and the delegate link the delegations to
 * it name.
 */
async function linkedSide(n: number) {
  const m = M(n);
  const active = await activeManager({ config, client, links }, m.wallet);
  if (active.kind !== "linked") {
    const why = `wallet ${n} has no live v3 manager link (${active.kind})`;
    // a dry run signs no manager link, so the saves after the setup stop here
    throw DRY ? new DrySkip(`${why}: the setup signs it`) : new Error(why);
  }
  return {
    link: active.link,
    manager: active.manager.address,
    delegateLink: active.delegateLink,
  };
}

/** The wallet's live delegations, as "My delegates" reads them. */
async function givenBy(wallet: Address): Promise<CurrentDelegation[]> {
  const out: CurrentDelegation[] = [];
  for (const p of await listPublishedThroughManager(published, wallet)) {
    if (!p.usable || p.kind !== "delegation") continue;
    const terms = delegationTerms(p.chain[0], config);
    if (terms)
      out.push({
        hash: p.chain[0].hash,
        delegate: p.delegate,
        domainId: terms.domainId,
        cap: terms.capPerQuest,
      });
  }
  return out;
}

const nowOnChain = async () => (await client.getBlock()).timestamp;

// ----------------------------------------------------------------------- steps

/** Signs one link with the save's end, records it, then publishes it. */
async function signAndPublish(
  label: string,
  m: Member,
  to: Member,
  kind: Signed["kind"],
  unsigned: Parameters<typeof signDelegationWithKey>[1],
  signedAt: bigint,
): Promise<Signed> {
  const done = state.signed[label];
  if (done?.tripleId) {
    note(`${label}: signed and published in an earlier run`);
    return done;
  }
  if (DRY) throw new DrySkip(`${label}: wallet ${m.n}'s key signs it`);
  const delegation = await signDelegationWithKey(m.key, unsigned, CHAIN_ID);
  const end = expiryOf(delegation);
  assert(
    `${label}: signed to end on ${end === null ? "no day" : `${iso(end)} (${day(end)})`}, a year after the block the save read (${iso(signedAt)})`,
    end !== null && end === delegationEndsAt(signedAt),
    `${end}`,
  );
  const signed: Signed = {
    kind,
    by: m.n,
    to: to.n,
    delegation,
    signedAt,
    tripleId: null,
    publishedBy: null,
  };
  state.signed[label] = signed;
  save();
  const out = await publish(
    m,
    {
      chainId: CHAIN_ID,
      kind,
      from: m.wallet,
      to: to.wallet,
      delegation,
    },
    label,
  );
  signed.tripleId = out.tripleId;
  signed.publishedBy = out.by;
  save();
  note(`${label}: ${short(delegation.hash)}, triple ${out.tripleId}`);
  return signed;
}

async function setUp(n: number): Promise<void> {
  const m = M(n);
  const before = await readSetupState(setupCtx, m.wallet);
  const plan = planSetup(before, DEFAULT_SETUP_OPTIONS, NO_AMOUNTS);
  if (plan.kind !== "steps")
    throw new Error(`Wallet ${n}'s setup is blocked: ${plan.reason}`);
  const ids = plan.steps.map((s) => s.id);
  note(`wallet ${n}'s setup left: ${ids.join(", ") || "nothing"}`);
  const other = ids.filter(
    (id) => id !== "approve-deposit" && id !== "sign-manager-link",
  );
  assert(
    `wallet ${n}: the setup asks only for the approval and the manager link, no amount`,
    other.length === 0,
    other.join(", "),
  );
  if (ids.includes("approve-deposit"))
    await sendChecked(
      m,
      await buildSetupCall(config, before, "approve-deposit", NO_AMOUNTS),
      `wallet ${n}: approve its voting account (DEPOSIT)`,
    );
  if (!ids.includes("sign-manager-link")) return;
  let link = state.links[n];
  if (!link) {
    const unsigned = await buildManagerLink({
      config,
      wallet: m.wallet,
      capPerQuest: MANAGER_LINK_CAP,
      manager: before.manager,
    });
    if (DRY) throw new DrySkip(`wallet ${n} signs its manager link`);
    link = await signManagerLink(m.w, unsigned, config);
    const signer = await recoverTypedDataAddress({
      ...delegationTypedData(link, CHAIN_ID),
      signature: link.signature,
    });
    assert(
      `wallet ${n}: OWS signed its manager link as wallet ${n}`,
      isAddressEqual(signer, m.wallet),
      signer,
    );
    state.links[n] = link;
    save();
  }
  const publication: ManagerPublication = {
    chainId: CHAIN_ID,
    kind: "manager-link",
    from: m.wallet,
    to: m.wallet,
    delegation: link,
  };
  const check = await checkManagerPublication(client, config, publication);
  assert(
    `wallet ${n}: the payload is its manager link (checkManagerPublication)`,
    check.ok,
    check.ok ? "" : json(check.fault),
  );
  const out = await publish(m, publication, `wallet ${n}'s manager link`);
  note(
    `wallet ${n}'s manager link ${short(link.hash)}, triple ${out.tripleId}`,
  );
  const hash = link.hash.toLowerCase();
  await waitUntil(`wallet ${n}'s manager link on the indexer`, async () => {
    const active = await activeManager({ config, client, links }, m.wallet);
    return active.kind === "linked" && active.link.hash.toLowerCase() === hash;
  });
}

/**
 * The pinned file `cid` names, from the first of the app's gateways that
 * serves it.
 */
async function pinnedFile(cid: string): Promise<unknown> {
  for (const gateway of IPFS_GATEWAYS) {
    try {
      const res = await fetch(`${gateway}/${cid}`, {
        signal: AbortSignal.timeout(60_000),
      });
      const body: unknown = res.ok ? await res.json() : null;
      if (res.ok) return body;
      note(`${gateway} answered HTTP ${res.status} for ${cid}`);
    } catch (error) {
      note(
        `${gateway} did not serve ${cid}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  throw new Error(`No gateway served ${cid}`);
}

/**
 * Reads one published link back: the chain's atom, the file it names, and
 * the indexer's row.
 */
async function readBack(label: string, indexed: SignedDelegation | undefined) {
  const s = state.signed[label];
  if (!s?.tripleId) {
    const why = `${label} was not published`;
    throw DRY ? new DrySkip(`${why}: the saves publish it`) : new Error(why);
  }
  const signedEnd = expiryOf(s.delegation);
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const;
  const [subject, predicate] = await client.readContract({
    ...vault,
    functionName: "triple",
    args: [s.tripleId],
  });
  assert(
    `${label}: its triple is (L, delegates to, wallet ${s.to}) on chain`,
    predicate.toLowerCase() === published.predicateId.toLowerCase(),
    predicate,
  );
  const uri = hexToString(
    await client.readContract({
      ...vault,
      functionName: "atom",
      args: [subject],
    }),
  );
  assert(
    `${label}: its atom's data on chain is a pinned file`,
    uri.startsWith("ipfs://"),
    uri,
  );
  const file = await pinnedFile(uri.slice("ipfs://".length));
  const description =
    file && typeof file === "object" && "description" in file
      ? file.description
      : null;
  const fromChain = decodeManagerPublication(
    typeof description === "string" ? description : null,
  );
  assert(
    `${label}: the file the chain names holds the signed link (its hash)`,
    fromChain?.delegation.hash.toLowerCase() ===
      s.delegation.hash.toLowerCase(),
    fromChain?.delegation.hash ?? "unreadable",
  );
  const chainEnd = fromChain ? expiryOf(fromChain.delegation) : null;
  const timestamp = fromChain?.delegation.caveats.find((c) =>
    isAddressEqual(c.enforcer, FRAMEWORK.enforcers.timestamp),
  );
  assert(
    `${label}: from the chain, TimestampEnforcer ${short(FRAMEWORK.enforcers.timestamp)} terms ${timestamp?.terms ?? "none"}, the end ${chainEnd === null ? "none" : iso(chainEnd)}`,
    chainEnd !== null && chainEnd === signedEnd,
    `${chainEnd}`,
  );
  const indexerEnd = indexed ? expiryOf(indexed) : null;
  assert(
    `${label}: from the indexer, the end ${indexerEnd === null ? "none" : iso(indexerEnd)}`,
    indexerEnd !== null && indexerEnd === signedEnd,
    `${indexerEnd}`,
  );
  assert(
    `${label}: not disabled on the DelegationManager, and in force now`,
    !(await isDisabled(client, s.delegation.hash)) &&
      !hasEnded(s.delegation, await nowOnChain()),
  );
  return signedEnd ?? 0n;
}

// ------------------------------------------------------------------------ main

await assertTestnet();

// loaded before the steps: a step an earlier run passed is not run again
for (const n of [OWNER, CARRIER, NEXT]) {
  const w = owsWallet(n);
  const wallet = w.account.address;
  const key = await loadManagerKey(CHAIN_ID, wallet, keys);
  if (!key) throw new Error(`No browser key for wallet ${n} in --keys`);
  members.set(n, { n, w, wallet, key });
}

await step(
  "E0",
  "preflight: the wallets, their setup on v3, the publisher",
  async () => {
    note(`enforcer ${config.enforcer} (v3), deployed at block ${deployBlock}`);
    await selfTest([...members.values()].map((m) => m.w));
    for (const m of members.values()) {
      const st: SetupState = await readSetupState(setupCtx, m.wallet);
      const plan = planSetup(st, DEFAULT_SETUP_OPTIONS, NO_AMOUNTS);
      note(
        `wallet ${m.n} ${m.wallet} (HD index ${m.n - 1}): voting account ${st.votingAccount}, DA v${st.manager.version} ${st.manager.address}; setup left: ${plan.kind === "steps" ? plan.steps.map((s) => s.id).join(", ") || "nothing" : plan.reason}`,
      );
      assert(
        `wallet ${m.n}: voting account deployed and funded, its key and the wallet sign for its DA`,
        st.votingAccountDeployed &&
          st.budget > 0n &&
          st.managerDeployed &&
          st.walletIsManagerSigner &&
          st.keyIsManagerSigner,
      );
      if (
        plan.kind === "steps" &&
        plan.steps.some((s) => s.id === "sign-manager-link")
      )
        await requireReadableTerms(
          client,
          config,
          await buildManagerLink({
            config,
            wallet: m.wallet,
            capPerQuest: MANAGER_LINK_CAP,
            manager: st.manager,
          }),
        );
    }
    note("the v3 enforcer reads the 224-byte terms the manager links sign");
    for (const k of [
      "QUEST_PUBLISHER_WALLET",
      "QUEST_PUBLISHER_OWS_TOKEN",
      "OWS_VAULT_PATH",
      "INTUITION_PIN_API_KEY",
    ])
      note(`${k} set: ${Boolean(process.env[k])}`);
    const owner = M(OWNER);
    const ownerSigns = await owsSignsAs(
      `${process.env.OWS_PREFIX ?? "trust-testing-account"}${OWNER}`,
      owner.wallet,
      { token: null, index: OWNER - 1, vaultPath: null },
    );
    assert(
      `the never-sent signature reads its signer: wallet ${OWNER} at index ${OWNER - 1} signs as itself`,
      isAddressEqual(ownerSigns, owner.wallet),
      ownerSigns,
    );
    const publisherWallet = process.env.QUEST_PUBLISHER_WALLET;
    const signer = publisherWallet
      ? await owsSignsAs(publisherWallet, PUBLISHER, {
          token: process.env.QUEST_PUBLISHER_OWS_TOKEN || null,
          index: null,
          vaultPath: process.env.OWS_VAULT_PATH || null,
        }).catch((e: unknown) => {
          note(
            `the publisher's wallet does not sign: ${e instanceof Error ? e.message : String(e)}`,
          );
          return null;
        })
      : null;
    if (signer)
      assert(
        `the publisher's wallet signs, without sending, as the manifest's publisher ${PUBLISHER}`,
        isAddressEqual(signer, PUBLISHER),
        signer,
      );
    if (NEEDS_PUBLISHER && !signer)
      run.blocked(
        "--publisher: no wallet here signs as the manifest's publisher",
      );
    if (APP_URL) {
      // an unreadable payload is refused before any chain read: 400 with a
      // publisher, 503 without one
      const res = await appFetch(M(OWNER).wallet)(
        "/resources/publish-delegation",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ payload: "{}", version: 2 }),
        },
      );
      note(
        `${APP_URL}: the Quest publisher ${res.status === 400 ? "is configured" : `is not available (HTTP ${res.status})`}`,
      );
      if (NEEDS_PUBLISHER)
        assert(
          "the app's Quest publisher is configured",
          res.status === 400,
          `${res.status}`,
        );
    }
    const signedAt = await nowOnChain();
    note(
      `a save signed now would read ${iso(signedAt)} and end on ${iso(delegationEndsAt(signedAt))} (${day(delegationEndsAt(signedAt))})`,
    );
    note(
      `the saves: wallet ${OWNER} gives wallet ${CARRIER} ${TOTAL ?? "<--total>"} TRUST per quest on every quest; wallet ${CARRIER} gives wallet ${NEXT} the same and passes wallet ${OWNER}'s voice on to it`,
    );
  },
);

for (const [id, n] of [
  ["E1", OWNER],
  ["E2", CARRIER],
  ["E3", NEXT],
] as const)
  await step(id, `wallet ${n} sets up on v3 as the app does`, () => setUp(n));

await step(
  "E4",
  `wallet ${OWNER} saves wallet ${CARRIER} as its delegate: a delegation that ends a year later`,
  async () => {
    const m = M(OWNER);
    const to = M(CARRIER);
    const total = requireTotal();
    const side = await linkedSide(OWNER);
    await requireReadableTerms(client, config, side.link);
    assert(
      `wallet ${OWNER}'s voting account holds a budget`,
      (await client.getBalance({ address: side.link.delegator })) > 0n,
    );
    const now = await nowOnChain();
    const plan = planSave({
      total,
      rows: [rowFor(to.wallet)],
      current: await givenBy(m.wallet),
      voices: await readCarriedVoicesThroughManager(
        published,
        client,
        m.wallet,
        now,
      ),
      relays: [],
      levels: config,
    });
    if (plan.kind === "invalid") throw new Error(plan.reason);
    const edges = await delegationEdgesThroughManager(published);
    assert(
      `no loop through wallet ${CARRIER}`,
      !findCycle(edges, { from: m.wallet, to: to.wallet }).cycle,
    );
    const label = `${OWNER}-${CARRIER}`;
    const done = Boolean(state.signed[label]?.tripleId);
    const s = plan.sign.find((d) => isAddressEqual(d.delegate, to.wallet));
    assert(
      `the save signs one delegation, to wallet ${CARRIER}, and no relay${done ? " (signed in an earlier run)" : ""}`,
      (done || (plan.sign.length === 1 && !!s)) && plan.signRelays.length === 0,
      json(plan),
    );
    if (s && !done) {
      // every link a save signs ends a year after the block it reads
      // (ADR 0205)
      const signedAt = await nowOnChain();
      const next = await linkedSide(CARRIER);
      await signAndPublish(
        label,
        m,
        to,
        "delegation",
        buildDelegation({
          config,
          managerLink: side.link,
          delegateManager: next.manager,
          delegateLink: next.delegateLink,
          domainId: s.domainId,
          capPerQuest: s.cap,
          expiresAt: delegationEndsAt(signedAt),
        }),
        signedAt,
      );
    }
    const hash =
      state.signed[`${OWNER}-${CARRIER}`].delegation.hash.toLowerCase();
    await waitUntil(
      `wallet ${CARRIER} carries wallet ${OWNER}'s voice`,
      async () =>
        (
          await readCarriedVoicesThroughManager(
            published,
            client,
            to.wallet,
            await nowOnChain(),
          )
        ).some((v) => v.hash.toLowerCase() === hash),
    );
  },
);

await step(
  "E5",
  `wallet ${CARRIER} saves wallet ${NEXT} as its delegate: its delegation and the relay of wallet ${OWNER}'s voice, each ending a year later`,
  async () => {
    const m = M(CARRIER);
    const to = M(NEXT);
    const total = requireTotal();
    const side = await linkedSide(CARRIER);
    await requireReadableTerms(client, config, side.link);
    assert(
      `wallet ${CARRIER}'s voting account holds a budget`,
      (await client.getBalance({ address: side.link.delegator })) > 0n,
    );
    const now = await nowOnChain();
    const voices = await readCarriedVoicesThroughManager(
      published,
      client,
      m.wallet,
      now,
    );
    const parent = state.signed[`${OWNER}-${CARRIER}`];
    const voice = voices.find(
      (v) =>
        parent && v.hash.toLowerCase() === parent.delegation.hash.toLowerCase(),
    );
    if (!voice)
      throw new Error(
        `Wallet ${CARRIER} does not carry wallet ${OWNER}'s voice`,
      );
    const plan = planSave({
      total,
      rows: [rowFor(to.wallet)],
      current: await givenBy(m.wallet),
      voices,
      relays: liveRelaysThroughManager(
        await listPublishedThroughManager(published, m.wallet),
        m.wallet,
        config,
      ),
      levels: config,
    });
    if (plan.kind === "invalid") throw new Error(plan.reason);
    const edges = await delegationEdgesThroughManager(published);
    assert(
      `no loop through wallet ${NEXT}`,
      !findCycle(edges, { from: m.wallet, to: to.wallet }).cycle,
    );
    const ownLabel = `${CARRIER}-${NEXT}`;
    const relayLabel = `relay-${CARRIER}-${NEXT}`;
    const ownDone = Boolean(state.signed[ownLabel]?.tripleId);
    const relayDone = Boolean(state.signed[relayLabel]?.tripleId);
    const own = plan.sign.find((d) => isAddressEqual(d.delegate, to.wallet));
    const relay = plan.signRelays.find(
      (r) =>
        r.parent.toLowerCase() === voice.hash.toLowerCase() &&
        isAddressEqual(r.delegate, to.wallet),
    );
    assert(
      `the save signs one delegation to wallet ${NEXT} and one relay of wallet ${OWNER}'s voice to it${ownDone || relayDone ? " (part signed in an earlier run)" : ""}`,
      (ownDone || (plan.sign.length === 1 && !!own)) &&
        (relayDone || (plan.signRelays.length === 1 && !!relay)),
      json(plan),
    );
    // one end for every link this save signs, a year after the block it reads
    const signedAt = await nowOnChain();
    const expiresAt = delegationEndsAt(signedAt);
    const next = await linkedSide(NEXT);
    if (own && !ownDone)
      await signAndPublish(
        ownLabel,
        m,
        to,
        "delegation",
        buildDelegation({
          config,
          managerLink: side.link,
          delegateManager: next.manager,
          delegateLink: next.delegateLink,
          domainId: own.domainId,
          capPerQuest: own.cap,
          expiresAt,
        }),
        signedAt,
      );
    if (relay && !relayDone)
      await signAndPublish(
        relayLabel,
        m,
        to,
        "relay",
        buildRelay({
          config,
          parent: voice.leaf,
          carrierManager: side.manager,
          nextManager: next.manager,
          delegateLink: next.delegateLink,
          domainId: relay.domainId,
          capPerQuest: relay.cap,
          expiresAt,
        }),
        signedAt,
      );
    const wanted = [ownLabel, relayLabel].map((l) =>
      state.signed[l].delegation.hash.toLowerCase(),
    );
    await waitUntil(`wallet ${NEXT} carries both`, async () => {
      const carried = await readCarriedVoicesThroughManager(
        published,
        client,
        to.wallet,
        await nowOnChain(),
      );
      return wanted.every((h) =>
        carried.some((v) => v.hash.toLowerCase() === h),
      );
    });
  },
);

await step(
  "E6",
  "the ends read back from the chain and from the indexer",
  async () => {
    const now = await nowOnChain();
    const carriedBy7 = await readCarriedVoicesThroughManager(
      published,
      client,
      M(CARRIER).wallet,
      now,
    );
    const carriedBy8 = await readCarriedVoicesThroughManager(
      published,
      client,
      M(NEXT).wallet,
      now,
    );
    const leafOf = (voices: typeof carriedBy7, label: string) =>
      voices.find(
        (v) =>
          v.hash.toLowerCase() ===
          state.signed[label]?.delegation.hash.toLowerCase(),
      )?.leaf;
    const delegationEnd = await readBack(
      `${OWNER}-${CARRIER}`,
      leafOf(carriedBy7, `${OWNER}-${CARRIER}`),
    );
    const ownEnd = await readBack(
      `${CARRIER}-${NEXT}`,
      leafOf(carriedBy8, `${CARRIER}-${NEXT}`),
    );
    const relayEnd = await readBack(
      `relay-${CARRIER}-${NEXT}`,
      leafOf(carriedBy8, `relay-${CARRIER}-${NEXT}`),
    );
    for (const [label, end] of [
      [`${OWNER}-${CARRIER}`, delegationEnd],
      [`${CARRIER}-${NEXT}`, ownEnd],
      [`relay-${CARRIER}-${NEXT}`, relayEnd],
    ] as const) {
      const s = state.signed[label];
      note(
        `${label}: ${s.delegation.hash}, triple ${s.tripleId}, published by ${s.publishedBy}; signed at ${iso(s.signedAt)}, ends ${iso(end)} (${day(end)}), ${(end - s.signedAt) / 86_400n} days later`,
      );
    }
    assert(
      `the relay ends a year after its own signature, ${relayEnd - delegationEnd} s after the voice it passes on, which ends first`,
      relayEnd - state.signed[`relay-${CARRIER}-${NEXT}`].signedAt ===
        DELEGATION_LIFETIME && relayEnd > delegationEnd,
    );
  },
);

run.report();

import {
  createPublicClient,
  http as viemHttp,
  RpcRequestError,
  type Address,
  type Chain,
  type HttpTransportConfig,
  type PublicClient,
  type Transport,
} from "viem";

import { INTUITION } from "../intuition/network";
import { keyAccount, type ManagerKey } from "./manager-key";
import { keySubmitter, type Submitter } from "./user-operation";

/**
 * The one client every delegation read goes through. The Intuition RPC
 * limits requests per client (429, `-31002 Bandwidth limit exceeded`), and a
 * profile load verifies many published chains at once: concurrent contract
 * reads are folded into one Multicall3 call, other requests into one JSON-RPC
 * batch, and a refused request is retried twice with backoff, then fails as
 * `NetworkBusyError`; when the RPC asks for a long wait it does so at once.
 */

/** Multicall3 at its canonical address: verified on the 13579 explorer, code read on 1155. */
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";

/** How long a batch waits for more requests: the reads of one render land in one batch. */
const BATCH_WAIT_MS = 16;
/** Calls the Intuition RPC takes in one batch: it refuses all of a longer one, "Invalid Request" (both networks, 2026-12-23). */
const BATCH_SIZE = 20;
const RETRIES = 2;
/** The longest `Retry-After` worth sitting through: two retries, so 10 s at most. viem sleeps as long as told, and the Intuition RPC says 900 s. */
const MAX_RETRY_WAIT_MS = 5_000;

/**
 * A rate limit that was not worth, or not ended by, waiting. It is an
 * `RpcRequestError` without an HTTP status, so viem passes it on unretried.
 */
export class NetworkBusyError extends RpcRequestError {
  constructor(url: string) {
    super({
      body: {},
      error: { code: -31002, message: "Bandwidth limit exceeded" },
      url,
    });
    this.name = "NetworkBusyError";
    // `message` was built from the old `shortMessage`, and the app shows `message`.
    const busy = "The network is busy. Please try again later.";
    this.message = this.message.replace(this.shortMessage, busy);
    this.shortMessage = busy;
  }
}

/** `fetchFn`, throwing `NetworkBusyError` on a 429 whose `Retry-After` is too long. */
function refuseLongWaits(url: string, fetchFn?: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await (fetchFn ?? fetch)(input, init);
    const after = response.headers.get("Retry-After");
    if (response.status !== 429 || !after) return response;
    // Seconds or an HTTP date, read as viem reads it. An unreadable one gives NaN, which passes: viem then backs off.
    const seconds = Number.parseInt(after, 10);
    const wait = Number.isNaN(seconds)
      ? Date.parse(after) - Date.now()
      : seconds * 1000;
    if (wait > MAX_RETRY_WAIT_MS) throw new NetworkBusyError(url);
    return response;
  };
}

/**
 * viem's `http`, except that a 429 left after its retries is `NetworkBusyError`
 * too: a browser can't see `Retry-After` unless the RPC exposes it.
 */
function http(url: string, config: HttpTransportConfig): Transport {
  const transport = viemHttp(url, config);
  return (options) => {
    const inner = transport(options);
    const request = ((args, requestOptions) =>
      inner.request(args, requestOptions).catch((error: unknown) => {
        if ((error as { status?: number }).status === 429)
          throw new NetworkBusyError(url);
        throw error;
      })) as typeof inner.request;
    return { ...inner, request };
  };
}

/** A batched public client for `chain`; `url` and `fetchFn` default to the chain's RPC and the global fetch. */
export function createDelegationClient(
  chain: Chain,
  {
    url = chain.rpcUrls.default.http[0],
    fetchFn,
  }: { url?: string; fetchFn?: typeof fetch } = {},
): PublicClient {
  return createPublicClient({
    chain: {
      ...chain,
      contracts: { ...chain.contracts, multicall3: { address: MULTICALL3 } },
    },
    transport: http(url, {
      batch: { wait: BATCH_WAIT_MS, batchSize: BATCH_SIZE },
      retryCount: RETRIES,
      fetchFn: refuseLongWaits(url, fetchFn),
    }),
    batch: { multicall: { wait: BATCH_WAIT_MS } },
  });
}

let shared: PublicClient | undefined;

/** The app's delegation client on the active Intuition chain, created once. */
export function delegationClient(): PublicClient {
  shared ??= createDelegationClient(INTUITION.chain);
  return shared;
}

/**
 * The browser key as `handleOps` sender (spec/plan/delegation-account.md
 * "Accounts"): it signs and sends its own transactions on the active
 * Intuition chain and pays their gas from its float; no wallet popup.
 */
export function managerKeySubmitter(
  key: Pick<ManagerKey, "privateKey">,
): Submitter {
  const url = INTUITION.chain.rpcUrls.default.http[0];
  return keySubmitter(
    keyAccount(key),
    INTUITION.chain,
    http(url, { retryCount: RETRIES, fetchFn: refuseLongWaits(url) }),
  );
}

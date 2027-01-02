// @vitest-environment node
import {
  decodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { intuitionTestnet } from "../intuition/network";
import {
  createDelegationClient,
  managerKeySubmitter,
  MULTICALL3,
} from "./rpc-client";

const disabledAbi = parseAbi([
  "function disabledDelegations(bytes32 hash) view returns (bool)",
]);
const MANAGER: Address = "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3";
const ENTRY_POINT: Address = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

type RpcCall = { id: number; method: string; params: unknown[] };

/** An RPC endpoint that counts the HTTP requests it receives and the JSON-RPC calls inside them. */
function countingEndpoint() {
  const seen = { posts: 0, calls: [] as string[] };
  const answer = ({ id, method, params }: RpcCall) => {
    seen.calls.push(method);
    if (method === "eth_chainId")
      return { jsonrpc: "2.0", id, result: "0x350b" };
    if (method === "eth_getCode") return { jsonrpc: "2.0", id, result: "0x" };
    if (method === "eth_getBalance")
      return { jsonrpc: "2.0", id, result: "0x1" };
    if (method === "eth_call") {
      const { data } = params[0] as { to: Hex; data: Hex }; // eth_call's first parameter
      const { args } = decodeFunctionData({ abi: multicall3Abi, data });
      const calls = args[0] as readonly unknown[]; // aggregate3's call list
      const results = calls.map(() => ({
        success: true,
        returnData: encodeFunctionResult({
          abi: disabledAbi,
          functionName: "disabledDelegations",
          result: false,
        }),
      }));
      return {
        jsonrpc: "2.0",
        id,
        result: encodeFunctionResult({
          abi: multicall3Abi,
          functionName: "aggregate3",
          result: results,
        }),
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `no ${method}` },
    };
  };
  const fetchFn = async (_url: RequestInfo | URL, init?: RequestInit) => {
    seen.posts++;
    const body: RpcCall | RpcCall[] = JSON.parse(init?.body as string); // the transport's JSON-RPC body
    const reply = Array.isArray(body) ? body.map(answer) : answer(body);
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json" },
    });
  };
  return { seen, fetchFn };
}

describe("managerKeySubmitter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says what the browser key sent", async () => {
    const TX: Hex = `0x${"aa".repeat(32)}`;
    const answers: Record<string, unknown> = {
      eth_chainId: "0x350b",
      eth_getTransactionCount: "0x0",
      eth_getBlockByNumber: { baseFeePerGas: "0x1", transactions: [] },
      eth_maxPriorityFeePerGas: "0x1",
      // the key asks first what posting the data takes (ADR 0202): nothing on this chain
      eth_call: "0x",
      eth_sendRawTransaction: TX,
      eth_getTransactionReceipt: { transactionHash: TX, status: "0x1" },
    };
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const { id, method }: RpcCall = JSON.parse(init.body);
      return Response.json({ jsonrpc: "2.0", id, result: answers[method] });
    });
    const onSubmitted = vi.fn<(hash: Hex) => void>();

    const submitter = managerKeySubmitter(
      { privateKey: `0x${"1".padStart(64, "0")}` },
      onSubmitted,
    );
    await submitter.send({ to: MANAGER, data: "0x", value: 0n, gas: 21_000n });

    expect(onSubmitted.mock.calls).toEqual([[TX]]);
  });
});

describe("createDelegationClient: one batched client for every delegation read (fewer RPC requests)", () => {
  it("folds concurrent contract reads into one Multicall3 call in one HTTP request", async () => {
    const { seen, fetchFn } = countingEndpoint();
    const client = createDelegationClient(intuitionTestnet, {
      url: "http://rpc.test",
      fetchFn,
    });
    const hashes = Array.from(
      { length: 12 },
      (_, i) => `0x${(i + 1).toString(16).padStart(64, "0")}` as Hex,
    ); // 64 hex digits: a bytes32
    const disabled = await Promise.all(
      hashes.map((hash) =>
        client.readContract({
          address: MANAGER,
          abi: disabledAbi,
          functionName: "disabledDelegations",
          args: [hash],
        }),
      ),
    );
    expect(disabled).toEqual(hashes.map(() => false));
    expect(seen).toEqual({ posts: 1, calls: ["eth_call"] });
  });

  it("never sends more calls together than the RPC takes, twenty", async () => {
    const { seen, fetchFn } = countingEndpoint();
    const client = createDelegationClient(intuitionTestnet, {
      url: "http://rpc.test",
      fetchFn,
    });
    const address = (i: number) =>
      `0x${(i + 1).toString(16).padStart(40, "0")}` as Address; // 40 hex digits: an address
    await Promise.all(
      Array.from({ length: 45 }, (_, i) =>
        client.getCode({ address: address(i) }),
      ),
    );
    expect(seen.calls).toHaveLength(45);
    // twenty, twenty and five
    expect(seen.posts).toBe(3);
  });

  it("sends concurrent plain requests as one JSON-RPC batch, and folds balances into Multicall3", async () => {
    const { seen, fetchFn } = countingEndpoint();
    const client = createDelegationClient(intuitionTestnet, {
      url: "http://rpc.test",
      fetchFn,
    });
    await Promise.all([
      ...[MANAGER, MULTICALL3, ENTRY_POINT].map((address) =>
        client.getCode({ address }),
      ),
      client.getBalance({ address: MANAGER }),
      client.getBalance({ address: MULTICALL3 }),
    ]);
    // three codes in one batch; both balances in one getEthBalance multicall, sent once its batch closes
    expect(seen).toEqual({
      posts: 2,
      calls: ["eth_getCode", "eth_getCode", "eth_getCode", "eth_call"],
    });
  });
});

/** An RPC that refuses every request with a 429, as the Intuition RPC does past its limit. */
function limitedEndpoint(retryAfter?: string) {
  return vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -31002, message: "Bandwidth limit exceeded" },
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json",
            ...(retryAfter ? { "retry-after": retryAfter } : {}),
          },
        },
      ),
  );
}

describe("a 429 from the RPC", () => {
  const busy = { shortMessage: "The network is busy. Please try again later." };
  const client = (fetchFn: typeof fetch) =>
    createDelegationClient(intuitionTestnet, {
      url: "http://rpc.test",
      fetchFn,
    });
  /** The rejection of `promise`, after `ms` of fake time; fails if it is still pending then. */
  async function rejectionWithin(ms: number, promise: Promise<unknown>) {
    let outcome: unknown = "still pending";
    void promise.then(
      () => (outcome = "resolved"),
      (error: unknown) => (outcome = error),
    );
    await vi.advanceTimersByTimeAsync(ms);
    return outcome;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    ["in seconds", "900"],
    ["as an HTTP date", new Date(Date.now() + 900_000).toUTCString()],
  ])(
    "fails at once, with one request, when Retry-After is long %s",
    async (_form, retryAfter) => {
      vi.useFakeTimers();
      const fetchFn = limitedEndpoint(retryAfter);
      const error = await rejectionWithin(
        1_000,
        client(fetchFn).getBlockNumber(),
      );
      expect(error).toMatchObject(busy);
      // pages show `message`, not only `shortMessage`
      expect((error as Error).message).toMatch(/^The network is busy\./);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    },
  );

  it("says the network is busy on a contract read folded into Multicall3", async () => {
    vi.useFakeTimers();
    const fetchFn = limitedEndpoint("900");
    const error = await rejectionWithin(
      1_000,
      client(fetchFn).readContract({
        address: MANAGER,
        abi: disabledAbi,
        functionName: "disabledDelegations",
        args: [`0x${"1".padStart(64, "0")}`],
      }),
    );
    expect(error).toMatchObject(busy);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("waits out a short Retry-After and retries twice", async () => {
    vi.useFakeTimers();
    const fetchFn = limitedEndpoint("2");
    const error = await rejectionWithin(
      5_000,
      client(fetchFn).getBlockNumber(),
    );
    expect(error).toMatchObject(busy);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("keeps the quick retries when there is no Retry-After", async () => {
    vi.useFakeTimers();
    const fetchFn = limitedEndpoint();
    const error = await rejectionWithin(
      1_000,
      client(fetchFn).getBlockNumber(),
    );
    expect(error).toMatchObject(busy);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("fails at once for the browser key's submitter too", async () => {
    vi.useFakeTimers();
    const fetchFn = limitedEndpoint("900");
    vi.stubGlobal("fetch", fetchFn);
    const submitter = managerKeySubmitter({
      privateKey: `0x${"1".padStart(64, "0")}`,
    });
    const error = await rejectionWithin(
      1_000,
      submitter.send({ to: MANAGER, data: "0x", value: 0n, gas: 100_000n }),
    );
    expect(error).toMatchObject(busy);
    // preparing a transaction asks several things at once: each is asked once
    const asked = fetchFn.mock.calls.map(
      ([, init]) => JSON.parse(init?.body as string).method, // the transport's JSON-RPC body
    );
    expect(new Set(asked).size).toBe(asked.length);
  });

  it.each([
    ["with a long Retry-After", "900"],
    ["with no Retry-After", undefined],
  ])(
    "names a sent transaction when the limit hits %s before its receipt",
    async (_form, retryAfter) => {
      vi.useFakeTimers();
      const hash = `0x${"ab".repeat(32)}`;
      const limited = limitedEndpoint(retryAfter);
      const block = { number: "0x10", baseFeePerGas: "0x1", transactions: [] };
      // what preparing, sending and waiting for a transaction ask
      const results: Record<string, unknown> = {
        eth_chainId: "0x350b",
        eth_getTransactionCount: "0x1",
        eth_maxPriorityFeePerGas: "0x1",
        eth_getBlockByNumber: block,
        // the key asks first what posting the data takes (ADR 0202): nothing on this chain
        eth_call: "0x",
        eth_sendRawTransaction: hash,
        eth_getTransactionReceipt: null,
        eth_blockNumber: "0x10",
      };
      let sent = false;
      let after = 0;
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        // the wait's first receipt and block number still answer, then the limit starts
        if (sent && ++after > 2) return limited(url, init);
        const { id, method } = JSON.parse(init.body as string); // the transport's JSON-RPC body
        sent ||= method === "eth_sendRawTransaction";
        return Response.json({ jsonrpc: "2.0", id, result: results[method] });
      });
      const submitter = managerKeySubmitter({
        privateKey: `0x${"1".padStart(64, "0")}`,
      });
      const error = await rejectionWithin(
        60_000,
        submitter.send({ to: MANAGER, data: "0x", value: 0n, gas: 100_000n }),
      );
      expect((error as Error).message).toContain(`Sent as ${hash}`);
      expect((error as Error).cause).toMatchObject(busy);
    },
  );
});

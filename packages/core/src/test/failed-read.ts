import {
  createPublicClient,
  decodeFunctionData,
  encodeFunctionResult,
  http,
  multicall3Abi,
  parseAbi,
  toFunctionSelector,
  type Hex,
} from "viem";

import { MULTICALL3 } from "../delegation/rpc-client";
import { intuitionTestnet } from "../intuition/network";

/**
 * What the node says of a contract read: the call reverts with this data, it
 * returns this (`0x` where the address has no code), the node answers its own
 * JSON-RPC error, or the request fails with an HTTP status.
 */
export type NodeAnswer =
  | { reverts: Hex }
  | { returns: Hex }
  | { error: { code: number; message: string } }
  | { status: number };

/**
 * How the read reaches the node: one `eth_call`, a client that folds its
 * reads into one Multicall3 call as the delegation client does
 * (`rpc-client.ts`), or viem's `multicall`. viem builds the error differently
 * for each.
 */
export type ReadThrough = "call" | "batch" | "multicall";

interface RpcCall {
  id: number;
  method: string;
  params: unknown[];
}

/** Where the node of these reads would be: no request leaves the test. */
export const NODE_URL = "https://rpc.example";

/** Any view getter: what the node answers decides the read, not the function. */
export const A_GETTER = {
  address: "0x00000000000000000000000000000000000000aa",
  abi: parseAbi(["function value() view returns (bytes32)"]),
  functionName: "value",
} as const;

const AGGREGATE3 = toFunctionSelector(
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls)",
);

/**
 * A node that gives `answer` to every contract read, as a `fetch` for viem's
 * HTTP transport. A revert is worded as both Intuition nodes word it, code 3
 * and `execution reverted` (read on 2026-12-30); inside a Multicall3 call it
 * is the failed call of `aggregate3`.
 */
export function nodeAnswering(answer: NodeAnswer): typeof fetch {
  const reply = ({ id, method, params }: RpcCall) => {
    if (method !== "eth_call")
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `no ${method}` },
      };
    if ("error" in answer) return { jsonrpc: "2.0", id, error: answer.error };
    if ("status" in answer) throw new Error("An HTTP failure has no reply");
    const { data } = params[0] as { data: Hex }; // eth_call's first parameter
    if (!data.startsWith(AGGREGATE3))
      return "reverts" in answer
        ? {
            jsonrpc: "2.0",
            id,
            error: {
              code: 3,
              message: "execution reverted",
              data: answer.reverts,
            },
          }
        : { jsonrpc: "2.0", id, result: answer.returns };
    const { args } = decodeFunctionData({ abi: multicall3Abi, data });
    const calls = args[0] as readonly unknown[]; // aggregate3's call list
    return {
      jsonrpc: "2.0",
      id,
      result: encodeFunctionResult({
        abi: multicall3Abi,
        functionName: "aggregate3",
        result: calls.map(() =>
          "reverts" in answer
            ? { success: false, returnData: answer.reverts }
            : { success: true, returnData: answer.returns },
        ),
      }),
    };
  };
  return async (_input, init) => {
    if ("status" in answer) return new Response("", { status: answer.status });
    const body: RpcCall | RpcCall[] = JSON.parse(init?.body as string); // the transport's JSON-RPC body
    return new Response(
      JSON.stringify(Array.isArray(body) ? body.map(reply) : reply(body)),
      { headers: { "content-type": "application/json" } },
    );
  };
}

/**
 * The error of a contract read that fails, made by viem itself: the read runs
 * on a real client over a node that gives `answer`. An error built by hand
 * misses what viem adds, as the revert's error it gives a node's internal
 * error (JSON-RPC -32603).
 */
export async function failedRead(
  answer: NodeAnswer,
  through: ReadThrough = "batch",
): Promise<Error> {
  const client = createPublicClient({
    chain: {
      ...intuitionTestnet,
      contracts: { multicall3: { address: MULTICALL3 } },
    },
    transport: http(NODE_URL, {
      fetchFn: nodeAnswering(answer),
      retryCount: 0,
    }),
    batch: through === "batch" ? { multicall: true } : undefined,
  });
  try {
    if (through === "multicall")
      await client.multicall({ allowFailure: false, contracts: [A_GETTER] });
    else await client.readContract(A_GETTER);
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("The read did not fail");
}

/**
 * Runs a batch of the DAO's Safe from the Safe's address on a local anvil
 * fork, before its signers sign it (ADR 0138). The scripts that prepare a
 * Safe batch call it under `--simulate`.
 */
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  http,
  type Address,
  type Chain,
  type Hex,
} from "viem";

import type { EnforcerGraphCall } from "../src/delegation/enforcer-graph";
import { multivaultV2Abi } from "../src/intuition/abi";

export interface SafeForkRun {
  /** The local anvil fork's url. */
  rpc: string;
  chain: Chain;
  multivault: Address;
  safe: Address;
  calls: readonly EnforcerGraphCall[];
  /** An amount as the messages show it. */
  trust: (wei: bigint) => string;
}

/**
 * Sends each call from the Safe's address: each must succeed, create the
 * terms it names, and cost the Safe its value and nothing more, since the
 * signer who executes the batch pays its gas. A call that sends no value, a
 * redemption, may pay the Safe back. Refuses any node but anvil, and throws
 * on the first call that fails.
 */
export async function runAsTheSafe({
  rpc,
  chain,
  multivault,
  safe,
  calls,
  trust,
}: SafeForkRun): Promise<void> {
  // A fork reads the remote chain's state on first use, which takes time.
  const transport = http(rpc, { timeout: 300_000 });
  const client = createPublicClient({ chain, transport });
  const version = await client.request({ method: "web3_clientVersion" });
  if (!version.toLowerCase().startsWith("anvil"))
    throw new Error(`--simulate runs on a local anvil fork, not on ${version}`);
  const test = createTestClient({ chain, mode: "anvil", transport });
  const wallet = createWalletClient({ chain, transport });
  const total = calls.reduce((sum, { value }) => sum + value, 0n);
  const isCreated = (id: Hex) =>
    client.readContract({
      address: multivault,
      abi: multivaultV2Abi,
      functionName: "isTermCreated",
      args: [id],
    });

  await test.impersonateAccount({ address: safe });
  try {
    // The fork only: the real Safe receives the costs before the batch runs.
    if ((await client.getBalance({ address: safe })) < total)
      await test.setBalance({ address: safe, value: total });
    for (const call of calls) {
      const before = await client.getBalance({ address: safe });
      // On the chain the signer who executes the batch pays its gas and the
      // Safe only the values: a zero gas price on the fork keeps that split.
      await test.setNextBlockBaseFeePerGas({ baseFeePerGas: 0n });
      const hash = await wallet.sendTransaction({
        account: safe,
        to: call.to,
        data: call.data,
        value: call.value,
        gasPrice: 0n,
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success")
        throw new Error(
          `as the Safe on the fork, "${call.what}" reverted: ${hash}`,
        );
      for (const id of call.creates)
        if (!(await isCreated(id)))
          throw new Error(
            `as the Safe on the fork, "${call.what}" did not create ${id}`,
          );
      const change = (await client.getBalance({ address: safe })) - before;
      if (call.value > 0n ? change !== -call.value : change < 0n)
        throw new Error(
          `as the Safe on the fork, "${call.what}" cost ${trust(-change)}, not ${trust(call.value)}`,
        );
      console.log(
        `  ran as the Safe on the fork: ${call.what}${change > 0n ? `, which paid it back ${trust(change)}` : ""}`,
      );
    }
  } finally {
    await test.stopImpersonatingAccount({ address: safe });
  }
}

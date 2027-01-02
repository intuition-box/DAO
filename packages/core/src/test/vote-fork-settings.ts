export interface VoteForkSettings {
  chainId: number;
  block: number;
}

/** Shared by the Node runner and the four Vitest suites that cast votes. An empty variable counts as unset. */
export function voteForkSettings(env: NodeJS.ProcessEnv): VoteForkSettings {
  const chain = env.FORK_CHAIN_ID || "13579";
  if (chain !== "13579" && chain !== "1155")
    throw new Error("FORK_CHAIN_ID must be 13579 or 1155");
  if (env.FORK_V3_PROXY && chain !== "1155")
    throw new Error("FORK_V3_PROXY needs FORK_CHAIN_ID=1155");
  if (env.FORK_V3_PROXY && !env.FORK_VOTE_BLOCK)
    throw new Error(
      "FORK_V3_PROXY needs FORK_VOTE_BLOCK, a block after its deployment",
    );

  // After v3 on 13579, or the 1155 fork used for the votes of ADR 0190.
  const block = Number(
    env.FORK_VOTE_BLOCK || (chain === "1155" ? 13_158_143 : 10_630_000),
  );
  if (!Number.isSafeInteger(block) || block <= 0)
    throw new Error("FORK_VOTE_BLOCK must be a positive block number");
  return { chainId: Number(chain), block };
}

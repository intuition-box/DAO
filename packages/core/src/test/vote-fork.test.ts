import { createPublicClient, http } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { voteForkSettings } from "./vote-fork-settings";

describe("the voting suites' fork", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("keeps the 13579 deployment and its schedule admin by default", async () => {
    vi.stubEnv("FORK_CHAIN_ID", undefined);
    vi.stubEnv("FORK_VOTE_BLOCK", undefined);
    vi.stubEnv("FORK_V3_PROXY", undefined);
    expect(voteForkSettings({})).toEqual({ chainId: 13579, block: 10_630_000 });
    const { prepareVoteFork, voteChain } = await import("./vote-fork");
    expect(voteChain.id).toBe(13579);
    const transport = http("http://127.0.0.1:8545");
    const { config, admins } = await prepareVoteFork(
      createPublicClient({ transport }),
      transport,
    );
    expect(config.enforcer).toBe("0x20810F394228c5108d258B340914Dd6BebD2e0d1");
    expect(admins[0]).toBe("0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74");
  });

  it("selects the 1155 block and checks the fork before changing its clock", async () => {
    vi.stubEnv("FORK_CHAIN_ID", "1155");
    vi.stubEnv("FORK_VOTE_BLOCK", undefined);
    expect(voteForkSettings({ FORK_CHAIN_ID: "1155" })).toEqual({
      chainId: 1155,
      block: 13_158_143,
    });
    const { checkVoteFork, voteChain } = await import("./vote-fork");
    expect(voteChain.id).toBe(1155);
    const local = "http://127.0.0.1:8545";
    const client = {
      getChainId: vi.fn<() => Promise<number>>().mockResolvedValue(1155),
    };
    const anvil = {
      getAutomine: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    };
    await expect(
      checkVoteFork("https://rpc.intuition.systems/http", client, anvil),
    ).rejects.toThrow("local Anvil");
    expect(client.getChainId).not.toHaveBeenCalled();
    client.getChainId.mockResolvedValueOnce(13579);
    await expect(checkVoteFork(local, client, anvil)).rejects.toThrow("1155");
    expect(anvil.getAutomine).not.toHaveBeenCalled();
    await checkVoteFork(local, client, anvil);
    expect(anvil.getAutomine).toHaveBeenCalledOnce();
  });

  it("accepts a pinned block and rejects a mistyped chain or height", () => {
    expect(
      voteForkSettings({ FORK_CHAIN_ID: "1155", FORK_VOTE_BLOCK: "14000000" })
        .block,
    ).toBe(14_000_000);
    expect(() => voteForkSettings({ FORK_CHAIN_ID: "115" })).toThrow(
      "FORK_CHAIN_ID",
    );
    expect(() => voteForkSettings({ FORK_VOTE_BLOCK: "0" })).toThrow(
      "FORK_VOTE_BLOCK",
    );
    expect(
      voteForkSettings({ FORK_CHAIN_ID: "", FORK_VOTE_BLOCK: "" }),
    ).toEqual(voteForkSettings({}));
    // a proxy of 1155 would be ignored on 13579, and the run would pass without it
    expect(() => voteForkSettings({ FORK_V3_PROXY: "0x01" })).toThrow(
      "FORK_CHAIN_ID=1155",
    );
    // the default block may be older than the proxy
    expect(() =>
      voteForkSettings({ FORK_CHAIN_ID: "1155", FORK_V3_PROXY: "0x01" }),
    ).toThrow("FORK_VOTE_BLOCK");
  });
});

// @vitest-environment node
import { ExecutionMode } from "@metamask/smart-accounts-kit";
import {
  decodeFunctionData,
  encodeAbiParameters,
  hexToBigInt,
  parseEther,
  sliceHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it, vi } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import { accountAbi } from "./account-operation";
import { FRAMEWORK } from "./framework";
import {
  APPROVAL_DEPOSIT,
  approvalLabel,
  buildApproveCall,
  buildDeployCall,
  buildFundCall,
  buildWithdrawBudgetUserOp,
  deriveVotingAccount,
  readApprovals,
  readVotingAccountState,
  setupStep,
  type VotingAccountState,
} from "./voting-account";

const WALLET: Address = "0x1111111111111111111111111111111111111111";
const OTHER: Address = "0x2222222222222222222222222222222222222222";
const MULTIVAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";
const CHAIN = 13579;
const VA: Address = "0x3333333333333333333333333333333333333333";
/** `deployments/13579.json`'s `deployBlock`: v3's deployment. */
const ENFORCER_DEPLOYED = 10_620_761n;
/** The latest block of the mocked chain, where a scan that names no first block starts. */
const LATEST = 10_638_018n;

describe("deriveVotingAccount", () => {
  it("gives each wallet one deterministic address", async () => {
    const a = await deriveVotingAccount(CHAIN, WALLET);
    const b = await deriveVotingAccount(CHAIN, WALLET);
    const c = await deriveVotingAccount(CHAIN, OTHER);
    expect(a.address).toBe(b.address);
    expect(a.address).not.toBe(c.address);
    expect(a.address).not.toBe(WALLET);
  });

  // The addresses QuestVoteEnforcer.votingAccountOf derives on chain
  // (contracts/test/QuestVoteEnforcer.t.sol, test_VotingAccountOf_MatchesTheSmartAccountsKit):
  // an SDK bump that moves the derivation fails here before it strands a budget.
  it.each([
    [
      "0x1111111111111111111111111111111111111111",
      "0x13eFc9C5c3B853C894802Cf71B658ec586D2d909",
    ],
    [
      "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74",
      "0xb6387Fa120e00122ae0A861D85bdfcE8FF933f96",
    ],
  ] as const)(
    "derives the address the enforcer derives for %s, on 13579 and 1155",
    async (owner, expected) => {
      for (const chainId of [13579, 1155]) {
        expect((await deriveVotingAccount(chainId, owner)).address).toBe(
          expected,
        );
      }
    },
  );
});

describe("buildDeployCall", () => {
  it("deploys through the canonical SimpleFactory, sent by the wallet", async () => {
    const account = await deriveVotingAccount(CHAIN, WALLET);
    const call = buildDeployCall(account);
    expect(call.to).toBe(FRAMEWORK.simpleFactory);
    expect(call.data).toBe(account.factoryData);
    expect(call.value).toBe(0n);
  });
});

describe("buildFundCall", () => {
  it("funds or tops up the delegation budget: TRUST from the wallet to the voting account", () => {
    const va = "0x3333333333333333333333333333333333333333";
    expect(buildFundCall(va, parseEther("1"))).toEqual({
      to: va,
      value: parseEther("1"),
    });
  });

  it("refuses a zero amount", () => {
    expect(() => buildFundCall(WALLET, 0n)).toThrow(/positive/);
  });
});

describe("buildApproveCall", () => {
  it("approves the voting account for deposits only: it never redeems for the wallet (ADR 0012)", () => {
    const call = buildApproveCall(MULTIVAULT, VA);
    expect(call.to).toBe(MULTIVAULT);
    expect(call.value).toBe(0n);
    const decoded = decodeFunctionData({
      abi: multivaultV2Abi,
      data: call.data,
    });
    expect(decoded.functionName).toBe("approve");
    expect(decoded.args).toEqual([VA, APPROVAL_DEPOSIT]);
    // MultiVault v1.1.0 ApprovalTypes: NONE 0, DEPOSIT 1, REDEMPTION 2, BOTH 3
    expect(APPROVAL_DEPOSIT).toBe(1);
  });
});

describe("buildWithdrawBudgetUserOp", () => {
  const reads = (nonce: bigint) =>
    ({
      readContract: vi.fn<
        (call: {
          address: Address;
          functionName: string;
          args: readonly unknown[];
        }) => Promise<unknown>
      >(async ({ address, functionName, args }) => {
        expect([address, functionName, args]).toEqual([
          FRAMEWORK.entryPoint,
          "getNonce",
          [VA, 0n],
        ]);
        return nonce;
      }),
    }) as unknown as PublicClient; // only `readContract` is reached

  it("is the voting account’s single execution sending the amount to the wallet, at its nonce, with no fee", async () => {
    const op = await buildWithdrawBudgetUserOp(reads(4n), {
      chainId: CHAIN,
      votingAccount: VA,
      wallet: WALLET,
      amount: parseEther("0.5"),
    });
    expect([
      op.sender,
      op.nonce,
      op.maxFeePerGas,
      op.maxPriorityFeePerGas,
    ]).toEqual([VA, 4n, 0n, 0n]);
    const { functionName, args } = decodeFunctionData({
      abi: accountAbi,
      data: op.callData,
    });
    expect(functionName).toBe("execute");
    expect(args[0]).toBe(ExecutionMode.SingleDefault);
    // ERC-7579 single execution: target (20) | value (32) | calldata
    expect(sliceHex(args[1], 0, 20)).toBe(WALLET.toLowerCase());
    expect(hexToBigInt(sliceHex(args[1], 20, 52))).toBe(parseEther("0.5"));
    expect(args[1].length).toBe(2 + 52 * 2);
  });

  it("refuses a zero amount before any read", async () => {
    const client = reads(0n);
    await expect(
      buildWithdrawBudgetUserOp(client, {
        chainId: CHAIN,
        votingAccount: VA,
        wallet: WALLET,
        amount: 0n,
      }),
    ).rejects.toThrow(/positive/);
    expect(client.readContract).not.toHaveBeenCalled();
  });
});

/**
 * A public client mocked at the network boundary: code, balance, logs. The
 * approvals sit at `firstBlock` and the blocks after it, and a scan returns
 * those in its range, from the latest block when it names no first block, as
 * a node does.
 */
function mockClient({
  code,
  balance,
  approvals,
  firstBlock = 1n,
}: {
  code: `0x${string}` | undefined;
  balance: bigint;
  approvals: number[];
  firstBlock?: bigint;
}) {
  const getLogs = vi.fn<(scan: { fromBlock?: bigint }) => Promise<unknown[]>>(
    async ({ fromBlock = LATEST }) =>
      approvals
        .map((approvalType, i) => ({
          blockNumber: firstBlock + BigInt(i),
          logIndex: 0,
          data: encodeAbiParameters([{ type: "uint8" }], [approvalType]),
          topics: [],
          args: { approvalType },
        }))
        .filter(({ blockNumber }) => blockNumber >= fromBlock),
  );
  return {
    client: {
      getCode: vi.fn<() => Promise<Hex | undefined>>(async () => code),
      getBalance: vi.fn<() => Promise<bigint>>(async () => balance),
      getLogs,
    } as unknown as PublicClient, // the three methods the service calls
    getLogs,
  };
}

describe("setupStep", () => {
  const ready: VotingAccountState = {
    deployed: true,
    balance: parseEther("1"),
    approval: "deposit",
  };

  it("deploys, approves for deposits, then funds the delegation budget", () => {
    expect(setupStep({ deployed: false, balance: 0n, approval: "none" })).toBe(
      "deploy",
    );
    expect(setupStep({ ...ready, approval: "none", balance: 0n })).toBe(
      "approve",
    );
    expect(setupStep({ ...ready, balance: 0n })).toBe("fund");
    expect(setupStep(ready)).toBe("ready");
  });

  it("asks a step 1 account approved for BOTH to approve again, for deposits only", () => {
    expect(setupStep({ ...ready, approval: "both" })).toBe("approve");
    expect(setupStep({ ...ready, approval: "redemption" })).toBe("approve");
  });
});

describe("readVotingAccountState", () => {
  it("reports a fresh wallet: nothing deployed, funded or approved", async () => {
    const { client } = mockClient({
      code: undefined,
      balance: 0n,
      approvals: [],
    });
    const state = await readVotingAccountState(client, {
      wallet: WALLET,
      votingAccount: VA,
      multivault: MULTIVAULT,
    });
    expect(state).toEqual({ deployed: false, balance: 0n, approval: "none" });
  });

  it("reads the approval of this (sender = voting account, receiver = wallet) pair", async () => {
    const { client, getLogs } = mockClient({
      code: "0x60806040",
      balance: parseEther("1"),
      approvals: [1],
    });
    const state = await readVotingAccountState(client, {
      wallet: WALLET,
      votingAccount: VA,
      multivault: MULTIVAULT,
    });
    expect(state).toEqual({
      deployed: true,
      balance: parseEther("1"),
      approval: "deposit",
    });
    expect(getLogs).toHaveBeenCalledWith(
      expect.objectContaining({
        address: MULTIVAULT,
        args: { sender: VA, receiver: WALLET },
        fromBlock: 0n,
        toBlock: "latest",
      }),
    );
  });

  it("counts an approval older than the enforcer's deployment", async () => {
    const { client } = mockClient({
      code: "0x60",
      balance: parseEther("1"),
      approvals: [1],
      firstBlock: ENFORCER_DEPLOYED - 1n,
    });
    const state = await readVotingAccountState(client, {
      wallet: WALLET,
      votingAccount: VA,
      multivault: MULTIVAULT,
    });
    expect(state.approval).toBe("deposit");
    expect(setupStep(state)).toBe("ready");
  });

  it("treats the latest approval as the one in force, and names each type", async () => {
    for (const [approvals, approval] of [
      [[1, 0], "none"],
      [[3, 1], "deposit"],
      [[1, 2], "redemption"],
      [[1, 3], "both"],
    ] as const) {
      const { client } = mockClient({
        code: "0x60",
        balance: 0n,
        approvals: [...approvals],
      });
      const state = await readVotingAccountState(client, {
        wallet: WALLET,
        votingAccount: VA,
        multivault: MULTIVAULT,
      });
      expect(state.approval).toBe(approval);
    }
  });
});

describe("readApprovals", () => {
  const A: Address = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";
  const B: Address = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";
  const C: Address = "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC";
  type ApprovalLog = [
    sender: Address | undefined,
    approvalType: number | undefined,
    block: bigint,
    index: number,
  ];
  /** The vault's approval logs for one receiver, as a node returns them. */
  const approvalLogs = (logs: ApprovalLog[]) => {
    const getLogs = vi.fn<() => Promise<unknown[]>>(async () =>
      logs.map(([sender, approvalType, blockNumber, logIndex]) => ({
        blockNumber,
        logIndex,
        args: { sender, receiver: WALLET, approvalType },
      })),
    );
    return {
      client: { getLogs } as unknown as PublicClient, // the one method the read calls
      getLogs,
    };
  };
  const read = (logs: ApprovalLog[]) =>
    readApprovals(approvalLogs(logs).client, {
      receiver: WALLET,
      multivault: MULTIVAULT,
    });

  it("lists every account the receiver named, each with the type in force", async () => {
    expect(
      await read([
        [A, 1, 10n, 0],
        [B, 3, 11n, 0],
        [A, 0, 12n, 0],
        [C, 2, 12n, 1],
      ]),
    ).toEqual([
      { sender: A, approvalType: 0 },
      { sender: B, approvalType: 3 },
      { sender: C, approvalType: 2 },
    ]);
  });

  // The vault takes every type from 0 to 7 and the event carries it as given:
  // a type the app never asks for is still an approval in force.
  it.each([0, 1, 2, 3, 4, 5, 6, 7])(
    "keeps type %i as the vault recorded it",
    async (approvalType) => {
      expect(await read([[A, approvalType, 10n, 0]])).toEqual([
        { sender: A, approvalType },
      ]);
    },
  );

  it("reads the vault from its first block, for this receiver and any sender", async () => {
    const { client, getLogs } = approvalLogs([]);
    expect(
      await readApprovals(client, { receiver: WALLET, multivault: MULTIVAULT }),
    ).toEqual([]);
    expect(getLogs).toHaveBeenCalledWith(
      expect.objectContaining({
        address: MULTIVAULT,
        args: { receiver: WALLET },
        fromBlock: 0n,
        toBlock: "latest",
      }),
    );
  });

  it("takes the later block over the higher log index, whatever order the node answers in", async () => {
    expect(
      await read([
        [A, 5, 12n, 0],
        [A, 0, 9n, 8],
      ]),
    ).toEqual([{ sender: A, approvalType: 5 }]);
  });

  it("takes the higher log index within one block, whatever order the node answers in", async () => {
    expect(
      await read([
        [A, 1, 12n, 7],
        [A, 0, 12n, 3],
      ]),
    ).toEqual([{ sender: A, approvalType: 1 }]);
  });

  it("refuses a log it cannot read, which could hide an approval", async () => {
    await expect(read([[undefined, 1, 10n, 0]])).rejects.toThrow(
      /approval log .* could not be read/,
    );
    await expect(read([[A, undefined, 10n, 0]])).rejects.toThrow(
      /approval log .* could not be read/,
    );
  });
});

describe("approvalLabel", () => {
  it("names the types the app knows and gives the number of the others", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(approvalLabel)).toEqual([
      "none",
      "deposit",
      "redemption",
      "both",
      "type 4",
      "type 5",
      "type 6",
      "type 7",
    ]);
  });
});

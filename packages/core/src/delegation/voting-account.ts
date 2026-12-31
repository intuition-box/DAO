import { ExecutionMode, Implementation } from "@metamask/smart-accounts-kit";
import {
  encodeSingleExecution,
  getCounterfactualAccountData,
} from "@metamask/smart-accounts-kit/utils";
import {
  encodeFunctionData,
  parseAbiItem,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import type { UserOperation } from "viem/account-abstraction";

import { multivaultV2Abi } from "../intuition/abi";
import { accountAbi, buildAccountUserOp } from "./account-operation";
import { FRAMEWORK, votingEnvironment } from "./framework";

/**
 * The voting account: a HybridDeleGator owned by the wallet, for delegations
 * only (spec/plan/quest-delegation.md, ADR 0012). It holds the TRUST the
 * wallet budgets for its delegates and deposits it in the wallet's name when a
 * delegate votes. The wallet votes its own voice directly, as before.
 *
 * Setup, top-up and approval are plain calls the wallet sends; sending the
 * budget back is the account's own user operation, signed and sent by the
 * wallet (`account-operation.ts`).
 */

/** A call the connected wallet sends as an ordinary transaction. */
export type WalletCall = { to: Address; data?: Hex; value: bigint };

/**
 * MultiVault v1.1.0 approval type DEPOSIT (NONE 0, DEPOSIT 1, REDEMPTION 2,
 * BOTH 3): the account deposits for the wallet and cannot redeem its shares
 * (`MultiVault_RedeemerNotApproved`), ADR 0012. The vault takes every type
 * from 0 to 7; the app asks for 0 and 1 only.
 */
export const APPROVAL_DEPOSIT = 1;
/** No approval: the MultiVault refuses the account as sender (`MultiVault_SenderNotApproved`). */
export const APPROVAL_NONE = 0;

const APPROVAL_NAMES = ["none", "deposit", "redemption", "both"] as const;
export type Approval = (typeof APPROVAL_NAMES)[number];

/**
 * One voting account per wallet: the deploy salt is fixed, so the address
 * follows from the owner alone and can be recomputed anywhere (ADR 0012).
 */
const DEPLOY_SALT: Hex = "0x";

export type VotingAccount = {
  owner: Address;
  address: Address;
  /** SimpleFactory calldata that deploys this account at `address`. */
  factoryData: Hex;
};

/** Counterfactual HybridDeleGator of `owner`: its address before any code exists. */
export async function deriveVotingAccount(
  chainId: number,
  owner: Address,
): Promise<VotingAccount> {
  const env = votingEnvironment(chainId);
  const { address, factoryData } = await getCounterfactualAccountData({
    factory: env.SimpleFactory,
    implementations: env.implementations,
    implementation: Implementation.Hybrid,
    // owner EOA, no passkeys
    deployParams: [owner, [], [], []],
    deploySalt: DEPLOY_SALT,
  });
  return { owner, address, factoryData };
}

/** Deploys the voting account through the framework's SimpleFactory. */
export function buildDeployCall(
  account: VotingAccount,
): WalletCall & { data: Hex } {
  return { to: FRAMEWORK.simpleFactory, data: account.factoryData, value: 0n };
}

/** Funds or tops up the delegation budget: TRUST from the wallet to its voting account. */
export function buildFundCall(
  votingAccount: Address,
  amount: bigint,
): WalletCall {
  if (amount <= 0n) throw new Error("The funding amount must be positive");
  return { to: votingAccount, value: amount };
}

/**
 * `approve(votingAccount, DEPOSIT)`, sent by the wallet: the receiver approves
 * its sender. With `APPROVAL_NONE` the wallet takes the approval back.
 */
export function buildApproveCall(
  multivault: Address,
  votingAccount: Address,
  approval: typeof APPROVAL_DEPOSIT | typeof APPROVAL_NONE = APPROVAL_DEPOSIT,
): WalletCall & { data: Hex } {
  return {
    to: multivault,
    data: encodeFunctionData({
      abi: multivaultV2Abi,
      functionName: "approve",
      args: [votingAccount, approval],
    }),
    value: 0n,
  };
}

/** Call gas for one native transfer from the account to its owner's wallet. */
const WITHDRAW_CALL_GAS = 100_000n;

/**
 * The unsigned user operation by which the voting account sends `amount` of
 * its budget back to the wallet: one `execute` of a plain value transfer. The
 * wallet signs it (`signAccountUserOp`) and sends it (`buildHandleOpsCall`).
 */
export async function buildWithdrawBudgetUserOp(
  client: Pick<PublicClient, "readContract">,
  {
    chainId,
    votingAccount,
    wallet,
    amount,
  }: {
    chainId: number;
    votingAccount: Address;
    wallet: Address;
    amount: bigint;
  },
): Promise<UserOperation<"0.7">> {
  if (amount <= 0n) throw new Error("The amount to withdraw must be positive");
  const callData = encodeFunctionData({
    abi: accountAbi,
    functionName: "execute",
    args: [
      ExecutionMode.SingleDefault,
      encodeSingleExecution({ target: wallet, value: amount, callData: "0x" }),
    ],
  });
  return buildAccountUserOp(client, {
    chainId,
    votingAccount,
    callData,
    callGasLimit: WITHDRAW_CALL_GAS,
  });
}

const APPROVAL_EVENT = parseAbiItem(
  "event ApprovalTypeUpdated(address indexed sender, address indexed receiver, uint8 approvalType)",
);

export type VotingAccountState = {
  deployed: boolean;
  /** The delegation budget. */
  balance: bigint;
  /** The wallet's latest approval of the voting account. */
  approval: Approval;
};

export type SetupStep = "deploy" | "approve" | "fund" | "ready";

/**
 * The next step before the wallet can delegate (ADR 0012): deploy, approve
 * for deposits only (an account approved for BOTH by step 1 approves again),
 * fund the budget.
 */
export function setupStep(state: VotingAccountState): SetupStep {
  if (!state.deployed) return "deploy";
  if (state.approval !== "deposit") return "approve";
  if (state.balance === 0n) return "fund";
  return "ready";
}

/**
 * Reads where a voting account stands, from chain state only.
 *
 * The MultiVault keeps approvals in an internal mapping with no getter, so the
 * approval in force is the last `ApprovalTypeUpdated` for this pair, scanned
 * from `fromBlock`: the enforcer's deployment block, since a voting account is
 * approved only in the delegation flow, which needs the enforcer.
 */
export async function readVotingAccountState(
  client: PublicClient,
  {
    wallet,
    votingAccount,
    multivault,
    fromBlock,
  }: {
    wallet: Address;
    votingAccount: Address;
    multivault: Address;
    fromBlock: bigint;
  },
): Promise<VotingAccountState> {
  const [code, balance, logs] = await Promise.all([
    client.getCode({ address: votingAccount }),
    client.getBalance({ address: votingAccount }),
    client.getLogs({
      address: multivault,
      event: APPROVAL_EVENT,
      args: { sender: votingAccount, receiver: wallet },
      fromBlock,
      toBlock: "latest",
    }),
  ]);
  const latest = inChainOrder(logs).at(-1);
  return {
    deployed: !!code && code !== "0x",
    balance,
    approval: approvalNamed(latest?.args.approvalType),
  };
}

/** Logs by their place in the chain, the earliest first. */
const inChainOrder = <
  T extends { blockNumber: bigint | null; logIndex: number | null },
>(
  logs: readonly T[],
): T[] =>
  [...logs].sort((a, b) =>
    a.blockNumber === b.blockNumber
      ? (a.logIndex ?? 0) - (b.logIndex ?? 0)
      : Number((a.blockNumber ?? 0n) - (b.blockNumber ?? 0n)),
  );

const approvalNamed = (approvalType: number | undefined): Approval =>
  APPROVAL_NAMES[approvalType ?? 0] ?? "none";

/**
 * A type as the script names it to a person: the app's word for the four it
 * knows, the number for the others the vault takes.
 */
export const approvalLabel = (approvalType: number): string =>
  APPROVAL_NAMES[approvalType] ?? `type ${approvalType}`;

/**
 * An account a receiver named in an approval on the MultiVault, with the type
 * in force as the vault recorded it: 0 once taken back, and any other value an
 * approval, whether or not the app has a word for it.
 */
export interface VaultApproval {
  sender: Address;
  approvalType: number;
}

/**
 * Every account `receiver` ever named in an approval on the MultiVault, in the
 * order it first named them, each with the type in force: the pair's last
 * `ApprovalTypeUpdated`, since the vault has no getter.
 *
 * Scanned from the chain's first block: unlike a voting account's, such an
 * approval may be older than the enforcer, and counts whatever its age
 * (ADR 0198). The type is kept as a number and never read through the app's
 * four names, which would read types 4 to 7 as no approval (ADR 0201). A log
 * that does not decode is refused, since it could be the approval looked for.
 */
export async function readApprovals(
  client: PublicClient,
  { receiver, multivault }: { receiver: Address; multivault: Address },
): Promise<VaultApproval[]> {
  const logs = await client.getLogs({
    address: multivault,
    event: APPROVAL_EVENT,
    args: { receiver },
    fromBlock: 0n,
    toBlock: "latest",
  });
  const inForce = new Map<string, VaultApproval>();
  for (const { args, blockNumber, logIndex } of inChainOrder(logs)) {
    const { sender, approvalType } = args;
    if (sender === undefined || approvalType === undefined)
      throw new Error(
        `The approval log ${logIndex} of block ${blockNumber} could not be read`,
      );
    inForce.set(sender.toLowerCase(), { sender, approvalType });
  }
  return [...inForce.values()];
}

import { ExecutionMode } from "@metamask/smart-accounts-kit";
import { decodePermissionContexts } from "@metamask/smart-accounts-kit/utils";
import {
  decodeFunctionData,
  getAddress,
  hexToBigInt,
  parseAbi,
  sliceHex,
  type Address,
  type LocalAccount,
  type PublicClient,
} from "viem";

import { FRAMEWORK } from "./framework";
import {
  BUDGET_SHORT_MESSAGE,
  CALL_GAS_SHORT_MESSAGE,
} from "./revert-messages";
import {
  buildUserOp,
  intrinsicGas,
  runUserOp,
  signUserOpWithKey,
  type Submitter,
  type UserOpResult,
} from "./user-operation";
import {
  failedCall,
  isEmptyRevert,
  revertData,
  type Preflight,
  type RedeemCall,
} from "./vote";

/**
 * A DA's redemption, from simulation to receipt (spec/plan/delegation-account.md,
 * "Chains": the leaf DA calls `redeemDelegations` through a user operation its
 * browser key signs and submits).
 *
 * The simulation is an `eth_call` of `DelegationManager.redeemDelegations`
 * with the DA as caller, as the step 4 stress test on 13579 ran it
 * (`simulateRedeem`, 2026-12-08): every signature and enforcer runs and a
 * revert comes back with its own reason (`DelegateLinkDisabled`,
 * `CannotUseADisabledDelegation`, …). A dry run of `handleOps` would not
 * surface it: the EntryPoint catches the account's revert and only logs it.
 *
 * That call runs with no gas limit, and the operation's call has one
 * (`RedeemCall.callGasLimit`). A vote that needs more lands, is paid for and
 * casts nothing, so a call that passes is run again as the EntryPoint runs
 * the operation's: from the EntryPoint, on the DA, under that limit
 * (ADR 0190).
 */

/**
 * A root voting account holds less than its executions in the call send
 * (finding C7): its value transfer reverts with no data, so the simulation
 * names the budget instead.
 */
export type BudgetShort = {
  ok: false;
  reason: "budget-low";
  message: string;
  votingAccount: Address;
  /** What the call's executions on that account send, in wei. */
  need: bigint;
  have: bigint;
};

/**
 * Simulates the redemption as the DA makes it: nothing is spent, a revert
 * names its cause. A revert with no data is checked against the root voting
 * accounts' balances, the one cause the chain does not name. A call that
 * passes is then run under its operation's call gas.
 */
export async function simulateRedemption(
  client: Pick<PublicClient, "call" | "getBalance">,
  call: RedeemCall,
): Promise<Preflight | BudgetShort> {
  try {
    await client.call({
      account: call.redeemer,
      to: call.to,
      data: call.data,
      value: call.value,
    });
  } catch (error) {
    if (isEmptyRevert(error)) {
      const short = await budgetShort(client, call);
      if (short) return short;
    }
    return failedCall(error);
  }
  return underCallGas(client, call);
}

/**
 * Whether a failed call ran out of gas at its first frame: the node says so
 * in words, with no revert data.
 */
function isOutOfGas(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause)
    if (/out ?of ?gas/i.test(e.message)) return true;
  return false;
}

/**
 * The call the chain accepts with no gas limit, run as the EntryPoint runs
 * the operation's: `DeleGatorCore.redeemDelegations` on the DA, which takes
 * the same data and forwards it, with the call's gas limit left once the
 * data's intrinsic gas is paid. The first call passed, so a revert here is
 * the limit's, whatever it says: a nested call that runs out of gas comes
 * back as its caller's own error.
 *
 * This run needs a little more than the operation, never less, so a vote
 * that passes it is cast. It reads the DA's code and implementation slot
 * cold, which the operation's validation has already read: 4,000 to 5,000
 * gas on the launch's fork suite. On 1155 the node also takes the gas of
 * posting the data out of what the call is given: 8,000 to 37,000 for one
 * voice on 2026-12-29 (ADR 0190).
 */
async function underCallGas(
  client: Pick<PublicClient, "call">,
  call: RedeemCall,
): Promise<Preflight> {
  try {
    await client.call({
      account: FRAMEWORK.entryPoint,
      to: call.redeemer,
      data: call.data,
      gas: intrinsicGas(call.data) + call.callGasLimit,
    });
    return { ok: true };
  } catch (error) {
    if (revertData(error) !== null || isEmptyRevert(error) || isOutOfGas(error))
      return {
        ok: false,
        reason: "call-gas-short",
        message: CALL_GAS_SHORT_MESSAGE,
      };
    return failedCall(error);
  }
}

const redeemAbi = parseAbi([
  "function redeemDelegations(bytes[] permissionContexts, bytes32[] modes, bytes[] executionCallDatas)",
]);

/**
 * The first root voting account whose balance is below what the call's
 * executions on it send, summed; null when every one covers its own, or the
 * call is not a redemption of single executions.
 */
async function budgetShort(
  client: Pick<PublicClient, "getBalance">,
  call: RedeemCall,
): Promise<BudgetShort | null> {
  const decoded = decodeFunctionData({ abi: redeemAbi, data: call.data });
  const [contexts, modes, executions] = decoded.args;
  if (
    modes.some(
      (mode) =>
        mode.toLowerCase() !== ExecutionMode.SingleDefault.toLowerCase(),
    )
  )
    return null;
  const chains = decodePermissionContexts([...contexts]);
  const sent = new Map<Address, bigint>();
  chains.forEach((chain, i) => {
    // leaf to root: the last link's delegator runs the execution; a single execution packs target (20 bytes), value (32), calldata
    const root = getAddress(chain[chain.length - 1].delegator);
    sent.set(
      root,
      (sent.get(root) ?? 0n) + hexToBigInt(sliceHex(executions[i], 20, 52)),
    );
  });
  for (const [votingAccount, need] of sent) {
    const have = await client.getBalance({ address: votingAccount });
    if (have < need)
      return {
        ok: false,
        reason: "budget-low",
        message: BUDGET_SHORT_MESSAGE,
        votingAccount,
        need,
        have,
      };
  }
  return null;
}

/** A refusal before anything was sent: no transaction hash. */
export type RedemptionResult =
  | UserOpResult
  | (((Preflight & { ok: false }) | BudgetShort) & { hash: null });

/**
 * Simulates the redemption, then has the DA run it: a user operation at the
 * DA's nonce, its callData the redemption itself (`RedeemCall`), signed by
 * `key` and sent by `submitter`. A failed simulation returns its reason and
 * sends nothing.
 */
export async function redeemThroughManager(
  client: Pick<PublicClient, "call" | "readContract" | "getBalance">,
  {
    chainId,
    call,
    key,
    submitter,
  }: {
    chainId: number;
    call: RedeemCall;
    key: LocalAccount;
    submitter: Submitter;
  },
): Promise<RedemptionResult> {
  const simulated = await simulateRedemption(client, call);
  if (!simulated.ok) return { ...simulated, hash: null };
  const op = await buildUserOp(client, {
    chainId,
    sender: call.redeemer,
    callData: call.data,
    callGasLimit: call.callGasLimit,
  });
  return runUserOp({
    chainId,
    op,
    sign: (unsigned) => signUserOpWithKey(client, key, unsigned),
    submitter,
  });
}

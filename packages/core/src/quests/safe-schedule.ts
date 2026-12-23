import { encodeFunctionData, stringToHex, type Address, type Hex } from "viem";

import type { EnforcerGraphCall } from "../delegation/enforcer-graph";
import { multivaultV2Abi } from "../intuition/abi";
import type { DateSchedulePlan } from "./schedule";

/** What the Safe's schedule batch is built from: a plan of `planDateSchedule` and the vault's reads. */
export interface SafeScheduleInput {
  multivault: Address;
  safe: Address;
  questId: Hex;
  /** the `starts_on` predicate, which tells the plan's two triples apart */
  startsOnId: Hex;
  plan: DateSchedulePlan;
  /** the id of each timestamp the plan names, from the vault's `calculateAtomId` */
  atomIds: Readonly<Record<string, Hex>>;
  /** the vault's default curve, the only one the enforcer reads a schedule on (ADR 0121) */
  curveId: bigint;
  atomCost: bigint;
  tripleCost: bigint;
  /** the Safe's shares on each earlier schedule triple the plan redeems */
  redeemShares: ReadonlyArray<{ termId: Hex; shares: bigint }>;
  /** the quest's `(quest, is subdomain of, Intuition.box Quest)` claim, the hop from the quest up to the quests (ADRs 0134, 0154) */
  claim: {
    id: Hex;
    subdomainOfId: Hex;
    collectionId: Hex;
    /** `missing` before anyone creates it; `created` while the Safe holds no shares on it on the default curve; `held` once it does, as the enforcer on the domain tree requires of every link (`LinkNotHeld`) */
    status: "missing" | "created" | "held";
  };
}

const sameId = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

/**
 * The calls the DAO's Safe batches to schedule a quest, the enforcer's only
 * admin (ADRs 0002, 0011, 0134, 0139): the timestamp atoms and schedule
 * triples the plan finds missing, with the quest's claim when it is missing
 * too, then the vault's minimum FOR deposit on each schedule triple the Safe
 * does not hold and on the claim when the Safe holds none of it (ADR 0154),
 * then the redemption of its earlier schedule of the quest, so one stays. The
 * deposits and the redemption take no slippage bound: each moves the vault's
 * minimum deposit, or what it bought.
 */
export function safeScheduleCalls(
  input: SafeScheduleInput,
): EnforcerGraphCall[] {
  const { multivault: to, safe, questId, plan, atomIds, curveId } = input;
  const calls: EnforcerGraphCall[] = [];
  const atomIdOf = (text: string): Hex =>
    atomIds[text] ??
    (() => {
      throw new Error(`No atom id for the timestamp "${text}"`);
    })();
  const textOf = (atomId: Hex): string => {
    const found = Object.entries(atomIds).find(([, id]) => sameId(id, atomId));
    if (!found) throw new Error(`No timestamp for the atom ${atomId}`);
    return found[0];
  };

  if (plan.atoms.length)
    calls.push({
      what: `create the timestamp atoms ${plan.atoms.map((t) => `"${t}"`).join(", ")}`,
      to,
      value: input.atomCost * BigInt(plan.atoms.length),
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "createAtoms",
        args: [
          plan.atoms.map((t) => stringToHex(t)),
          plan.atoms.map(() => input.atomCost),
        ],
      }),
      creates: plan.atoms.map(atomIdOf),
    });

  const schedules = plan.create.map((t) => {
    const isStart = sameId(t.predicateId, input.startsOnId);
    return {
      link: [t.subjectId, t.predicateId, t.objectId] as const,
      id: isStart ? plan.startTripleId : plan.endTripleId,
      label: `(quest, ${isStart ? "starts_on" : "ends_on"}, ${textOf(t.objectId)})`,
    };
  });
  const { claim } = input;
  const isClaimMissing = claim.status === "missing";
  const links = [
    ...schedules.map((s) => s.link),
    ...(isClaimMissing
      ? [[questId, claim.subdomainOfId, claim.collectionId] as const]
      : []),
  ];
  if (links.length) {
    const claimLabel =
      "the claim (quest, is subdomain of, Intuition.box Quest)";
    const what = schedules.length
      ? `create the schedule triples ${schedules.map((s) => s.label).join(", ")}${isClaimMissing ? ` and ${claimLabel}` : ""}`
      : `create ${claimLabel}`;
    calls.push({
      what,
      to,
      value: input.tripleCost * BigInt(links.length),
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "createTriples",
        args: [
          links.map(([subject]) => subject),
          links.map(([, predicate]) => predicate),
          links.map(([, , object]) => object),
          links.map(() => input.tripleCost),
        ],
      }),
      creates: [
        ...schedules.map((s) => s.id),
        ...(isClaimMissing ? [claim.id] : []),
      ],
    });
  }

  const isClaimHeld = claim.status === "held";
  const stakes = [...plan.stakes, ...(isClaimHeld ? [] : [claim.id])];
  if (stakes.length) {
    const dates = plan.stakes.length
      ? `${plan.stakes.length} schedule triple${plan.stakes.length === 1 ? "" : "s"}`
      : "";
    const backed = isClaimHeld
      ? dates
      : `${dates ? `${dates} and ` : ""}the claim (quest, is subdomain of, Intuition.box Quest)`;
    calls.push({
      what: `deposit the vault's minimum FOR on ${backed}, for the Safe`,
      to,
      value: plan.stake * BigInt(stakes.length),
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "depositBatch",
        args: [
          safe,
          stakes,
          stakes.map(() => curveId),
          stakes.map(() => plan.stake),
          stakes.map(() => 0n),
        ],
      }),
      creates: [],
    });
  }

  if (plan.redeem.length) {
    const shares = plan.redeem.map((termId) => {
      const held = input.redeemShares.find((r) => sameId(r.termId, termId));
      if (!held)
        throw new Error(
          `No share count for the earlier schedule triple ${termId}`,
        );
      return held.shares;
    });
    calls.push({
      what: `redeem the Safe's shares on ${plan.redeem.length} earlier schedule triple${plan.redeem.length === 1 ? "" : "s"} of the quest`,
      to,
      value: 0n,
      data: encodeFunctionData({
        abi: multivaultV2Abi,
        functionName: "redeemBatch",
        args: [
          safe,
          plan.redeem,
          plan.redeem.map(() => curveId),
          shares,
          plan.redeem.map(() => 0n),
        ],
      }),
      creates: [],
    });
  }
  return calls;
}

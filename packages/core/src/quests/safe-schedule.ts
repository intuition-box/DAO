import {
  encodeFunctionData,
  isAddressEqual,
  stringToHex,
  type Address,
  type Hex,
} from "viem";

import type { EnforcerGraphCall } from "../delegation/enforcer-graph";
import {
  APPROVAL_DEPOSIT,
  type VaultApproval,
} from "../delegation/voting-account";
import { multivaultV2Abi } from "../intuition/abi";
import type { DateSchedulePlan } from "./schedule";

/**
 * A link of the quest's path for the Safe: `missing` before anyone creates
 * it; `created` while the Safe holds no shares on it on the default curve;
 * `held` once it does, as the enforcer on the domain tree requires of every
 * link (`LinkNotHeld`).
 */
export type LinkStatus = "missing" | "created" | "held";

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
    status: LinkStatus;
  };
  /** the link `(Intuition.box Quest, is domain of, DAO)`, the hop from the quests up to the DAO (ADR 0154); absent on an enforcer that predates the domain tree and reads none */
  daoLink?: {
    id: Hex;
    isDomainOfId: Hex;
    daoId: Hex;
    status: LinkStatus;
  };
}

const sameId = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

/** "a", "a and b", "a, b and c". */
const listed = (items: readonly string[]) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/**
 * The calls the DAO's Safe batches to schedule a quest, the enforcer's only
 * admin (ADRs 0002, 0011, 0134, 0139): the timestamp atoms and schedule
 * triples the plan finds missing, with each link of the quest's path nobody
 * created, then the vault's minimum FOR deposit on each schedule triple and
 * each link of the path the Safe does not hold (ADRs 0154, 0189), then the
 * redemption of its earlier schedule of the quest, so one stays. The path is
 * the quest's claim, then the link from the quests to the DAO on an enforcer
 * that reads it. The deposits and the redemption take no slippage bound: each
 * moves the vault's minimum deposit, or what it bought.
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
  const { claim, daoLink } = input;
  // from the quest up, the order the enforcer climbs
  const path = [
    {
      id: claim.id,
      link: [questId, claim.subdomainOfId, claim.collectionId] as const,
      label: "the claim (quest, is subdomain of, Intuition.box Quest)",
      status: claim.status,
    },
    ...(daoLink
      ? [
          {
            id: daoLink.id,
            link: [
              claim.collectionId,
              daoLink.isDomainOfId,
              daoLink.daoId,
            ] as const,
            label: "the link (Intuition.box Quest, is domain of, DAO)",
            status: daoLink.status,
          },
        ]
      : []),
  ];
  const missing = path.filter((hop) => hop.status === "missing");
  const links = [
    ...schedules.map((s) => s.link),
    ...missing.map((hop) => hop.link),
  ];
  if (links.length) {
    const created = [
      ...(schedules.length
        ? [`the schedule triples ${schedules.map((s) => s.label).join(", ")}`]
        : []),
      ...missing.map((hop) => hop.label),
    ];
    calls.push({
      what: `create ${listed(created)}`,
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
      creates: [...schedules.map((s) => s.id), ...missing.map((hop) => hop.id)],
    });
  }

  const unheld = path.filter((hop) => hop.status !== "held");
  const stakes = [...plan.stakes, ...unheld.map((hop) => hop.id)];
  if (stakes.length) {
    const backed = [
      ...(plan.stakes.length
        ? [
            `${plan.stakes.length} schedule triple${plan.stakes.length === 1 ? "" : "s"}`,
          ]
        : []),
      ...unheld.map((hop) => hop.label),
    ];
    calls.push({
      what: `deposit the vault's minimum FOR on ${listed(backed)}, for the Safe`,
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

/**
 * The approvals a listed admin may not have on the MultiVault (ADRs 0198,
 * 0201): every account approved with any type but 0, except its own voting
 * account approved for deposits only. The enforcer reads the shares an admin
 * holds on a schedule triple or a link of the tree as the admin's decision and
 * cannot tell who deposited them, so an account that deposits for the admin
 * schedules and files in its name, and one that redeems for it withdraws its
 * schedule. A delegate's vote through the voting account lands only on an
 * entry's claim, by the enforcer and the manager link's caveats (ADRs 0012,
 * 0130), and the account's only other key is the admin's own.
 */
export function foreignApprovals(
  approvals: readonly VaultApproval[],
  votingAccount: Address,
): VaultApproval[] {
  return approvals.filter(
    ({ sender, approvalType }) =>
      approvalType !== 0 &&
      !(
        approvalType === APPROVAL_DEPOSIT &&
        isAddressEqual(sender, votingAccount)
      ),
  );
}

import { decodeFunctionData, stringToHex, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { multivaultV2Abi } from "../intuition/abi";
import {
  foreignApprovals,
  safeScheduleCalls,
  type SafeScheduleInput,
} from "./safe-schedule";
import type { DateSchedulePlan } from "./schedule";

const MULTIVAULT: Address = "0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e";
const SAFE: Address = "0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658";
const QUEST: Hex = `0x${"a1".repeat(32)}`;
const STARTS_ON: Hex = `0x${"51".repeat(32)}`;
const ENDS_ON: Hex = `0x${"e1".repeat(32)}`;
const SUBDOMAIN_OF: Hex = `0x${"5d".repeat(32)}`;
const COLLECTION: Hex = `0x${"c0".repeat(32)}`;
const START_ATOM: Hex = `0x${"0a".repeat(32)}`;
const END_ATOM: Hex = `0x${"0b".repeat(32)}`;
const START_TRIPLE: Hex = `0x${"1a".repeat(32)}`;
const END_TRIPLE: Hex = `0x${"1b".repeat(32)}`;
const CLAIM: Hex = `0x${"cc".repeat(32)}`;
const IS_DOMAIN_OF: Hex = `0x${"d0".repeat(32)}`;
const DAO: Hex = `0x${"da".repeat(32)}`;
const DAO_LINK: Hex = `0x${"dd".repeat(32)}`;
const OLD_START: Hex = `0x${"2a".repeat(32)}`;
const OLD_END: Hex = `0x${"2b".repeat(32)}`;
const STAKE = 10n ** 16n;
/** The quest's claim `(quest, is subdomain of, Intuition.box Quest)`, created and held by the Safe unless a test says otherwise. */
const HELD_CLAIM: SafeScheduleInput["claim"] = {
  id: CLAIM,
  subdomainOfId: SUBDOMAIN_OF,
  collectionId: COLLECTION,
  status: "held",
};

/** A quest nobody scheduled at these dates: both atoms, both triples, both stakes. */
const fresh: DateSchedulePlan = {
  startTripleId: START_TRIPLE,
  endTripleId: END_TRIPLE,
  atoms: ["1766448000", "1767052799"],
  create: [
    { subjectId: QUEST, predicateId: STARTS_ON, objectId: START_ATOM },
    { subjectId: QUEST, predicateId: ENDS_ON, objectId: END_ATOM },
  ],
  stake: STAKE,
  stakes: [START_TRIPLE, END_TRIPLE],
  redeem: [],
  blockedBy: [],
};

/** The link `(Intuition.box Quest, is domain of, DAO)`, as an enforcer on the domain tree reads it. */
const daoLink = (
  status: NonNullable<SafeScheduleInput["daoLink"]>["status"],
): SafeScheduleInput["daoLink"] => ({
  id: DAO_LINK,
  isDomainOfId: IS_DOMAIN_OF,
  daoId: DAO,
  status,
});

const input = (change: Partial<SafeScheduleInput> = {}): SafeScheduleInput => ({
  multivault: MULTIVAULT,
  safe: SAFE,
  questId: QUEST,
  startsOnId: STARTS_ON,
  plan: fresh,
  atomIds: { "1766448000": START_ATOM, "1767052799": END_ATOM },
  curveId: 1n,
  atomCost: 3n,
  tripleCost: 5n,
  redeemShares: [],
  claim: HELD_CLAIM,
  ...change,
});

const decoded = (data: Hex) =>
  decodeFunctionData({ abi: multivaultV2Abi, data });

describe("safeScheduleCalls", () => {
  it("creates the dates and their triples, then stakes the minimum on both, for the Safe (ADRs 0002, 0011)", () => {
    const calls = safeScheduleCalls(input());
    expect(
      calls.map(({ what, to, value, creates }) => ({
        what,
        to,
        value,
        creates,
      })),
    ).toEqual([
      {
        what: 'create the timestamp atoms "1766448000", "1767052799"',
        to: MULTIVAULT,
        value: 6n,
        creates: [START_ATOM, END_ATOM],
      },
      {
        what: "create the schedule triples (quest, starts_on, 1766448000), (quest, ends_on, 1767052799)",
        to: MULTIVAULT,
        value: 10n,
        creates: [START_TRIPLE, END_TRIPLE],
      },
      {
        what: "deposit the vault's minimum FOR on 2 schedule triples, for the Safe",
        to: MULTIVAULT,
        value: 2n * STAKE,
        creates: [],
      },
    ]);
    expect(decoded(calls[0].data)).toEqual({
      functionName: "createAtoms",
      args: [
        [stringToHex("1766448000"), stringToHex("1767052799")],
        [3n, 3n],
      ],
    });
    expect(decoded(calls[1].data)).toEqual({
      functionName: "createTriples",
      args: [
        [QUEST, QUEST],
        [STARTS_ON, ENDS_ON],
        [START_ATOM, END_ATOM],
        [5n, 5n],
      ],
    });
    expect(decoded(calls[2].data)).toEqual({
      functionName: "depositBatch",
      args: [
        SAFE,
        [START_TRIPLE, END_TRIPLE],
        [1n, 1n],
        [STAKE, STAKE],
        [0n, 0n],
      ],
    });
  });

  it("files the quest with its claim in the same creation, when the claim is missing (ADR 0134)", () => {
    const calls = safeScheduleCalls(
      input({ claim: { ...HELD_CLAIM, status: "missing" } }),
    );
    expect(calls[1].what).toBe(
      "create the schedule triples (quest, starts_on, 1766448000), (quest, ends_on, 1767052799) and the claim (quest, is subdomain of, Intuition.box Quest)",
    );
    expect(calls[1].value).toBe(15n);
    expect(calls[1].creates).toEqual([START_TRIPLE, END_TRIPLE, CLAIM]);
    expect(decoded(calls[1].data).args).toEqual([
      [QUEST, QUEST, QUEST],
      [STARTS_ON, ENDS_ON, SUBDOMAIN_OF],
      [START_ATOM, END_ATOM, COLLECTION],
      [5n, 5n, 5n],
    ]);
  });

  it("backs the claim with the vault's minimum FOR, for the Safe, with the dates: the enforcer on the domain tree refuses a link no listed admin holds (ADR 0154)", () => {
    const calls = safeScheduleCalls(
      input({ claim: { ...HELD_CLAIM, status: "missing" } }),
    );
    const deposit = calls[2];
    expect(deposit.what).toBe(
      "deposit the vault's minimum FOR on 2 schedule triples and the claim (quest, is subdomain of, Intuition.box Quest), for the Safe",
    );
    expect(deposit.value).toBe(3n * STAKE);
    expect(decoded(deposit.data)).toEqual({
      functionName: "depositBatch",
      args: [
        SAFE,
        [START_TRIPLE, END_TRIPLE, CLAIM],
        [1n, 1n, 1n],
        [STAKE, STAKE, STAKE],
        [0n, 0n, 0n],
      ],
    });
  });

  it("backs a claim someone else created, when the Safe holds no shares on it, even with its dates held", () => {
    const calls = safeScheduleCalls(
      input({
        plan: { ...fresh, atoms: [], create: [], stakes: [] },
        atomIds: {},
        curveId: 4n,
        claim: { ...HELD_CLAIM, status: "created" },
      }),
    );
    expect(
      calls.map(({ what, to, value, creates }) => ({
        what,
        to,
        value,
        creates,
      })),
    ).toEqual([
      {
        what: "deposit the vault's minimum FOR on the claim (quest, is subdomain of, Intuition.box Quest), for the Safe",
        to: MULTIVAULT,
        value: STAKE,
        creates: [],
      },
    ]);
    expect(decoded(calls[0].data)).toEqual({
      functionName: "depositBatch",
      args: [SAFE, [CLAIM], [4n], [STAKE], [0n]],
    });
  });

  it("creates the claim alone when the dates already exist, then backs it with them: an admin scheduled the quest in the app, which files no claim (ADRs 0142, 0154)", () => {
    const calls = safeScheduleCalls(
      input({
        plan: { ...fresh, atoms: [], create: [] },
        atomIds: {},
        claim: { ...HELD_CLAIM, status: "missing" },
      }),
    );
    expect(
      calls.map(({ what, to, value, creates }) => ({
        what,
        to,
        value,
        creates,
      })),
    ).toEqual([
      {
        what: "create the claim (quest, is subdomain of, Intuition.box Quest)",
        to: MULTIVAULT,
        value: 5n,
        creates: [CLAIM],
      },
      {
        what: "deposit the vault's minimum FOR on 2 schedule triples and the claim (quest, is subdomain of, Intuition.box Quest), for the Safe",
        to: MULTIVAULT,
        value: 3n * STAKE,
        creates: [],
      },
    ]);
    expect(decoded(calls[0].data)).toEqual({
      functionName: "createTriples",
      args: [[QUEST], [SUBDOMAIN_OF], [COLLECTION], [5n]],
    });
    expect(decoded(calls[1].data)).toEqual({
      functionName: "depositBatch",
      args: [
        SAFE,
        [START_TRIPLE, END_TRIPLE, CLAIM],
        [1n, 1n, 1n],
        [STAKE, STAKE, STAKE],
        [0n, 0n, 0n],
      ],
    });
  });

  it("creates the link from the quests to the DAO with the schedule triples and the claim when nobody created it, then backs it after them: the Safe takes every position on the quest's path (ADR 0189)", () => {
    const calls = safeScheduleCalls(
      input({
        claim: { ...HELD_CLAIM, status: "missing" },
        daoLink: daoLink("missing"),
      }),
    );
    expect(
      calls.map(({ what, to, value, creates }) => ({
        what,
        to,
        value,
        creates,
      })),
    ).toEqual([
      {
        what: 'create the timestamp atoms "1766448000", "1767052799"',
        to: MULTIVAULT,
        value: 6n,
        creates: [START_ATOM, END_ATOM],
      },
      {
        what: "create the schedule triples (quest, starts_on, 1766448000), (quest, ends_on, 1767052799), the claim (quest, is subdomain of, Intuition.box Quest) and the link (Intuition.box Quest, is domain of, DAO)",
        to: MULTIVAULT,
        value: 20n,
        creates: [START_TRIPLE, END_TRIPLE, CLAIM, DAO_LINK],
      },
      {
        what: "deposit the vault's minimum FOR on 2 schedule triples, the claim (quest, is subdomain of, Intuition.box Quest) and the link (Intuition.box Quest, is domain of, DAO), for the Safe",
        to: MULTIVAULT,
        value: 4n * STAKE,
        creates: [],
      },
    ]);
    expect(decoded(calls[1].data).args).toEqual([
      [QUEST, QUEST, QUEST, COLLECTION],
      [STARTS_ON, ENDS_ON, SUBDOMAIN_OF, IS_DOMAIN_OF],
      [START_ATOM, END_ATOM, COLLECTION, DAO],
      [5n, 5n, 5n, 5n],
    ]);
    expect(decoded(calls[2].data)).toEqual({
      functionName: "depositBatch",
      args: [
        SAFE,
        [START_TRIPLE, END_TRIPLE, CLAIM, DAO_LINK],
        [1n, 1n, 1n, 1n],
        [STAKE, STAKE, STAKE, STAKE],
        [0n, 0n, 0n, 0n],
      ],
    });
  });

  it("backs the link to the DAO alone when it exists and the Safe holds none of it, whatever the quest's own claim and dates", () => {
    const calls = safeScheduleCalls(
      input({
        plan: { ...fresh, atoms: [], create: [], stakes: [] },
        atomIds: {},
        curveId: 4n,
        daoLink: daoLink("created"),
      }),
    );
    expect(
      calls.map(({ what, to, value, creates }) => ({
        what,
        to,
        value,
        creates,
      })),
    ).toEqual([
      {
        what: "deposit the vault's minimum FOR on the link (Intuition.box Quest, is domain of, DAO), for the Safe",
        to: MULTIVAULT,
        value: STAKE,
        creates: [],
      },
    ]);
    expect(decoded(calls[0].data)).toEqual({
      functionName: "depositBatch",
      args: [SAFE, [DAO_LINK], [4n], [STAKE], [0n]],
    });
  });

  it("creates the link to the DAO alone when the dates and the claim are the Safe's, then backs it", () => {
    const calls = safeScheduleCalls(
      input({
        plan: { ...fresh, atoms: [], create: [], stakes: [] },
        atomIds: {},
        daoLink: daoLink("missing"),
      }),
    );
    expect(
      calls.map(({ what, value, creates }) => ({ what, value, creates })),
    ).toEqual([
      {
        what: "create the link (Intuition.box Quest, is domain of, DAO)",
        value: 5n,
        creates: [DAO_LINK],
      },
      {
        what: "deposit the vault's minimum FOR on the link (Intuition.box Quest, is domain of, DAO), for the Safe",
        value: STAKE,
        creates: [],
      },
    ]);
    expect(decoded(calls[0].data)).toEqual({
      functionName: "createTriples",
      args: [[COLLECTION], [IS_DOMAIN_OF], [DAO], [5n]],
    });
  });

  it("adds nothing for a link to the DAO the Safe holds, nor on an enforcer that reads none", () => {
    const held = safeScheduleCalls(input({ daoLink: daoLink("held") }));
    const unread = safeScheduleCalls(input());
    expect(held).toEqual(unread);
    expect(held).toHaveLength(3);
  });

  it("only stakes when another admin already created the dates, on the vault's default curve", () => {
    const calls = safeScheduleCalls(
      input({
        plan: { ...fresh, atoms: [], create: [] },
        atomIds: {},
        curveId: 4n,
      }),
    );
    expect(calls).toHaveLength(1);
    expect(decoded(calls[0].data)).toEqual({
      functionName: "depositBatch",
      args: [
        SAFE,
        [START_TRIPLE, END_TRIPLE],
        [4n, 4n],
        [STAKE, STAKE],
        [0n, 0n],
      ],
    });
  });

  it("redeems all the Safe's shares on its earlier schedule last, so one schedule stays (ADR 0011)", () => {
    const calls = safeScheduleCalls(
      input({
        plan: { ...fresh, redeem: [OLD_START, OLD_END] },
        redeemShares: [
          { termId: OLD_END, shares: 7n },
          { termId: OLD_START, shares: 9n },
        ],
      }),
    );
    const last = calls[calls.length - 1];
    expect(last.what).toBe(
      "redeem the Safe's shares on 2 earlier schedule triples of the quest",
    );
    expect(last.value).toBe(0n);
    expect(decoded(last.data)).toEqual({
      functionName: "redeemBatch",
      args: [SAFE, [OLD_START, OLD_END], [1n, 1n], [9n, 7n], [0n, 0n]],
    });
  });

  it("sends nothing when the Safe already holds both dates and every link of the quest’s path", () => {
    expect(
      safeScheduleCalls(
        input({
          plan: { ...fresh, atoms: [], create: [], stakes: [] },
          atomIds: {},
          daoLink: daoLink("held"),
        }),
      ),
    ).toEqual([]);
  });

  it("names the start's and the end's triple whatever the plan creates", () => {
    const calls = safeScheduleCalls(
      input({
        plan: {
          ...fresh,
          atoms: ["1767052799"],
          create: [
            { subjectId: QUEST, predicateId: ENDS_ON, objectId: END_ATOM },
          ],
        },
        atomIds: { "1767052799": END_ATOM },
      }),
    );
    expect(calls[1].what).toBe(
      "create the schedule triples (quest, ends_on, 1767052799)",
    );
    expect(calls[1].creates).toEqual([END_TRIPLE]);
  });

  it("refuses a plan whose earlier schedule comes with no share count", () => {
    expect(() =>
      safeScheduleCalls(
        input({
          plan: { ...fresh, redeem: [OLD_START] },
          redeemShares: [],
        }),
      ),
    ).toThrow(`No share count for the earlier schedule triple ${OLD_START}`);
  });

  it("refuses a timestamp atom with no id", () => {
    expect(() => safeScheduleCalls(input({ atomIds: {} }))).toThrow(
      'No atom id for the timestamp "1766448000"',
    );
  });
});

describe("foreignApprovals", () => {
  const VOTING_ACCOUNT: Address = "0x3333333333333333333333333333333333333333";
  const SERVICE: Address = "0x4444444444444444444444444444444444444444";

  it("is empty for an admin that approved nobody, or only its own voting account for deposits", () => {
    expect(foreignApprovals([], VOTING_ACCOUNT)).toEqual([]);
    expect(
      foreignApprovals(
        [{ sender: VOTING_ACCOUNT, approvalType: 1 }],
        VOTING_ACCOUNT,
      ),
    ).toEqual([]);
  });

  // The vault takes types 0 to 7: every one but 0 lets the account act.
  it.each([1, 2, 3, 4, 5, 6, 7])(
    "names any other account approved with type %i",
    (approvalType) => {
      expect(
        foreignApprovals(
          [
            { sender: VOTING_ACCOUNT, approvalType: 1 },
            { sender: SERVICE, approvalType },
          ],
          VOTING_ACCOUNT,
        ),
      ).toEqual([{ sender: SERVICE, approvalType }]);
    },
  );

  it.each([2, 3, 4, 5, 6, 7])(
    "names the voting account itself once its type is %i, more than deposits",
    (approvalType) => {
      expect(
        foreignApprovals(
          [{ sender: VOTING_ACCOUNT, approvalType }],
          VOTING_ACCOUNT,
        ),
      ).toEqual([{ sender: VOTING_ACCOUNT, approvalType }]);
    },
  );

  it("leaves out an account whose approval was taken back, type 0", () => {
    expect(
      foreignApprovals([{ sender: SERVICE, approvalType: 0 }], VOTING_ACCOUNT),
    ).toEqual([]);
  });

  it("knows the voting account whatever the case of its address", () => {
    const mixed: Address = "0xb6387Fa120e00122ae0A861D85bdfcE8FF933f96";
    expect(
      foreignApprovals(
        [
          {
            sender: mixed.toLowerCase() as Address, // a lower-case copy of the address above
            approvalType: 1,
          },
        ],
        mixed,
      ),
    ).toEqual([]);
  });
});

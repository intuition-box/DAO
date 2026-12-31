import { renderHook } from "@testing-library/react";
import { getAddress, type Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { groupByStage } from "@/components/view-items";

import { MEMBER_VIEW } from "./member-view";
import { useMemberItems } from "./use-member-items";

const M = getAddress("0xa0a0000000000000000000000000000000000001");
const N = getAddress("0xb0b0000000000000000000000000000000000002");
const ACTIVE = getAddress("0xc0c0000000000000000000000000000000000003");
const FACES = Array.from({ length: 5 }, (_, i) =>
  getAddress(`0xf${i}${"0".repeat(38)}`),
);
const FOLLOW_FACE = getAddress("0xe0e0000000000000000000000000000000000001");
const SKILL_FACE = getAddress("0xe0e0000000000000000000000000000000000002");
const NOBODY = { accounts: [] as Address[], members: [] as Address[] };
const ETHER = 10n ** 18n;
const askedNames = vi.fn<(accounts: string[]) => void>();

const claims = vi.fn<() => object[]>();
vi.mock("./members", () => ({
  useMembershipClaims: () => ({
    data: { triples: claims() },
    isLoading: false,
    error: null,
  }),
}));
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({
    members: [M, ACTIVE],
    isLoading: false,
    error: null,
  }),
}));
vi.mock("./use-people", () => ({
  usePeople: () => ({
    named: (a: Address) => a === M,
    imageOf: (): string | null => null,
    of: (account: Address) => ({
      account,
      image: null,
      name: account === M ? "m.box" : `${account.slice(0, 6)}…`,
      member: account !== N,
      quests: account === ACTIVE ? 3 : 0,
      reputation: {
        atlas:
          account === N
            ? {
                trust: { accounts: FACES, members: [] },
                follow: { accounts: [FOLLOW_FACE], members: [] },
                interacted: NOBODY,
                collaborates: NOBODY,
                skills: [
                  {
                    label: "Solidity",
                    for: { accounts: [SKILL_FACE], members: [] },
                    against: NOBODY,
                    claimed: true,
                  },
                ],
                tools: [],
              }
            : undefined,
      },
    }),
    memberCount: 2,
    isLoading: false,
  }),
}));
vi.mock("./use-account-names", () => ({
  useAccountNames: (accounts: string[]) => {
    askedNames(accounts);
    return {
      nameOf: (a: string) => a,
      imageOf: (a: string) =>
        a === FACES[0]
          ? "https://metadata.ens.domains/mainnet/avatar/face.box"
          : null,
      hasName: () => false,
    };
  },
}));

const claim = (account: string, pro: bigint) => ({
  created_at: "2026-12-05T00:00:00Z",
  creator_id: M,
  subject: { data: account },
  term: {
    vaults: [{ total_assets: (pro * ETHER).toString(), position_count: 1 }],
  },
  counter_term: { vaults: [] },
  positions: [],
  counter_positions: [],
});

beforeEach(() => {
  askedNames.mockClear();
  claims.mockReturnValue([
    claim(N, 5n),
    claim(M.toLowerCase(), 2n),
    claim(ACTIVE, 1n),
    // nominated twice, in other words: the most staked claim, first, is the one shown
    claim(N, 1n),
    // no account behind it
    claim("ipfs://a-thing", 9n),
  ]);
});

const read = (me?: string) => renderHook(() => useMemberItems(me)).result;

describe("useMemberItems", () => {
  it("gives each account once, a member live and a nomination proposed", () => {
    const { items } = read().current;
    expect(items.map((i) => [i.id, i.stage])).toEqual([
      [N, "proposed"],
      [M, "live"],
      [ACTIVE, "live"],
    ]);
    expect(items[0].support?.for).toBe(5n * ETHER);
  });

  it("marks an address standing in for a name, and the visitor", () => {
    const { items } = read(N.toLowerCase()).current;
    expect(items.map((i) => i.isTitleData)).toEqual([true, false, true]);
    expect(items.map((i) => i.tag)).toEqual(["You", undefined, undefined]);
  });

  it("is found by address and by what others say one is good at", () => {
    const [nominee] = read().current.items;
    expect(nominee.keywords).toContain(N);
    expect(nominee.keywords).toContain("Solidity");
  });

  it("asks only for the faces its summaries show, not every attester", () => {
    const { imageOf } = read().current;
    expect(askedNames).toHaveBeenCalledWith(FACES.slice(0, 4));
    expect(askedNames).not.toHaveBeenCalledWith(
      expect.arrayContaining([FACES[4]]),
    );
    expect(askedNames).not.toHaveBeenCalledWith(
      expect.arrayContaining([FOLLOW_FACE]),
    );
    expect(askedNames).not.toHaveBeenCalledWith(
      expect.arrayContaining([SKILL_FACE]),
    );
    expect(imageOf(FACES[0])).toBe(
      "https://metadata.ens.domains/mainnet/avatar/face.box",
    );
  });

  it("puts the members with a name first, then the ones who voted most", () => {
    const { items } = read().current;
    const groups = groupByStage(
      items,
      { stage: null, layout: "list", order: "next" },
      MEMBER_VIEW,
    );
    expect(groups.map((g) => g.label)).toEqual(["Members", "Nominated"]);
    expect(groups[0].items.map((i) => i.id)).toEqual([M, ACTIVE]);
  });
});

import { renderHook } from "@testing-library/react";
import { getAddress, type Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePeople } from "./use-people";

const M = getAddress("0xa0a0000000000000000000000000000000000001");
const V = getAddress("0xb0b0000000000000000000000000000000000002");
const X = getAddress("0xc0c0000000000000000000000000000000000003");
const ATTESTER = getAddress("0xd0d0000000000000000000000000000000000004");
const NOBODY = { accounts: [] as Address[], members: [] as Address[] };
const read = vi.fn<(accounts: string[]) => void>();
const askedNames = vi.fn<(accounts: string[]) => void>();
const images: Record<string, string | null> = {
  [M]: "https://cdn.example/m.png",
};
const votes = vi.hoisted(() => ({ isRead: true }));
beforeEach(() => {
  votes.isRead = true;
  askedNames.mockClear();
});

vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [M], isLoading: false, error: null }),
}));
vi.mock("@/delegation/use-delegate-candidates", () => ({
  useDelegateCandidates: () => ({
    candidates: [
      { account: M, label: "m.box", quests: 0, member: true, attestations: 3 },
      {
        account: V,
        label: "0xb0b0000000000000000000000000000000000002",
        quests: 5,
        member: false,
        attestations: 0,
      },
    ],
    memberCount: 1,
    hasVotes: votes.isRead,
    isLoading: false,
  }),
}));
vi.mock("@/delegation/use-delegate-reputation", () => ({
  useDelegateReputation: ({ delegates }: { delegates: Address[] }) => {
    read(delegates);
    return {
      of: (a: string) => ({
        carried: undefined,
        atlas:
          a === M
            ? {
                trust: { accounts: [ATTESTER], members: [] },
                follow: NOBODY,
                interacted: NOBODY,
                collaborates: NOBODY,
                skills: [],
                tools: [],
              }
            : undefined,
        names: { who: a },
      }),
      isLoading: false,
    };
  },
}));
vi.mock("./use-account-names", () => ({
  useAccountNames: (accounts: string[]) => {
    askedNames(accounts);
    return {
      nameOf: (a: string) => (a === V ? "v.eth" : a.slice(0, 6)),
      imageOf: (a: string) => images[a] ?? null,
      hasName: (a: string) => a === V,
    };
  },
}));

describe("usePeople (ADR 0084)", () => {
  it("reads the reputation of the whole list at once and describes each person as the delegate card needs", () => {
    const { result } = renderHook(() => usePeople([M, V, X]));
    expect(read).toHaveBeenCalledWith([M, V, X]);
    // a name from Atlas or from Intuition; none, and the card writes the address
    expect([M, V, X].map(result.current.named)).toEqual([true, true, false]);
    expect(result.current.memberCount).toBe(1);
    // the Atlas label first, a member marked
    expect(result.current.of(M)).toMatchObject({
      account: M,
      name: "m.box",
      image: "https://cdn.example/m.png",
      member: true,
      quests: 0,
    });
    expect(result.current.imageOf(M)).toBe("https://cdn.example/m.png");
    expect(result.current.of(V).image).toBeNull();
    expect(askedNames).toHaveBeenCalledWith([M, V, X]);
    expect(askedNames).not.toHaveBeenCalledWith([M, V, X, ATTESTER]);
    // an address as label is no name: the Intuition name, and the quests it voted on
    expect(result.current.of(V)).toMatchObject({
      name: "v.eth",
      member: false,
      quests: 5,
    });
    // unknown to the candidates: no vote counted, its reputation still read
    expect(result.current.of(X)).toMatchObject({
      quests: 0,
      reputation: { names: { who: X } },
    });
  });

  it("counts no vote of anyone while the votes aren't read", () => {
    votes.isRead = false;
    const { result } = renderHook(() => usePeople([M, V, X]));
    expect([M, V, X].map((a) => result.current.of(a).quests)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

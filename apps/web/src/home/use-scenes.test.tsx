import { renderHook } from "@testing-library/react";
import { getAddress, type Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { daoClaim } from "@/test/dao-claims";

import { useScenes, useVouchers } from "./use-scenes";

const someone = (n: number) =>
  getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const ME = someone(99);
const members = vi.fn<() => Address[]>();
const membersRead = vi.fn<() => { isLoading: boolean; error: Error | null }>();
const atlas = vi.fn<() => object | undefined>();
const isReadingVoices = vi.fn<() => boolean>();
const apps = vi.fn<() => object[]>();
const active = vi.fn<() => object[]>();
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: members(), ...membersRead() }),
}));
vi.mock("@/delegation/use-delegate-reputation", () => ({
  useDelegateReputation: () => ({
    of: () => ({ atlas: atlas() }),
    isLoading: isReadingVoices(),
    isWhole: true,
  }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: (a: string) => `name of ${a.slice(-2)}`,
    imageOf: (): string | null => null,
  }),
}));
vi.mock("@/quests/use-quests", () => ({
  useDatedQuests: () => ({
    quests: [
      { id: "q1", title: "Give feedback", stage: "live" },
      { id: "q2", title: "Old one", stage: "ended" },
    ],
  }),
}));
vi.mock("@/dao/dao-claims", () => ({
  useDaoClaims: () => ({
    data: { triples: [daoClaim({ id: "0xa", name: "Openness", for: 2n })] },
  }),
}));
vi.mock("./use-network", () => ({
  useBuiltApps: () => ({ data: apps() }),
  useActiveAccounts: () => ({ data: active() }),
}));

const none = { accounts: [], members: [] };
const said = (...accounts: Address[]) => ({ accounts, members: [] });
const scenes = () => renderHook(() => useScenes(ME, "you")).result.current;
const idsOn = (ring: number, scene: ReturnType<typeof scenes>[number]) =>
  scene.bodies.filter((body) => body.ring === ring).map(({ id }) => id);

beforeEach(() => {
  members.mockReturnValue([someone(1), ME]);
  membersRead.mockReturnValue({ isLoading: false, error: null });
  isReadingVoices.mockReturnValue(false);
  atlas.mockReturnValue({
    trust: said(someone(1)),
    collaborates: none,
    interacted: said(someone(1), someone(2)),
    follow: said(someone(3)),
  });
  apps.mockReturnValue([]);
  active.mockReturnValue([]);
});

describe("What one sees from each height", () => {
  it("puts who says the most of one the nearest, by the closest thing they say", () => {
    const { people } = renderHook(() => useVouchers(ME)).result.current;
    expect(
      people.map(({ address, predicate }) => [address, predicate]),
    ).toEqual([
      [someone(1), "trusts"],
      [someone(2), "interacted with"],
      [someone(3), "follows"],
    ]);
    const [you] = scenes();
    expect(you.bodies[0]).toMatchObject({
      claim: ["name of 01", "trusts", "name of 63"],
      to: `/members/${someone(1)}`,
    });
    expect(you.caption).toMatch(/^3 people vouch for you/);
  });

  it("holds someone who says several things closer than someone who says one", () => {
    atlas.mockReturnValue({
      trust: said(someone(1), someone(9)),
      collaborates: none,
      interacted: none,
      follow: said(someone(9)),
    });
    const { people } = renderHook(() => useVouchers(ME)).result.current;
    expect(people.map(({ address }) => address)).toEqual([
      someone(9),
      someone(1),
    ]);
    // by the closest thing they say, not the last one read
    expect(people[0].predicate).toBe("trusts");
  });

  it("counts one person as one, and tells nobody from what couldn’t be read", () => {
    atlas.mockReturnValue({
      trust: said(someone(1)),
      collaborates: none,
      interacted: none,
      follow: none,
    });
    expect(scenes()[0].caption).toMatch(/^1 person vouches for you/);
    atlas.mockReturnValue(undefined);
    expect(scenes()[0].caption).toBe("Who vouches for you couldn’t be read.");
  });

  it("always has the visitor among the members, however many there are", () => {
    members.mockReturnValue(
      [...Array(12)].map((_, i) => someone(i + 1)).concat(ME),
    );
    const [, dao] = scenes();
    expect(dao.from).toBe(ME);
    expect(idsOn(1, dao)).toHaveLength(6);
    expect(idsOn(1, dao)[0]).toBe(ME);
    expect(dao.caption).toMatch(/^You’re one of 13 members/);
  });

  it("counts one member as one, and none as nobody", () => {
    const said = (...them: Address[]) => {
      members.mockReturnValue(them);
      return scenes()[1].caption;
    };
    expect(said(ME)).toMatch(/^You’re the one member, around the DAO\./);
    expect(said(someone(1))).toMatch(/^The one member, around the DAO\./);
    expect(said()).toBe("Nobody is a member yet.");
  });

  it("gives someone who is no member a place further out", () => {
    members.mockReturnValue([someone(1)]);
    const [, dao] = scenes();
    expect(idsOn(1, dao)).toEqual([someone(1)]);
    // with what members decide: the quest that runs, not the one that ended
    expect(idsOn(2, dao)).toEqual([ME, "q1", "0xa", "treasury"]);
    expect(dao.bodies.find(({ id }) => id === ME)?.note).toMatch(
      /You aren’t a member yet/,
    );
  });

  it("says nothing of who is a member until it knows", () => {
    members.mockReturnValue([]);
    const said = () => {
      const [, dao] = scenes();
      return [dao.caption, dao.bodies.find(({ id }) => id === ME)?.note];
    };
    membersRead.mockReturnValue({ isLoading: true, error: null });
    expect(said()).toEqual(["Looking for the members…", "You"]);
    membersRead.mockReturnValue({ isLoading: false, error: new Error("503") });
    expect(said()).toEqual(["The members couldn’t be read.", "You"]);
  });

  it("doesn’t wait for who carries a voice to say who vouches for one", () => {
    isReadingVoices.mockReturnValue(true);
    expect(scenes()[0].caption).toMatch(/^3 people vouch for you/);
    atlas.mockReturnValue(undefined);
    expect(scenes()[0].caption).toBe("Looking for who vouches for you…");
  });

  it("shows the apps that open somewhere around Intuition, and the DAO’s own claim", () => {
    apps.mockReturnValue([
      { id: "1", name: "Sofia", url: "https://sofia.example/" },
      { id: "2", name: "Nexura" },
      {
        id: "3",
        name: "Intuition Box",
        isDao: true,
        url: "https://intuition.box/",
      },
    ]);
    active.mockReturnValue([{ account: someone(5) }]);
    const [, , intuition] = scenes();
    expect(idsOn(1, intuition)).toEqual(["dao", "1"]);
    expect(intuition.bodies[0].claim).toEqual([
      "Intuition Box",
      "has tag",
      "Built on Intuition",
    ]);
    expect(intuition.stars).toEqual([someone(5)]);
    expect(intuition.caption).toBe(
      "The DAO is one of the apps built on Intuition. Each dot is someone who staked there this week.",
    );
  });

  it("claims nothing for the DAO on a network where nobody tagged it", () => {
    const [, , intuition] = scenes();
    expect(intuition.bodies[0].claim).toBeUndefined();
    expect(intuition.bodies[0].note).toBeTruthy();
    expect(intuition.caption).toBe("The DAO is on Intuition Testnet.");
  });
});

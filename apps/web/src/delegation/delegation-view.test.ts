import type { DelegationLink } from "@intuition-box/core/delegation/published-delegations";
import type { Address, Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  byGiver,
  DELEGATION_VIEW,
  endDayIfSignedNow,
  questOptions,
  sharePercent,
  sinceDayOf,
  wordsOf,
} from "./delegation-view";

// the days these tests expect are UTC days, whatever the machine's time zone
beforeAll(() => {
  vi.stubEnv("TZ", "UTC");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const address = (byte: string): Address => `0x${byte.repeat(20)}`;
const ZET = address("aa");
const MAX = address("bb");
const EVE = address("cc");
const NAMES: Record<string, string> = { [ZET]: "zet.box", [MAX]: "max.eth" };
const nameOf = (a: string) => NAMES[a] ?? "0xcccc…cccc";

let count = 0;
const link = (
  from: Address,
  to: Address,
  over: Partial<DelegationLink> = {},
): DelegationLink => ({
  id: `0x${(count++).toString(16)}`,
  from,
  to,
  kind: "delegation",
  owner: from,
  domainId: "0xa11",
  capPerQuest: 1n,
  expiresAt: null,
  publishedAt: "2026-12-01T00:00:00Z",
  ...over,
});

describe("byGiver", () => {
  it("puts the delegations under who gives them, whoever did it last first", () => {
    const [last, before, first] = [
      link(MAX, EVE),
      link(ZET, EVE),
      // the same wallet, written in another case
      link("0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", ZET),
    ];
    expect(byGiver([last, before, first], nameOf)).toEqual([
      { id: MAX, label: "max.eth", person: MAX, items: [last, first] },
      { id: ZET, label: "zet.box", person: ZET, items: [before] },
    ]);
  });

  it("puts one's own voice before the ones passed on, the largest cap first", () => {
    const relay = link(ZET, EVE, {
      kind: "relay",
      owner: MAX,
      capPerQuest: 9n,
    });
    const unknown = link(ZET, EVE, { capPerQuest: null });
    const small = link(ZET, EVE, { capPerQuest: 2n });
    const large = link(ZET, MAX, { capPerQuest: 5n });
    const [group] = byGiver([relay, unknown, small, large], nameOf);
    expect(group.items).toEqual([large, small, unknown, relay]);
  });
});

describe("wordsOf", () => {
  it("has who gives, who is given and whose voice it is, by name and by address", () => {
    const words = wordsOf(
      link(ZET, EVE, { kind: "relay", owner: MAX }),
      nameOf,
    );
    for (const word of [ZET, "zet.box", EVE, "0xcccc…cccc", MAX, "max.eth"])
      expect(words).toContain(word);
  });

  it("does without an owner nobody could read", () => {
    expect(wordsOf(link(ZET, MAX, { owner: null }), nameOf)).not.toContain(
      "null",
    );
  });
});

describe("questOptions", () => {
  const quest = (id: string, title: string) => ({ id, title });
  const signedFor = (domainId: Hex | null) => link(ZET, MAX, { domainId });

  it("has the quests with dates, then any other a delegation was signed for", () => {
    expect(
      questOptions({
        quests: [quest("0xQ1", "Write the guide")],
        links: [
          "0xA11",
          "0xq1",
          "0xQ2",
          "0xq2",
          "0x0123456789abcdef",
          null,
        ].map(
          // ids as the graph writes them, in either case
          (id) => signedFor(id as Hex | null),
        ),
        domainLabels: { "0xq2": "Film it" },
        collectionId: "0xa11",
      }),
    ).toEqual([
      { value: null, label: "All quests" },
      { value: "0xq1", label: "Write the guide" },
      { value: "0xq2", label: "Film it" },
      { value: "0x0123456789abcdef", label: "0x01234567…" },
    ]);
  });
});

describe("the address", () => {
  const read = (query: string) =>
    DELEGATION_VIEW.read(new URLSearchParams(query));

  it("shows a list of what applies to every quest when it says nothing", () => {
    expect(read("")).toEqual({ quest: null, layout: "list" });
    expect(read("layout=board")).toEqual({ quest: null, layout: "list" });
  });

  it("reads a quest's ID in either case", () => {
    expect(read("quest=0xAB&layout=graph")).toEqual({
      quest: "0xab",
      layout: "graph",
    });
  });
});

describe("sharePercent", () => {
  it.each([
    [1, "100%"],
    [0.7565, "75.7%"],
    [0.0029, "0.3%"],
    [0, "0%"],
  ])("says %d as %s", (share, words) => {
    expect(sharePercent(share)).toBe(words);
  });
});

describe("sinceDayOf", () => {
  it("says the year once it has passed", () => {
    const now = new Date(2027, 0, 5);
    expect(sinceDayOf("2027-01-02T12:00:00Z", now)).toBe("Jan 2");
    expect(sinceDayOf("2026-12-11T12:00:00Z", now)).toBe("Dec 11, 2026");
  });
});

describe("endDayIfSignedNow", () => {
  it("is the day a delegation signed now ends: a year later (ADR 0205)", () => {
    expect(endDayIfSignedNow(new Date("2026-12-31T12:00:00Z"))).toBe(
      "Dec 31, 2027",
    );
    // 2028 has a February 29: a year is 365 days, not the same date
    expect(endDayIfSignedNow(new Date("2027-06-01T12:00:00Z"))).toBe(
      "May 31, 2028",
    );
  });
});

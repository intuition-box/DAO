import { describe, expect, it } from "vitest";

import type { EndedQuest } from "@/quests/use-quests";

import {
  activityLines,
  byDay,
  byPerson,
  openedBy,
  wordsOf,
  type ActivityLine,
} from "./activity-line";
import type { ActivityEvent, ActivityItem } from "./use-activity-feed";

const ME = "0xF3c0ce43A91648bcb17465a325031Ddf90294109";
const ZET = "0x25d5C9DbC1E12163B973261A08739927E4F72BA8";

const VALUE: ActivityItem = {
  kind: "value",
  id: "0xbooks",
  label: "Open books",
  address: null,
};
const ENTRY: ActivityItem = { ...VALUE, kind: "entry", label: "A film" };
const MEMBER: ActivityItem = {
  kind: "member",
  id: "0xatom",
  label: "zet.box",
  address: ZET,
};
const QUEST = { id: "0xquest", label: "Ship a video" };

let made = 0;
const event = (
  item: ActivityItem,
  over: Partial<Pick<ActivityEvent, "at" | "account" | "claimId">> = {},
): ActivityEvent => {
  made += 1;
  return {
    id: `event-${made}`,
    kind: "voted",
    side: "for",
    claimId: `claim:${item.label}`,
    item,
    at: new Date("2026-12-06T10:00:00Z"),
    txHash: `0x${made}`,
    account: { id: ME, label: "saulo.trust", image: null },
    delegated: false,
    quest: item.kind === "entry" ? QUEST : null,
    amount: 1n,
    ...over,
  };
};
const one = (...of: Parameters<typeof event>): ActivityLine => {
  const e = event(...of);
  return { kind: "event", id: e.id, event: e };
};
const batch = (...items: ActivityItem[]): ActivityLine => ({
  kind: "batch",
  id: "batch",
  events: items.map((item) => event(item)),
  total: 1n,
});
const cast = (
  quests: (typeof QUEST)[],
  delegate: string | null = ZET,
): ActivityLine => ({
  kind: "cast",
  id: "cast",
  txHash: "0xcast",
  at: new Date("2026-12-06T10:00:00Z"),
  delegate,
  owners: [{ id: ME, label: "saulo.trust", image: null }],
  quests,
  total: 1n,
  votes: [event(ENTRY)],
});
const ENDED: EndedQuest = {
  id: QUEST.id,
  title: QUEST.label,
  end: new Date("2026-12-13T23:59:59Z"),
};
const end: ActivityLine = { kind: "end", id: "end:0xquest", quest: ENDED };

describe("what a line opens", () => {
  const quest = { kind: "quest", id: "0xquest", title: "Ship a video" };

  it.each([
    [
      "a stake on a value",
      one(VALUE),
      { kind: "value", id: "0xbooks", title: "Open books" },
    ],
    ["a vote on an entry, which has no page", one(ENTRY), quest],
    [
      "a stake on a membership",
      one(MEMBER),
      { kind: "person", id: ZET, title: "zet.box" },
    ],
    ["votes on several entries of one quest", batch(ENTRY, ENTRY), quest],
    ["a delegate's votes in one quest", cast([QUEST]), quest],
    ["the end of a quest", end, quest],
  ])("is the page of what it is about, for %s", (_, line, page) => {
    expect(openedBy(line)).toEqual(page);
  });

  it.each([
    ["several values", batch(VALUE, VALUE)],
    ["votes in several quests", cast([QUEST, { id: "0xother", label: "B" }])],
    ["a membership of no known account", one({ ...MEMBER, address: null })],
  ])("is nothing for %s", (_, line) => {
    expect(openedBy(line)).toBeNull();
  });

  it("is nothing on the page of what it is about", () => {
    for (const line of [one(ENTRY), batch(ENTRY, ENTRY), cast([QUEST]), end])
      expect(openedBy(line, { questId: QUEST.id })).toBeNull();
    expect(openedBy(one(VALUE), { claimId: "claim:Open books" })).toBeNull();
    // but something else read there is
    expect(openedBy(one(VALUE), { questId: QUEST.id })?.id).toBe("0xbooks");
  });
});

describe("the lines of a view", () => {
  const at = (day: number) => new Date(`2026-12-${day}T10:00:00Z`);
  const item = (e: ActivityEvent) => ({ kind: "event" as const, event: e });
  const events = [
    event(VALUE, { at: at(20) }),
    event(VALUE, { at: at(12) }),
  ].map(item);

  it("have the end of a quest among them, by its date", () => {
    const lines = activityLines(events, { ended: [ENDED] });
    expect(lines.map((line) => line.kind)).toEqual(["event", "end", "event"]);
    expect(new Set(lines.map((line) => line.id)).size).toBe(3);
  });

  it("leave out an end older than the last of them, when there are more", () => {
    const [latest] = events;
    const since = latest.event.at;
    expect(
      activityLines([latest], { ended: [ENDED], since }).map((l) => l.kind),
    ).toEqual(["event"]);
    expect(activityLines([latest], { ended: [ENDED] })).toHaveLength(2);
  });

  it("are searched by who, what and the quest, names and addresses alike", () => {
    const nameOf = (address: string) => (address === ZET ? "zet.box" : address);
    expect(wordsOf(cast([QUEST]), nameOf)).toContain("zet.box");
    for (const word of ["saulo.trust", ME, "A film", "Ship a video"])
      expect(wordsOf(one(ENTRY), nameOf)).toContain(word);
    expect(wordsOf(end, nameOf)).toBe("Ship a video");
  });
});

describe("the bars of a view", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const names = (address: string) => (address === ZET ? "zet.box" : "0x1…2");

  it("are the days, the newest first", () => {
    const lines = [20, 20, 19].map((day) =>
      one(VALUE, { at: new Date(`2026-12-${day}T10:00:00Z`) }),
    );
    expect(byDay(lines, now).map((g) => [g.label, g.items.length])).toEqual([
      ["Today", 2],
      ["Yesterday", 1],
    ]);
  });

  it("are the people, each where they last did something, whatever the case of their address", () => {
    const zet = { id: ZET, label: "zet.box", image: null };
    const lines = [
      one(VALUE, { account: zet }),
      one(VALUE),
      one(VALUE, { account: { ...zet, id: ZET.toLowerCase() } }),
      cast([QUEST]),
      cast([QUEST], null),
      end,
    ];
    const groups = byPerson(lines, names);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      // what they did, and what they cast for others
      ["zet.box", 3],
      ["saulo.trust", 1],
      ["A delegate", 1],
      ["Quests that ended", 1],
    ]);
    expect(groups.map((g) => g.person)).toEqual([
      ZET,
      ME,
      undefined,
      undefined,
    ]);
  });

  it("say “You” in the visitor's own History", () => {
    expect(byPerson([one(VALUE)], names, ME.toLowerCase())[0].label).toBe(
      "You",
    );
  });
});

import type {
  InboxItem,
  InboxLine,
  InboxNews,
} from "@intuition-box/core/dao/inbox";
import { describe, expect, it } from "vitest";

import { byAge, leadsTo, wordsOf } from "./inbox-line";

const ZET = `0x${"bb".repeat(20)}`;
const MAX = `0x${"cc".repeat(20)}`;
const END = new Date(2026, 11, 27, 23, 59);
const OPENED: InboxNews = {
  kind: "opened",
  end: END,
  isMember: true,
  hasVoted: false,
};
const line = (
  item: InboxItem,
  news: InboxNews = OPENED,
  at = END,
): InboxLine => ({ id: `${item.kind}:${item.id}`, item, news, at });
const QUEST = line({ kind: "quest", id: "0xAb", title: "Write the guide" });
const ENTRY = line({
  kind: "entry",
  id: "0xe",
  title: "A film",
  questId: "0xab",
});

describe("byAge", () => {
  const NOW = new Date(2026, 11, 26, 9, 0);
  const at = (days: number, hour: number) =>
    line(
      { kind: "quest", id: `${days}d${hour}`, title: "" },
      OPENED,
      new Date(2026, 11, 26 - days, hour),
    );
  const groups = (...lines: InboxLine[]) =>
    byAge(lines, NOW.getTime()).map(({ label, items }) => [
      label,
      items.map(({ item }) => item.id),
    ]);

  it("puts the lines under how recent they are, by the midnights since", () => {
    expect(
      groups(
        at(0, 8),
        at(0, 0),
        at(1, 23),
        at(2, 23),
        at(7, 1),
        at(8, 23),
        at(30, 9),
      ),
    ).toEqual([
      ["Today", ["0d8", "0d0"]],
      ["Yesterday", ["1d23"]],
      ["Previous 7 days", ["2d23", "7d1"]],
      ["Previous 30 days", ["8d23", "30d9"]],
    ]);
  });

  it("leaves out what holds nothing", () => {
    expect(groups(at(12, 9))).toEqual([["Previous 30 days", ["12d9"]]]);
    expect(groups()).toEqual([]);
  });
});

describe("leadsTo", () => {
  const isRead = (of: InboxLine, address: string) => {
    const { pathname, search } = new URL(address, "https://dao");
    return leadsTo(of, { pathname, search });
  };

  it.each<[string, InboxLine, string, boolean]>([
    ["its quest's page", QUEST, "/quests/0xaB", true],
    ["another's page", QUEST, "/quests/0xac", false],
    ["the page of the quest an entry is for", ENTRY, "/quests/0xab", true],
    ["the inbox with it in the peek", QUEST, "/inbox?peek=quest:0xab", true],
    [
      "the inbox with an entry of its in the peek",
      QUEST,
      "/inbox?peek=entry:0xe",
      false,
    ],
    ["the inbox with no peek", QUEST, "/inbox?show=unread", false],
    ["the quests", QUEST, "/quests", false],
  ])("on %s", (_, of, address, isLed) => {
    expect(isRead(of, address)).toBe(isLed);
  });

  it("on the tab of the profile a voice is on, and on no other", () => {
    const voice = line({ kind: "voice", id: ZET, title: "" });
    expect(isRead(voice, "/profile?tab=voices&x=1")).toBe(true);
    expect(isRead(voice, "/profile?tab=history")).toBe(false);
    expect(isRead(voice, "/profile")).toBe(false);
  });

  it("on the page of who a membership is about", () => {
    const member = line({ kind: "member", id: ZET, title: "" });
    expect(isRead(member, `/members/${ZET.toUpperCase()}`)).toBe(true);
    expect(isRead(member, `/members/${MAX}`)).toBe(false);
  });
});

describe("wordsOf", () => {
  const words = {
    me: "0x1",
    nameOf: (address: string) => (address === ZET ? "zet.box" : "0xcccc…cccc"),
    questOf: (id: string) => (id === "0xab" ? "Write the guide" : undefined),
  };
  const found = (of: InboxLine) => wordsOf(of, words);

  it("has what a line is about, and the quest of an entry", () => {
    expect(found(QUEST)).toContain("Write the guide");
    expect(found(ENTRY)).toContain("A film");
    expect(found(ENTRY)).toContain("Write the guide");
  });

  it("has who it names, by name and by address", () => {
    const staked = found(
      line(
        { kind: "value", id: "0xv", title: "Open books" },
        {
          kind: "staked",
          people: [ZET, MAX],
          side: "for",
        },
      ),
    );
    expect(staked).toContain("zet.box");
    expect(staked).toContain(MAX);
    const given = found(
      line(
        { kind: "voice", id: MAX, title: "" },
        {
          kind: "given",
          from: ZET,
          questId: "0xab",
          cap: 1n,
        },
      ),
    );
    expect(given).toContain("0xcccc…cccc");
    expect(given).toContain("zet.box");
    expect(given).toContain("Write the guide");
  });

  it("does without a delegate nobody could tell", () => {
    expect(
      found({
        ...QUEST,
        news: {
          kind: "voted-for-you",
          delegates: [null],
          end: END,
          isLastDay: false,
        },
      }).trim(),
    ).toBe("Write the guide");
  });
});

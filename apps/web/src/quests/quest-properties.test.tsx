import { render, screen } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { LOCALE } from "@/lib/locale";

import { QuestProperties } from "./quest-properties";
import type { QuestItem } from "./quest-view";

/**
 * A visitor in Paris (UTC+1) sees a timestamp quest's UTC days, and an IPFS
 * quest's local days (ADR 0010).
 */

const TZ = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Paris";
});
afterAll(() => {
  process.env.TZ = TZ;
});
afterEach(() => void vi.useRealTimers());

const quest = (q: Partial<QuestItem>): QuestItem => ({
  id: `0x${"1".repeat(64)}`,
  title: "Give actionable feedback",
  description: "",
  reward: "250 USDC",
  startDate: "",
  endDate: "",
  stage: "ended",
  createdAt: "2026-12-01T00:00:00Z",
  proposer: "0x00000000000000000000000000000000000000Aa",
  ...q,
});

const day = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "short",
    timeZone,
  });

describe("QuestProperties", () => {
  it("shows a timestamp quest on its UTC days: the end second 23:59:59 UTC stays on the last day", () => {
    render(
      <QuestProperties
        proposer="zet.box"
        quest={quest({
          startDate: "2026-12-08T00:00:00.000Z",
          endDate: "2026-12-14T23:59:59.999Z",
          timeZone: "UTC",
        })}
      />,
    );
    expect(
      screen.getByText(
        `${day("2026-12-08T12:00:00Z", "UTC")} → ${day("2026-12-14T12:00:00Z", "UTC")}`,
      ),
    ).toBeTruthy();
    // in Paris local time that end is already the 15th
    expect(new Date("2026-12-14T23:59:59.999Z").getDate()).toBe(15);
  });

  it("shows an IPFS quest in local days", () => {
    const startDate = new Date(2026, 10, 30).toISOString();
    const endDate = new Date(2026, 11, 7, 0, 0, 0, -1).toISOString();
    render(
      <QuestProperties
        proposer="zet.box"
        quest={quest({ startDate, endDate })}
      />,
    );
    expect(
      screen.getByText(`${day(startDate)} → ${day(endDate)}`),
    ).toBeTruthy();
    expect(new Date(endDate).getDate()).toBe(6);
  });

  it("says when a quest starts, then when it ends, with its reward", () => {
    vi.useFakeTimers({ now: new Date("2026-12-10T12:00:00Z") });
    const dates = {
      startDate: "2026-12-12T12:00:00Z",
      endDate: "2026-12-18T12:00:00Z",
    };
    const { rerender } = render(
      <QuestProperties
        proposer="zet.box"
        quest={quest({ ...dates, stage: "upcoming" })}
      />,
    );
    expect(screen.getByText("250 USDC")).toBeTruthy();
    expect(screen.getByText("Starts in 2 days")).toBeTruthy();
    rerender(
      <QuestProperties
        proposer="zet.box"
        quest={quest({ ...dates, stage: "live" })}
      />,
    );
    expect(screen.getByText("Ends in 8 days")).toBeTruthy();
  });

  it.each([
    // in Paris it ends on January 4, at 00:59: the last of its UTC days
    ["live", "2027-01-03T12:00:00Z", "Ends today"],
    // in Paris it is December 28, 00:30, and it opens at 1 AM
    ["upcoming", "2026-12-27T23:30:00Z", "Starts today"],
  ] as const)(
    "counts to the end of a timestamp quest in UTC, to its start on the reader's clock: %s at %s",
    (stage, now, words) => {
      vi.useFakeTimers({ now: new Date(now) });
      render(
        <QuestProperties
          proposer="zet.box"
          quest={quest({
            startDate: "2026-12-28T00:00:00.000Z",
            endDate: "2027-01-03T23:59:59.999Z",
            timeZone: "UTC",
            stage,
          })}
        />,
      );
      expect(screen.getByText(words)).toBeTruthy();
    },
  );

  it("counts the local days of an IPFS quest", () => {
    // still January 2 in UTC
    vi.useFakeTimers({ now: new Date(2027, 0, 3, 0, 30) });
    const startDate = new Date(2026, 11, 28).toISOString();
    const endDate = new Date(2027, 0, 4, 0, 0, 0, -1).toISOString();
    render(
      <QuestProperties
        proposer="zet.box"
        quest={quest({ startDate, endDate, stage: "live" })}
      />,
    );
    expect(screen.getByText("Ends today")).toBeTruthy();
  });

  it("shows what a proposal gathered, who proposed it, and no reward yet", () => {
    render(
      <QuestProperties
        proposer="zet.box"
        quest={quest({
          stage: "proposed",
          support: {
            for: 188_632_936_100_410_417n,
            against: 19_644_964_912_000_000n,
            backers: 14,
            mine: "for",
          },
        })}
      />,
    );
    expect(screen.getByText("0.189 FOR, 0.0196 AGAINST")).toBeTruthy();
    expect(screen.getByText("You’re FOR")).toBeTruthy();
    expect(screen.getByText("Proposed by zet.box")).toBeTruthy();
    expect(screen.queryByText("250 USDC")).toBeNull();
  });

  it("says a proposal nobody staked on has no stake", () => {
    const none = { for: 0n, against: 0n, backers: 0, mine: null };
    render(
      <QuestProperties
        proposer="zet.box"
        quest={quest({ stage: "proposed", support: none })}
      />,
    );
    expect(screen.getByText("No stake yet")).toBeTruthy();
  });
});

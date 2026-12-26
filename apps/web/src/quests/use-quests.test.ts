import type { SubjectTriple } from "@intuition-box/core/intuition/queries";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Quests scheduled before ADR 0002 carry pinned IPFS dates `{ name: "YYYY-MM-DD" }`,
 * read by label from admin-created triples. These tests pin how they display:
 * whole days in the visitor's timezone, the end day inclusive.
 */

const ADMIN = "0xd9ef903b26ab22e7fcf113be92f9444a8a49fb18";
const OTHER_ADMIN = "0x00000000000000000000000000000000000000bb";
const STRANGER = "0x00000000000000000000000000000000000000aa";

let questSchedule: typeof import("./use-quests").questSchedule;
let questLaterDates: typeof import("./use-quests").questLaterDates;

beforeAll(async () => {
  // the lists are read from the build env when their module loads; the tests run on testnet
  vi.stubEnv("VITE_QUEST_ADMINS_TESTNET", `${ADMIN},${OTHER_ADMIN}`);
  vi.resetModules();
  ({ questSchedule, questLaterDates } = await import("./use-quests"));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

const atom = (
  label: string,
  extra: Partial<NonNullable<SubjectTriple["object"]>> = {},
) => ({
  term_id: `0x${label.length.toString(16).padStart(64, "0")}`,
  label,
  image: null,
  data: "ipfs://bafkreidate",
  type: "Thing",
  created_at: "2026-11-01T00:00:00Z",
  creator_id: ADMIN,
  ...extra,
});

const ipfsDate = (
  predicate: string,
  day: string,
  creator = ADMIN,
): SubjectTriple => ({
  term_id: `0x${"1".repeat(64)}`,
  creator_id: creator,
  created_at: "2026-11-01T00:00:00Z",
  predicate: atom(predicate),
  object: atom(day),
});

describe("questSchedule, IPFS dates (quests scheduled before ADR 0002)", () => {
  const meta = [
    ipfsDate("starts_on", "2026-11-30"),
    ipfsDate("ends_on", "2026-12-06"),
  ];
  const start = new Date(2026, 10, 30);
  const end = new Date(2026, 11, 7, 0, 0, 0, -1);

  it("starts at local midnight of the start day and ends at the last instant of the end day", () => {
    const s = questSchedule(meta, new Date(2026, 11, 2));
    expect(s.start).toEqual(start);
    expect(s.end).toEqual(end);
    expect(s.start?.toISOString()).toBe(start.toISOString());
    expect(s.end?.toISOString()).toBe(end.toISOString());
  });

  it("is upcoming before the start, live from start to end inclusive, ended after", () => {
    expect(questSchedule(meta, new Date(start.getTime() - 1)).stage).toBe(
      "upcoming",
    );
    expect(questSchedule(meta, start).stage).toBe("live");
    expect(questSchedule(meta, end).stage).toBe("live");
    expect(questSchedule(meta, new Date(end.getTime() + 1)).stage).toBe(
      "ended",
    );
  });

  it("without an end date, lasts the default seven days", () => {
    const s = questSchedule([ipfsDate("starts_on", "2026-11-30")], start);
    expect(s.end).toEqual(end);
  });

  it("ignores dates claimed by a non-admin", () => {
    const s = questSchedule(
      [
        ipfsDate("starts_on", "2026-11-30", STRANGER),
        ipfsDate("ends_on", "2026-12-06", STRANGER),
      ],
      start,
    );
    expect(s).toEqual({ stage: "proposed", start: undefined, end: undefined });
  });

  it("reads the first admin date when several exist", () => {
    const s = questSchedule(
      [
        ipfsDate("starts_on", "2026-11-30"),
        ipfsDate("starts_on", "2026-12-14"),
        ipfsDate("ends_on", "2026-12-06"),
      ],
      start,
    );
    expect(s.start).toEqual(start);
  });

  it("shows a quest with no start date, or an unreadable one, as a proposal", () => {
    expect(questSchedule([], start).stage).toBe("proposed");
    expect(questSchedule(null, start).stage).toBe("proposed");
    expect(
      questSchedule([ipfsDate("starts_on", "next monday")], start).stage,
    ).toBe("proposed");
  });
});

describe("questSchedule, timestamp atoms (ADR 0002)", () => {
  const stamp = (predicate: string, seconds: number): SubjectTriple => ({
    term_id: `0x${"2".repeat(64)}`,
    creator_id: STRANGER,
    created_at: "2026-11-01T00:00:00Z",
    predicate: atom(predicate),
    object: atom(String(seconds), {
      data: String(seconds),
      type: "TextObject",
    }),
    positions: [
      {
        account_id: "0xD9EF903B26Ab22e7FCf113bE92f9444a8A49FB18",
        shares: "990000000000000",
        curve_id: "1",
      },
    ],
  });

  it("reads the UTC instants an admin holds shares on", () => {
    const meta = [stamp("starts_on", 1796688000), stamp("ends_on", 1797292799)];
    const s = questSchedule(meta, new Date("2026-12-10T12:00:00Z"));
    expect(s.stage).toBe("live");
    expect(s.start?.toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(s.end?.toISOString()).toBe("2026-12-14T23:59:59.999Z");
  });
});

describe("questLaterDates: another admin's later dates, for the admin whose own they hide (ADR 0075)", () => {
  /** A timestamp date, held by an account. */
  const held = (seconds: string, account: string): SubjectTriple => ({
    term_id: `0x${"2".repeat(64)}`,
    creator_id: account,
    created_at: "2026-11-01T00:00:00Z",
    predicate: atom("starts_on"),
    object: atom(seconds, { data: seconds }),
    positions: [{ account_id: account, curve_id: "1", shares: "1" }],
  });
  const meta = [held("1798416000", ADMIN), held("1799020800", OTHER_ADMIN)];

  it("tells the admin who holds the earlier date", () => {
    expect(questLaterDates(meta, ADMIN)).toEqual([
      expect.objectContaining({ hasLaterStart: true, hasLaterEnd: false }),
    ]);
  });

  it("tells nobody else", () => {
    for (const account of [OTHER_ADMIN, STRANGER, undefined])
      expect(questLaterDates(meta, account), account).toEqual([]);
  });
});

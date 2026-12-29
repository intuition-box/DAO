import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useDatedQuests, useEndedQuests } from "./use-quests";

const ADMIN = vi.hoisted(() => "0x868fE5943fc9F1f515b72601951eFA20B693Daf0");
vi.mock("@/lib/constants", async (original) => ({
  ...(await original<object>()),
  questAdmins: () => [ADMIN.toLowerCase()],
}));
vi.mock("@/intuition/multivault", () => ({ useCurveId: () => "1" }));
vi.mock("@/lib/use-now", () => ({
  useNow: () => Date.parse("2026-12-23T12:00:00Z"),
}));

/** The claims the graph holds, one per quest unless it was claimed twice. */
const graph = vi.hoisted(() => ({ triples: [] as unknown[] }));
vi.mock("@/intuition/use-intuition-query", () => ({
  useIntuitionQuery: () => ({ data: { triples: graph.triples } }),
}));

const seconds = (iso: string) => String(Date.parse(iso) / 1000);
const quest = (id: string, label: string, [start, end]: string[] = []) => ({
  subject: {
    term_id: id,
    label,
    as_subject_triples: start
      ? [
          ["starts_on", `${start}T00:00:00Z`],
          ["ends_on", `${end}T23:59:59Z`],
        ].map(([predicate, at]) => ({
          creator_id: ADMIN,
          predicate: { label: predicate },
          object: { label: "json object", data: seconds(at) },
          positions: [{ account_id: ADMIN, shares: "1" }],
        }))
      : [],
  },
});

describe("useEndedQuests", () => {
  it("keeps the quests whose last day is over, each once", () => {
    graph.triples = [
      quest("0xproposal", "Fix a bug"),
      quest("0xlive", "Write a guide", ["2026-12-21", "2026-12-27"]),
      quest("0xended", "Ship a video", ["2026-12-06", "2026-12-13"]),
      quest("0xended", "Ship a video", ["2026-12-06", "2026-12-13"]),
      quest("0xunnamed", "", ["2026-11-30", "2026-12-05"]),
    ];
    const { result } = renderHook(() => useEndedQuests());
    expect(result.current).toEqual([
      {
        id: "0xended",
        title: "Ship a video",
        // its last instant (ADR 0010)
        end: new Date("2026-12-13T23:59:59.999Z"),
      },
      {
        id: "0xunnamed",
        title: "Unnamed quest",
        end: new Date("2026-12-05T23:59:59.999Z"),
      },
    ]);
  });
});

describe("useDatedQuests", () => {
  it("knows the reward an admin gave a quest, and nobody else’s word for one", () => {
    const reward = (amount: string, creator_id: string) => ({
      creator_id,
      predicate: { label: "total cash prize" },
      object: { label: amount },
    });
    const { subject } = quest("0xlive", "Write a guide", [
      "2026-12-21",
      "2026-12-27",
    ]);
    const triples = subject.as_subject_triples;
    const read = (...rewards: object[]) => {
      graph.triples = [
        {
          subject: { ...subject, as_subject_triples: [...triples, ...rewards] },
        },
      ];
      return renderHook(() => useDatedQuests()).result.current.quests[0].reward;
    };
    const stranger = "0x00000000000000000000000000000000000000aa";
    expect(read()).toBeUndefined();
    expect(read(reward("9 ETH", stranger))).toBeUndefined();
    expect(read(reward("9 ETH", stranger), reward("250 USDC", ADMIN))).toBe(
      "250 USDC",
    );
  });
});

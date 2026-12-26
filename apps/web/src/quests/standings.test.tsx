import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useQuestStandings } from "./standings";

const queries = vi.hoisted(() => [] as string[]);

vi.mock(
  "wagmi",
  async () => (await import("@/test/delegation-harness")).wagmiMock,
);
vi.mock("@/intuition/multivault", () => ({
  useCurveId: () => "1",
}));
vi.mock("@intuition-box/core/intuition/graphql", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@intuition-box/core/intuition/graphql")
    >();
  return {
    ...actual,
    gqlRequest: async (query: string) => {
      queries.push(query);
      return { triples: [] };
    },
    gqlSubscribe: (
      query: string,
      _variables: unknown,
      sink: { next: (d: unknown) => void },
    ) => {
      queries.push(query);
      sink.next({ triples: [] });
      return () => {};
    },
  };
});

beforeEach(() => {
  queries.length = 0;
});

describe("useQuestStandings: filters zero-share positions to match quest resolution", () => {
  it("requests only positions and counter_positions with shares > 0", async () => {
    renderHook(() => useQuestStandings("0xquest"), { wrapper: wrapper() });
    await waitFor(() =>
      expect(queries.some((q) => q.includes("ClaimStandings"))).toBe(true),
    );
    const standingsQuery = queries.find((q) => q.includes("ClaimStandings"))!;
    const matches = standingsQuery.match(/shares:\s*\{\s*_gt:\s*"0"\s*\}/g);
    expect(matches).toHaveLength(2);
  });
});

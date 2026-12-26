import type { ReactNode } from "react";

import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { newQueryClient } from "@/test/delegation-harness";

import { useCarriedVoices } from "./use-carried-voices";
import { useDelegationGraph } from "./use-delegation-graph";

const published = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
vi.mock("./use-delegation-env", () => ({
  DELEGATION_KEY: ["delegation"],
  DELEGATION_QUERY: { retry: false },
  indexerRequest: async () => ({ atoms: [] }),
  useDelegationEnv: () => ({
    wallet: "0x1",
    client: {},
    deployment: { kind: "deployed" },
    published,
  }),
}));
vi.mock("@intuition-box/core/delegation/published-delegations", () => ({
  delegationLinksThroughManager: async () => [],
}));
vi.mock("@intuition-box/core/delegation/carried-voices", () => ({
  readCarriedVoicesThroughManager: async () => [],
}));

const FOUND = { kind: "found", ctx: { config: { collectionId: "0xA11" } } };
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
beforeEach(() => {
  client = newQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  published.mockReset();
});

describe.each([
  ["the delegations", useDelegationGraph],
  ["the voices one carries", useCarriedVoices],
])("What is read of %s", (_, useRead) => {
  it("stays when it is read again in vain, with no error", async () => {
    published.mockResolvedValueOnce(FOUND);
    const { result } = renderHook(() => useRead(), { wrapper });
    await waitFor(() => expect(result.current.data?.kind).toBe("found"));
    published.mockRejectedValue(new Error("429"));
    await act(() => client.invalidateQueries());
    const [read] = client.getQueryCache().getAll();
    expect(read.state.status).toBe("error");
    // the part of the page that reads it is told in a task of its own
    await act(() => new Promise((told) => setTimeout(told, 20)));
    expect(result.current.data?.kind).toBe("found");
    expect(result.current.error).toBeNull();
  });

  it("is an error when it can't be read at all", async () => {
    published.mockRejectedValue(new Error("429"));
    const { result } = renderHook(() => useRead(), { wrapper });
    await waitFor(() => expect(result.current.error?.message).toBe("429"));
  });
});

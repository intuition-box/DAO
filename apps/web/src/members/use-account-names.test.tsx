import type { ReactNode } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { getAddress } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAccountNames } from "./use-account-names";

const [ZET, ANA, BOB] = ["a", "b", "c"].map((c) =>
  getAddress(`0x${c.repeat(40)}`),
);
const NAMES: Record<string, string> = { [ZET]: "zet.box", [ANA]: "ana.eth" };
const IMAGES: Record<string, string | null> = {
  [ZET]: "https://cdn.example/zet.png",
  [ANA]: null,
  [BOB]: "javascript:alert(1)",
};

const asked = vi.fn<(ids: string[]) => void>();
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  gqlRequest: (_query: string, { ids }: { ids: string[] }) => {
    asked(ids);
    return Promise.resolve({
      accounts: ids.map((id) => ({
        id,
        label: NAMES[id] ?? null,
        image: IMAGES[id] ?? null,
      })),
    });
  },
}));

let client: QueryClient;
const read = (addresses: string[]) =>
  renderHook(() => useAccountNames(addresses), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  }).result;

beforeEach(() => {
  client = new QueryClient();
  asked.mockClear();
});

describe("useAccountNames", () => {
  it("takes one account's name from the list that read it", async () => {
    const all = read([ZET, ANA]);
    await waitFor(() => expect(all.current.nameOf(ZET)).toBe("zet.box"));
    const one = read([ANA]);
    expect(one.current.isLoading).toBe(false);
    expect(one.current.nameOf(ANA)).toBe("ana.eth");
    expect(asked).toHaveBeenCalledOnce();
  });

  it("asks for an account the list didn't have, and shows its short address when it has no name", async () => {
    const all = read([ZET, ANA]);
    await waitFor(() => expect(all.current.isLoading).toBe(false));
    const other = read([BOB]);
    expect(other.current.isLoading).toBe(true);
    await waitFor(() => expect(other.current.isLoading).toBe(false));
    expect(asked).toHaveBeenLastCalledWith([BOB]);
    expect(other.current.hasName(BOB)).toBe(false);
    expect(other.current.nameOf(BOB)).toMatch(/^0x/);
  });

  it("gives the profile image configured for an account, and nothing for none or a non-web link", async () => {
    const all = read([ZET, ANA, BOB]);
    await waitFor(() =>
      expect(all.current.imageOf(ZET)).toBe("https://cdn.example/zet.png"),
    );
    expect(all.current.imageOf(ANA)).toBeNull();
    expect(all.current.imageOf(BOB)).toBeNull();
  });

  it("keeps the names it knows while someone new's is read", async () => {
    const { result, rerender } = renderHook(({ who }) => useAccountNames(who), {
      initialProps: { who: [ZET] },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.nameOf(ZET)).toBe("zet.box"));
    rerender({ who: [ZET, ANA] });
    expect(result.current.nameOf(ZET)).toBe("zet.box");
    expect(result.current.hasName(ANA)).toBe(false);
    await waitFor(() => expect(result.current.nameOf(ANA)).toBe("ana.eth"));
  });
});

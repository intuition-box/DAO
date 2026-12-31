import type { ReactNode } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { getAddress } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ipfsToGatewayUrl } from "@/quests/use-quests";

import { useAccountNames } from "./use-account-names";

const [ZET, ANA, BOB, UNSAFE] = ["a", "b", "c", "d"].map((c) =>
  getAddress(`0x${c.repeat(40)}`),
);
const ENS = "https://metadata.ens.domains/mainnet/avatar/zet.box";
const CID = "bafkreickjo5zyuwo2dpw577m3zxltrathhhovuiiglzunceul2uhzwc6yy";
const TNS = `https://chocolate-sympathetic-beaver-889.mypinata.cloud/ipfs/${CID}`;
const GATEWAY = ipfsToGatewayUrl(`ipfs://${CID}`);
const NAMES: Record<string, string> = { [ZET]: "zet.box", [ANA]: "ana.eth" };
const ACCOUNTS: Record<
  string,
  { image: string | null; cached_image: { safe: boolean | null } | null }
> = {
  [ZET]: { image: ENS, cached_image: { safe: true } },
  [ANA]: { image: TNS, cached_image: null },
  [BOB]: { image: "javascript:alert(1)", cached_image: null },
  [UNSAFE]: { image: ENS, cached_image: { safe: false } },
};

const asked = vi.fn<(ids: string[]) => void>();
const queries: string[] = [];
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  gqlRequest: (query: string, { ids }: { ids: string[] }) => {
    asked(ids);
    queries.push(query);
    return Promise.resolve({
      accounts: ids.map((id) => ({
        id,
        label: NAMES[id] ?? null,
        ...(ACCOUNTS[id] ?? { image: null, cached_image: null }),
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
  queries.length = 0;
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

  it("gives the safe picture from a known place, and nothing for an unknown or unsafe one", async () => {
    const all = read([ZET, ANA, BOB, UNSAFE]);
    await waitFor(() => expect(all.current.imageOf(ZET)).toBe(ENS));
    expect(all.current.imageOf(ANA)).toBe(GATEWAY);
    expect(all.current.imageOf(BOB)).toBeNull();
    expect(all.current.imageOf(UNSAFE)).toBeNull();
    expect(queries.at(-1)).toContain("cached_image");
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

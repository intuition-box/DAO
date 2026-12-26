import { deriveDelegationAccount } from "@intuition-box/core/delegation/delegation-account";
import { MANAGER_VERSIONS } from "@intuition-box/core/delegation/manager-attribution";
import {
  CHAIN,
  DELEGATE,
  net,
  OWNER,
  redeemedDelegationLog,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { renderHook, waitFor } from "@testing-library/react";
import type { Address, Hex } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useManagers, useRedemptions } from "./use-redeemers";

vi.mock(
  "wagmi",
  async () => (await import("@/test/delegation-harness")).wagmiMock,
);
vi.mock(
  "@intuition-box/core/delegation/rpc-client",
  async () => (await import("@/test/delegation-harness")).rpcClientMock,
);
vi.mock(
  "wagmi/actions",
  async () => (await import("@/test/delegation-harness")).wagmiActionsMock,
);
vi.mock(
  "@/intuition/multivault",
  async () => (await import("@/test/delegation-harness")).multivaultMock,
);
vi.mock(
  "@intuition-box/core/intuition/graphql",
  async () => (await import("@/test/delegation-harness")).graphqlMock,
);

const TX: Hex = `0x${"ab".repeat(32)}`;
const TX2: Hex = `0x${"cd".repeat(32)}`;
const VA: Address = "0x2c2fD7d0292f0f51138621dF21C2B0ED02743197";

beforeEach(() => resetNet(OWNER.address));

describe("useRedemptions: canonical RedeemedDelegation logs for the feed (ADR 0020, ADR 0047)", () => {
  it("reads each transaction’s canonical RedeemedDelegation logs, and keeps the feed working for one it cannot read", async () => {
    const delegateDa = (await deriveDelegationAccount(CHAIN, DELEGATE.address))
      .address;
    net.txLogs[TX] = [redeemedDelegationLog(VA, delegateDa)];
    const { result } = renderHook(() => useRedemptions([TX, TX2]), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(net.receiptReads.sort()).toEqual([TX, TX2]));
    await waitFor(() =>
      expect(result.current).toEqual({
        [TX]: [{ txHash: TX, rootDelegator: VA, redeemer: delegateDa }],
      }),
    );
  });

  it("reads a hash once: a poll that brings the same hashes adds no read", async () => {
    const delegateDa = (await deriveDelegationAccount(CHAIN, DELEGATE.address))
      .address;
    net.txLogs[TX] = [redeemedDelegationLog(VA, delegateDa)];
    const { result, rerender } = renderHook(
      ({ hashes }) => useRedemptions(hashes),
      { wrapper: wrapper(), initialProps: { hashes: [TX] } },
    );
    await waitFor(() =>
      expect(result.current).toEqual({
        [TX]: [{ txHash: TX, rootDelegator: VA, redeemer: delegateDa }],
      }),
    );
    rerender({ hashes: [TX] });
    expect(net.receiptReads).toEqual([TX]);
  });

  it("reads nothing without a voting-account transaction", () => {
    renderHook(() => useRedemptions([]), { wrapper: wrapper() });
    expect(net.receiptReads).toEqual([]);
  });
});

describe("useManagers: derives DAs v1..MANAGER_VERSIONS for candidate wallets", () => {
  it("derives each wallet’s delegation accounts without any network read", async () => {
    const { result } = renderHook(() => useManagers([OWNER.address]), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current).toHaveLength(MANAGER_VERSIONS));
    const expectedV1 = (await deriveDelegationAccount(CHAIN, OWNER.address, 1))
      .address;
    expect(result.current[0]).toEqual({
      wallet: OWNER.address,
      manager: expectedV1,
    });
  });

  it("keeps previously derived managers while a new wallet set resolves so live updates do not flash empty", async () => {
    const { result, rerender } = renderHook(
      ({ wallets }) => useManagers(wallets),
      { wrapper: wrapper(), initialProps: { wallets: [OWNER.address] } },
    );
    await waitFor(() => expect(result.current).toHaveLength(MANAGER_VERSIONS));
    rerender({ wallets: [OWNER.address, DELEGATE.address] });
    // immediately after the key changes, previous managers stay available (no [] flash)
    expect(result.current.length).toBeGreaterThanOrEqual(MANAGER_VERSIONS);
    await waitFor(() =>
      expect(result.current).toHaveLength(MANAGER_VERSIONS * 2),
    );
  });
});

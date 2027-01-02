import {
  fakeClient,
  net,
  OWNER,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { renderHook } from "@testing-library/react";
import { encodeAbiParameters, isAddressEqual, type Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useDelegationEnv } from "./use-delegation-env";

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

beforeEach(() => resetNet(OWNER.address));
afterEach(() => vi.restoreAllMocks());

/** Arbitrum's NodeInterface, which the node itself answers. */
const NODE_INTERFACE: Address = "0x00000000000000000000000000000000000000C8";

/** A node that estimates `gas` for posting a transaction's data, and passes every other call. */
function nodeThatPosts(gas: bigint) {
  return vi.spyOn(fakeClient, "call").mockImplementation(async (asked) => ({
    data:
      asked.to && isAddressEqual(asked.to, NODE_INTERFACE)
        ? encodeAbiParameters(
            [{ type: "uint64" }, { type: "uint256" }, { type: "uint256" }],
            [gas, 10_000_000n, 4_869_931n],
          )
        : "0x",
  }));
}

describe("useDelegationEnv's send", () => {
  it("adds what the node takes for posting the data to a gas the app sets (ADR 0202)", async () => {
    nodeThatPosts(9_625n);
    const { result } = renderHook(() => useDelegationEnv(), {
      wrapper: wrapper(),
    });

    await result.current.send({
      to: OWNER.address,
      data: "0x1234",
      value: 0n,
      gas: 1_010_000n,
    });

    // 9,625 and a tenth, rounded up
    expect(net.sent[0].gas).toBe(1_010_000n + 10_588n);
  });

  it("leaves the gas to the wallet when the app sets none: its estimate counts the posting", async () => {
    const call = nodeThatPosts(9_625n);
    const { result } = renderHook(() => useDelegationEnv(), {
      wrapper: wrapper(),
    });

    await result.current.send({ to: OWNER.address, data: "0x1234", value: 0n });

    expect(net.sent[0].gas).toBeUndefined();
    expect(
      call.mock.calls.filter(
        ([asked]) => asked.to && isAddressEqual(asked.to, NODE_INTERFACE),
      ),
    ).toEqual([]);
  });

  it("names the sent transaction when its receipt can't be read", async () => {
    vi.spyOn(fakeClient, "waitForTransactionReceipt").mockRejectedValue(
      new Error("The network is busy. Please try again later."),
    );
    let sent = "";
    const { result } = renderHook(() => useDelegationEnv(), {
      wrapper: wrapper(),
    });
    const error = await result.current
      .send(
        { to: OWNER.address, data: "0x", value: 0n },
        { submitted: (hash) => (sent = hash) },
      )
      .catch((e: Error) => e);
    expect(sent).toMatch(/^0x/);
    expect(error).toMatchObject({
      message: expect.stringContaining(`Sent as ${sent},`),
    });
  });
});

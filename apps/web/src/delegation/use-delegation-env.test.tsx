import {
  fakeClient,
  OWNER,
  resetNet,
} from "@intuition-box/core/test/fake-network";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

describe("useDelegationEnv's send", () => {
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

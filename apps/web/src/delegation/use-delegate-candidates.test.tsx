import type { ReactNode } from "react";

import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { getAddress } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { newQueryClient } from "@/test/delegation-harness";

import { useDelegateCandidates } from "./use-delegate-candidates";

const [ZET, ANA] = ["a", "b"].map((c) => getAddress(`0x${c.repeat(40)}`));

const votes = vi.hoisted(() => vi.fn<() => Promise<object[]>>());
vi.mock("@intuition-box/core/delegation/participation", async (original) => ({
  ...(await original<object>()),
  participationSuggestions: votes,
}));
vi.mock("@intuition-box/core/delegation/atlas-signals", async (original) => ({
  ...(await original<object>()),
  readAtlasAccounts: async () => [
    { account: ZET, label: "zet.box", attestations: 4 },
    { account: ANA, label: "ana.eth", attestations: 1 },
  ],
}));
const deployment = vi.hoisted(() => ({
  now: {
    kind: "deployed",
    config: { bestOfId: "0x1", collectionId: "0x2" },
  } as object,
}));
vi.mock("./use-delegation-env", () => ({
  DELEGATION_KEY: ["delegation"],
  indexerRequest: async () => ({}),
  useDelegationEnv: () => ({ deployment: deployment.now }),
}));
vi.mock("@/quests/standings", () => ({
  useQuestMembers: () => ({ members: [ZET], isLoading: false, error: null }),
}));

const read = () => {
  const client = newQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  return renderHook(() => useDelegateCandidates(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  }).result;
};
const known = ({ current }: ReturnType<typeof read>) =>
  current.candidates.map(({ account, member, quests }) => [
    account,
    member,
    quests,
  ]);

beforeEach(() => {
  votes.mockReset();
});

describe("Whom one may delegate to", () => {
  it("are known by the quests they voted on once the votes are read, none too", async () => {
    votes.mockResolvedValue([{ account: ZET, label: "zet.box", quests: 7 }]);
    const people = read();
    await waitFor(() => expect(people.current.hasVotes).toBe(true));
    await waitFor(() =>
      expect(known(people)).toEqual([
        [ZET, true, 7],
        [ANA, false, 0],
      ]),
    );
    expect(people.current.votesError).toBeNull();
  });

  it("are listed when the votes can't be read, with nothing said of who voted", async () => {
    votes.mockRejectedValue(new Error("429"));
    const people = read();
    await waitFor(() => expect(people.current.votesError).toBeTruthy());
    await waitFor(() =>
      expect(known(people)).toEqual([
        [ZET, true, undefined],
        [ANA, false, undefined],
      ]),
    );
    expect(people.current.hasVotes).toBe(false);
  });

  it("aren't said to have never voted where the votes aren't read at all", async () => {
    deployment.now = { kind: "not-deployed" };
    const people = read();
    await waitFor(() => expect(known(people)).toHaveLength(2));
    expect(known(people).map(([, , quests]) => quests)).toEqual([
      undefined,
      undefined,
    ]);
    expect(people.current.isLoading).toBe(false);
  });
});

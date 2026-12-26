import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";

import { net, resetNet } from "@intuition-box/core/test/fake-network";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EndedQuest } from "@/quests/use-quests";
import { wrapper } from "@/test/delegation-harness";

import { ActivityPage } from "./activity-page";
import { HistoryTab } from "./history-tab";
import { LatestActivity } from "./latest-activity";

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
vi.mock("@/lib/use-auth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/quests/use-quest-outcome", () => ({
  useQuestAtClose: () => ({ closed: null, isLoading: false }),
}));
/** Read on another page, before the indexer stopped answering. */
const QUEST = vi.hoisted((): EndedQuest => ({
  id: "0xquest",
  title: "Ship a video",
  end: new Date("2026-12-20T12:00:00Z"),
}));
vi.mock("@/quests/use-quests", async (original) => ({
  ...(await original<object>()),
  useEndedQuests: () => [QUEST],
}));
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  gqlRequest: async () => {
    throw new Error("429 Too Many Requests");
  },
  toLiveSubscriptions: () => [],
  gqlSubscribe: (
    _query: string,
    _variables: unknown,
    sink: { error: (e: unknown) => void },
  ) => {
    sink.error(new Error("the socket closed"));
    return () => {};
  },
}));

const ME = "0xCd62c554bdEF0501158Bd6513e0654cd3cc8ae88";
const open = (part: () => ReactElement, at: string) => {
  const Wrapper = wrapper();
  render(
    <MemoryRouter initialEntries={[at]}>
      <Wrapper>{part()}</Wrapper>
    </MemoryRouter>,
  );
};

beforeEach(() => {
  resetNet(undefined);
  net.txSenders = {};
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("an activity that can't be read", () => {
  it.each([
    ["the page, though a quest ended", () => <ActivityPage />, "/activity"],
    ["the page, searched", () => <ActivityPage />, "/activity?q=zet"],
    [
      "the History, searched",
      () => <HistoryTab account={ME} />,
      "/profile?q=zet",
    ],
    [
      "the page of a quest that ended",
      () => <LatestActivity questId={QUEST.id} ended={[QUEST]} />,
      "/quests/0xquest",
    ],
  ])("says so on %s, and nothing else", async (_, part, at) => {
    open(part, at);
    expect(await screen.findByText("Offline")).toBeTruthy();
    expect(screen.getByText(/^Activity is unavailable right now/)).toBeTruthy();
    expect(document.querySelector("[data-view-item]")).toBeNull();
    expect(screen.queryByText("Nothing matches")).toBeNull();
  });
});

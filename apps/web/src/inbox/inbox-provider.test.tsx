import { useEffect } from "react";
import { MemoryRouter, useNavigate } from "react-router";

import type { InboxLine } from "@intuition-box/core/dao/inbox";
import type { InboxReads } from "@intuition-box/core/dao/inbox-reads";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePeekedPage } from "@/components/peeked-page-context";
import { newQueryClient } from "@/test/delegation-harness";

import { useInbox } from "./inbox-context";
import { InboxProvider } from "./inbox-provider";

const address = (byte: string) => `0x${byte.repeat(20)}`;
const ZET = address("bb");
const MAX = address("cc");
const COLLECTION = `0x${"ae".repeat(32)}`;
const NOW = new Date("2026-12-23T12:00:00Z");
const day = (n: number) => new Date(Date.UTC(2026, 11, n));

const wallet = vi.hoisted(() => ({ now: undefined as string | undefined }));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ address: wallet.now }),
}));
const quests = vi.hoisted(() => ({
  asked: [] as unknown[],
  error: null as Error | null,
}));
vi.mock("@/quests/use-quests", () => ({
  useDatedQuests: (options: object) => {
    quests.asked.push(options);
    const { error } = quests;
    return { quests: error ? [] : QUESTS, isLoading: false, error };
  },
}));
const delegation = vi.hoisted(() => ({
  deployment: {} as object,
  carried: undefined as object | undefined,
}));
vi.mock("@/delegation/use-delegation-env", () => ({
  DELEGATION_CHAIN_ID: 13579,
  indexerRequest: () => {},
  useDelegationEnv: () => ({
    client: "the chain",
    deployment: delegation.deployment,
  }),
}));
vi.mock("@/delegation/use-carried-voices", () => ({
  useCarriedVoices: () => ({ data: delegation.carried }),
}));
vi.mock("@/intuition/multivault", () => ({ useCurveId: () => "1" }));
vi.mock("@/activity/use-item-claims", () => ({
  itemClaimsQuery: () => ({ queryKey: ["claims"], queryFn: async () => [] }),
}));
const read = vi.hoisted(() =>
  vi.fn<(wallet: string, source: object) => Promise<unknown>>(),
);
vi.mock("@intuition-box/core/dao/inbox-reads", () => ({ readInbox: read }));

const QUESTS = [
  {
    id: "0xq",
    title: "Write the guide",
    claimId: "claim",
    proposer: ZET,
    proposedAt: day(1),
    start: day(21),
    end: day(28),
    hasWindow: true,
    scheduled: null,
  },
];
const READS: InboxReads = {
  held: [{ claimId: "claim", side: "for", since: day(20) }],
  stakes: [],
  approvals: [],
  casts: [],
};

let go: (to: string) => void;
/** What a peek does as it opens on a page, and closes. */
let peek: (href: string) => void;
let told: readonly InboxLine[] | undefined;
function Probe() {
  const { lines, unread, error } = useInbox();
  const navigate = useNavigate();
  const tellPage = usePeekedPage();
  useEffect(() => {
    go = (to) => void navigate(to);
    peek = tellPage;
    told = lines;
  }, [navigate, tellPage, lines]);
  return (
    <p>
      {error?.message ?? lines?.map((l) => l.id).join(" ") ?? "reading"} |{" "}
      {unread} unread
    </p>
  );
}
const open = (path = "/values") =>
  render(
    <QueryClientProvider client={newQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <InboxProvider>
          <Probe />
        </InboxProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const shown = () => screen.getByText(/unread/).textContent;

let count = 0;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.clearAllMocks();
  quests.asked = [];
  quests.error = null;
  read.mockResolvedValue(READS);
  delegation.deployment = { kind: "not-deployed" };
  delegation.carried = undefined;
  // the page remembers what each wallet read
  count += 1;
  wallet.now = `0x${count.toString(16).padStart(40, "0")}`;
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("InboxProvider", () => {
  it("lets the page ask for what it shows first, then reads the inbox", async () => {
    open();
    await pass(1000);
    expect(read).not.toHaveBeenCalled();
    expect(quests.asked.at(-1)).toEqual({ enabled: false, live: false });
    await pass(1000);
    await pass(100);
    expect(shown()).toBe("quest:0xq | 1 unread");
    expect(read.mock.calls[0][0]).toBe(wallet.now);
  });

  it("reads it at once on its own page, and never without a wallet", async () => {
    const { unmount } = open("/inbox");
    await pass(100);
    expect(shown()).toBe("quest:0xq | 1 unread");
    unmount();
    read.mockClear();
    wallet.now = undefined;
    open("/inbox");
    await pass(5000);
    expect(read).not.toHaveBeenCalled();
    expect(shown()).toBe("reading | 0 unread");
  });

  it("takes a line for read on the page it leads to, however one got there", async () => {
    open("/inbox");
    await pass(100);
    act(() => go("/quests/another"));
    expect(shown()).toBe("quest:0xq | 1 unread");
    act(() => go("/quests/0xQ"));
    await pass(100);
    expect(shown()).toBe("quest:0xq | 0 unread");
  });

  it("takes it for read in a peek of its own", async () => {
    open("/inbox?peek=quest:another");
    await pass(100);
    // the page in it is not the line's: the address says which one it is about
    act(() => peek("/quests/0xq"));
    expect(shown()).toBe("quest:0xq | 1 unread");
    act(() => go("/inbox?peek=quest:0xq"));
    await pass(100);
    expect(shown()).toBe("quest:0xq | 0 unread");
  });

  it.each(["/quests?peek=0xq", "/activity?peek=end:0xq"])(
    "takes it for read once a peek shows its page, beside any list, at %s",
    async (address) => {
      open("/inbox");
      await pass(100);
      act(() => go(address));
      act(() => peek("/quests/another"));
      expect(shown()).toBe("quest:0xq | 1 unread");
      act(() => peek("/quests/0xQ#results"));
      await pass(100);
      expect(shown()).toBe("quest:0xq | 0 unread");
    },
  );

  it("doesn't say that nothing is new when the quests can't be read", async () => {
    quests.error = new Error("the quests are down");
    open("/inbox");
    await pass(100);
    expect(shown()).toBe("the quests are down | 0 unread");
  });

  it("tells of the voices only where delegates vote, and of whoever passed them on", async () => {
    const { unmount } = open("/inbox");
    await pass(100);
    expect(read.mock.calls[0][1]).toMatchObject({ chain: null });
    unmount();
    delegation.deployment = {
      kind: "deployed",
      config: { collectionId: COLLECTION },
    };
    delegation.carried = {
      kind: "found",
      voices: [
        {
          owner: ZET,
          chain: [ZET, MAX, wallet.now],
          domainId: COLLECTION.toUpperCase().replace("0X", "0x"),
          cap: 5n,
          publishedAt: "2026-12-22T00:00:00Z",
        },
      ],
    };
    open("/inbox");
    await pass(100);
    expect(read.mock.calls.at(-1)?.[1]).toMatchObject({
      chain: { id: 13579, client: "the chain" },
    });
    // the voice opens a window on the quest, not yet open on its third day
    expect(shown()).toBe(`voice:${ZET} quest:0xq | 2 unread`);
    expect(told?.[0].news).toEqual({
      kind: "given",
      from: MAX,
      questId: null,
      cap: 5n,
    });
    act(() => go("/profile?tab=history"));
    expect(shown()).toContain("2 unread");
    act(() => go("/profile?tab=voices"));
    await pass(100);
    expect(shown()).toContain("1 unread");
  });

  it("says why there is nothing when it can't be read", async () => {
    read.mockRejectedValue(new Error("the indexer is down"));
    open("/inbox");
    await pass(100);
    expect(shown()).toBe("the indexer is down | 0 unread");
  });

  it("follows the clock: a quest's end comes by itself", async () => {
    vi.setSystemTime(new Date("2026-12-27T23:59:00Z"));
    open("/inbox");
    await pass(100);
    act(() => go("/quests/0xq"));
    act(() => go("/values"));
    await pass(100);
    expect(shown()).toBe("quest:0xq | 0 unread");
    await pass(61_000);
    expect(shown()).toBe("quest:0xq | 1 unread");
  });
});

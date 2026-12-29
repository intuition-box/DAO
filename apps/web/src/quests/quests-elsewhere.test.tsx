import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";

import {
  INTUITION_NETWORKS,
  NETWORK_COOKIE,
  networkFromCookies,
  setNetworkResolver,
  type NetworkKey,
} from "@intuition-box/core/intuition/network";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PeekContext } from "@/components/peek-context";
import { WeekTile } from "@/home/dao-tiles";

import { QuestPage } from "./quest-page";
import { QuestsPage } from "./quests-page";
import { SubmitEntry } from "./submit-entry";

const ADMIN = "0x00000000000000000000000000000000000000aa";
const STRANGER = "0x00000000000000000000000000000000000000bb";
vi.mock("@/lib/constants", async (original) => ({
  ...(await original<object>()),
  QUEST_ADMINS: ["0x00000000000000000000000000000000000000aa"],
}));

/** What each network's indexer holds, or that it fails or never answers. */
type Indexer = object[] | Promise<object[]> | "fails" | "hangs" | "no data";
let has: Record<NetworkKey, Indexer>;
/** The reads each network was asked for, by URL. */
const asked = vi.fn<(url: string) => void>();
const { mainnet, testnet } = INTUITION_NETWORKS;
vi.mock("@intuition-box/core/intuition/graphql", async () => {
  const { INTUITION } = await import("@intuition-box/core/intuition/network");
  return {
    gqlRequest: async (
      _query: string,
      variables: { termId?: string },
      url = INTUITION.graphqlUrl,
    ) => {
      asked(url);
      const holds =
        await has[url === mainnet.graphqlUrl ? "mainnet" : "testnet"];
      if (holds === "hangs") return new Promise(() => {});
      if (holds === "no data") return undefined;
      if (holds === "fails") throw new Error("offline");
      return "termId" in variables ? { atom: null } : { triples: holds };
    },
    gqlSubscribe: () => () => {},
    toLiveSubscriptions: () => [],
  };
});
vi.mock("@/intuition/multivault", () => ({ useCurveId: () => "1" }));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: () => "zet.box" }),
}));
vi.mock("./ontology", async (original) => ({
  ...(await original<object>()),
  useQuestWrites: () => ({}),
}));
// the form itself, shown once a quest is live here, needs the composer around it
vi.mock("@/components/composer-form", () => ({ ComposerForm: () => null }));
// the staking on the proposals reads the same indexer, and is tested where it lives
vi.mock("./use-quest-support", () => ({
  PROPOSAL_CLAIM: {},
  useQuestSupport: () => ({ supportOf: () => undefined, claims: undefined }),
}));

const ID = `0x${"a9".repeat(32)}`;
const OLD = `0x${"1c".repeat(32)}`;
const TITLE = "Give actionable feedback";
const DAY = 24 * 60 * 60;

/** A quest's claim, with the dates `holder` holds, in days from now. */
const quest = (
  id: string,
  label: string,
  days?: [number, number],
  holder = ADMIN,
) => {
  const date = (predicate: string, inDays: number) => ({
    creator_id: holder,
    created_at: "2026-12-15T09:15:54Z",
    predicate: { label: predicate },
    object: {
      label: "json object",
      data: String(Math.floor(Date.now() / 1000) + inDays * DAY),
    },
    positions: [{ account_id: holder, curve_id: "1", shares: "1" }],
  });
  return {
    term_id: `claim of ${id}`,
    creator_id: ADMIN,
    created_at: "2026-12-15T09:15:42Z",
    subject: {
      term_id: id,
      label,
      image: null,
      data: null,
      as_subject_triples: days
        ? [date("starts_on", days[0]), date("ends_on", days[1])]
        : [],
    },
  };
};
const live = quest(ID, TITLE, [-3, 4]);
const ended = quest(OLD, TITLE, [-20, -13]);

let client: QueryClient;
const at = (page: ReactNode, address = "/quests") => (
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[address]}>{page}</MemoryRouter>
  </QueryClientProvider>
);
const onQuest = (id = ID) => render(at(<QuestPage id={id} />, `/quests/${id}`));
const together = (home?: ReactNode) =>
  at(
    <>
      <QuestsPage />
      <SubmitEntry />
      <QuestPage id={ID} />
      {home}
    </>,
  );
const timesAsked = ({ graphqlUrl }: { graphqlUrl: string }) =>
  asked.mock.calls.filter(([url]) => url === graphqlUrl).length;
/** Leaves what was asked the time to answer. */
const settled = () =>
  act(() => new Promise<void>((done) => setTimeout(done, 20)));

/** Presses a button that leaves the page, which jsdom can't, and says where it leads. */
function leaveBy(name: string) {
  const went: string[] = [];
  const location = {
    reload: () => went.push("the same page"),
    assign: (href: string) => went.push(href),
  };
  const button = screen.getByRole("button", { name });
  vi.stubGlobal(
    "window",
    new Proxy(window, {
      get: (target, key) =>
        key === "location" ? location : Reflect.get(target, key),
    }),
  );
  fireEvent.click(button);
  vi.unstubAllGlobals();
  return went;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  has = { testnet: [ended], mainnet: [live] };
  asked.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  setNetworkResolver(() => undefined);
  document.cookie = `${NETWORK_COOKIE}=; path=/; max-age=0`;
  vi.restoreAllMocks();
});

describe("A quest that only the other network has", () => {
  it("is offered at its address, and opens there", async () => {
    onQuest();
    expect(
      await screen.findByText(
        /^“Give actionable feedback” is live on Mainnet until .+\d\d:\d\d UTC\.$/,
      ),
    ).toBeTruthy();
    expect(screen.getByText("No quest at this address")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See every quest" })).toBeTruthy();
    // nothing changes until the visitor chooses
    expect(networkFromCookies(document.cookie)).toBe("testnet");
    expect(leaveBy("Open it on Mainnet")).toEqual(["the same page"]);
    expect(networkFromCookies(document.cookie)).toBe("mainnet");
  });

  it("opens from the peek on its own page, leaving the list behind", async () => {
    render(
      at(
        <PeekContext value>
          <QuestPage id={ID} />
        </PeekContext>,
        "/activity",
      ),
    );
    expect(await screen.findByText(/is live on Mainnet until/)).toBeTruthy();
    expect(leaveBy("Open it on Mainnet")).toEqual([`/quests/${ID}`]);
  });

  it("is offered on the quests, whatever stage they show, and opens on its page", async () => {
    has.mainnet = [quest(OLD, "Map the graph", [-1, 6]), live];
    render(at(<QuestsPage />, "/quests?stage=live"));
    expect(await screen.findByText(/is live on Mainnet until/)).toBeTruthy();
    expect(screen.getByText("No quest is live right now")).toBeTruthy();
    expect(leaveBy("Open it on Mainnet")).toEqual([`/quests/${ID}`]);
    expect(networkFromCookies(document.cookie)).toBe("mainnet");
  });

  it("opens from this week’s tile on the home", async () => {
    render(
      at(<WeekTile members={0} isLoading={false} hasError={false} />, "/"),
    );
    expect(await screen.findByText(/is live on Mainnet until/)).toBeTruthy();
    expect(leaveBy("Open it on Mainnet")).toEqual([`/quests/${ID}`]);
    expect(networkFromCookies(document.cookie)).toBe("mainnet");
  });

  it("is offered in place of the entry form, which opens there", async () => {
    render(at(<SubmitEntry />, "/quests?new=entry"));
    expect(await screen.findByText(/is live on Mainnet until/)).toBeTruthy();
    expect(screen.queryByText(/No quest is live right now/)).toBeNull();
    expect(leaveBy("Open it on Mainnet")).toEqual(["the same page"]);
    expect(networkFromCookies(document.cookie)).toBe("mainnet");
  });

  it("is offered from mainnet too, without a date when it doesn't run now", async () => {
    setNetworkResolver(() => "mainnet");
    onQuest(OLD);
    expect(await screen.findByText(`“${TITLE}” is on Testnet.`)).toBeTruthy();
    expect(leaveBy("Open it on Testnet")).toEqual(["the same page"]);
    expect(document.cookie).toContain(`${NETWORK_COOKIE}=testnet`);
  });
});

describe("What the view leaves out (ADR 0180)", () => {
  const cards = () =>
    render(at(<QuestsPage />, "/quests?layout=cards&stage=ended&q=missing"));

  it("keeps the offer beside a search that finds nothing", async () => {
    cards();
    expect(await screen.findByText("No quests match")).toBeTruthy();
    expect(await screen.findByText(/is live on Mainnet until/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the filters" }));
    expect(
      screen.getByRole("link", { name: /Give actionable feedback/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Open it on Mainnet" }),
    ).toBeTruthy();
    expect(timesAsked(mainnet)).toBe(1);
  });

  it("doesn't ask elsewhere when the view alone hides the live quest", async () => {
    has.testnet = [live, ended];
    cards();
    expect(await screen.findByText("No quests match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the filters" }));
    expect(screen.getByRole("heading", { name: /Live/ })).toBeTruthy();
    expect(timesAsked(mainnet)).toBe(0);
  });
});

describe("The other network", () => {
  it("is asked once, by every part of the page and each time one comes back", async () => {
    const all = () =>
      together(<WeekTile members={0} isLoading={false} hasError={false} />);
    const { rerender, unmount } = render(all());
    const offers = () =>
      screen.getAllByRole("button", { name: "Open it on Mainnet" });
    await waitFor(() => expect(offers()).toHaveLength(4));
    rerender(all());
    // A transaction asks again here. A failed read keeps the last answer.
    has.testnet = "fails";
    await client.invalidateQueries({ queryKey: ["intuition"] });
    await settled();
    expect(offers()).toHaveLength(4);
    unmount();
    render(all());
    await settled();
    expect(timesAsked(mainnet)).toBe(1);
  });

  it("is not asked while this one has a live quest, or can't be read", async () => {
    has.testnet = [quest(OLD, "Map the graph", [-1, 6])];
    const { unmount } = render(at(<QuestsPage />));
    expect(
      await screen.findByRole("link", { name: /Map the graph/ }),
    ).toBeTruthy();
    unmount();
    client.clear();
    has.testnet = "fails";
    render(at(<QuestsPage />));
    expect(await screen.findByText("Quests couldn’t be loaded")).toBeTruthy();
    expect(timesAsked(mainnet)).toBe(0);
  });

  it("is not asked about a link that is cut short", () => {
    onQuest("0xa9");
    expect(screen.getByText("No quest at this address")).toBeTruthy();
    expect(asked).not.toHaveBeenCalled();
  });

  it.each<[string, Indexer]>([
    ["doesn’t have it either", [quest(OLD, TITLE, [-3, 4])]],
    ["can't be read", "fails"],
    ["never answers", "hangs"],
    ["sends no data", "no data"],
  ])(
    "leaves the page saying there is none when it %s, and isn't asked again",
    async (_, holds) => {
      has.mainnet = holds;
      const { unmount } = onQuest();
      const saysNone = async () => {
        expect(
          await screen.findByText("No quest at this address"),
        ).toBeTruthy();
        await settled();
        expect(
          screen.getByText(
            "The link may be cut short, or lead to the other network.",
          ),
        ).toBeTruthy();
        expect(screen.queryByRole("button")).toBeNull();
      };
      await saysNone();
      unmount();
      onQuest();
      await saysNone();
      expect(timesAsked(mainnet)).toBe(1);
    },
  );

  it("has no live quest to offer when no admin holds its dates, or it is over", async () => {
    has.mainnet = [quest(ID, TITLE, [-3, 4], STRANGER), ended];
    render(at(<SubmitEntry />));
    expect(await screen.findByText(/^No quest is live right now/)).toBeTruthy();
    await waitFor(() => expect(timesAsked(mainnet)).toBe(1));
    await settled();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("What the page asks again (ADR 0184)", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it("waits for this network to say what it lacks, even as it tries again", async () => {
    has.testnet = "fails";
    render(together());
    const stillTrying = () => {
      expect(screen.getAllByText(/The page keeps trying/)).toHaveLength(3);
      expect(screen.queryByText(/^No quest/)).toBeNull();
      expect(timesAsked(mainnet)).toBe(0);
    };
    await pass(10);
    stillTrying();
    let answer: (quests: object[]) => void = () => {};
    has.testnet = new Promise<object[]>((resolve) => {
      answer = resolve;
    });
    await pass(20_000);
    // The list and the address, twice each. The form shares the list.
    expect(timesAsked(testnet)).toBe(4);
    stillTrying();
    answer([]);
    await pass(10);
    await pass(10);
    expect(
      screen.getAllByRole("button", { name: "Open it on Mainnet" }),
    ).toHaveLength(3);
    expect(timesAsked(mainnet)).toBe(1);
  });

  it("doesn't ask the other network again after a failure, even on coming back", async () => {
    client.setDefaultOptions({ queries: { retry: 3 } });
    has.mainnet = "fails";
    const { unmount } = onQuest();
    await pass(10);
    await pass(60_000);
    expect(screen.getByText("No quest at this address")).toBeTruthy();
    expect(timesAsked(mainnet)).toBe(1);
    unmount();
    // Longer than the five minutes a query usually stays without a reader.
    await pass(360_000);
    onQuest();
    await pass(10);
    expect(screen.getByText("No quest at this address")).toBeTruthy();
    expect(timesAsked(mainnet)).toBe(1);
  });
});

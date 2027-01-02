import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router";

import { FRAMEWORK } from "@intuition-box/core/delegation/framework";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDaoClaims } from "@/dao/dao-claims";
import { sleep } from "@/lib/misc";
import type { ClaimStandings } from "@/quests/standings";
import { daoClaim } from "@/test/dao-claims";

import { StakeDistribution } from "./stake-distribution";
import { StakeFromPerspective } from "./stake-from-perspective";
import { StakeOnOne } from "./stake-on-one";

/**
 * A vote from the page to the chain and back. The wallet, the chain and the
 * indexer are stand-ins, and what is between them is the app's own. The chain
 * has a stake at once; the page shows what the indexer has of it, which comes
 * later, or not while the indexer can't be reached.
 */

const ETHER = 10n ** 18n;
/** The visitor's two accounts. */
const [ME, ALT] = [
  "0x00000000000000000000000000000000000000Aa",
  "0x00000000000000000000000000000000000000Bb",
];
/** The FOR and the AGAINST side of the value A, and of B. */
const [A, A_NO, B, B_NO] = ["0xac", "0xacc", "0xbc", "0xbcc"];

/** Shares by term, at a price of 1. */
type Holdings = Record<string, bigint>;
/** What each account holds. */
type Ledger = Record<string, Holdings>;
const heldBy = (ledger: Ledger, account: string) =>
  (ledger[account.toLowerCase()] ??= {});

/** A transaction the wallet sent, read off its MultiVault call. */
interface Sent {
  by: string;
  stake?: Holdings;
  redeem?: Holdings;
}
/** What the chain says of a transaction: its receipt's status and hash, and why another took its place. */
interface Fate {
  status: "success" | "reverted";
  hash: string;
  replaced?: "cancelled" | "repriced";
  /** It went through, and the account it was for refused what was in it. */
  isRefused?: boolean;
}
/** Its receipt, with an event of the account's when it went through, and one of the vaults' when they changed. */
const receiptOf = ({ status, hash, isRefused }: Fate) => ({
  status,
  transactionHash: hash,
  logs: [FRAMEWORK.entryPoint, INTUITION.multivault]
    .slice(0, status === "reverted" ? 0 : isRefused ? 1 : 2)
    .map((address) => ({ address })),
});

let chain: Ledger;
/** Every transaction the wallet sent, the one of hash 0x1 first. */
let sent: Sent[];
let fates: Map<string, Fate>;
let node: {
  /** It answers nothing. */
  isDown: boolean;
  /** It stops answering once something is sent. */
  isFailing: boolean;
  /** How many more transactions get in a block; the next ones stay unconfirmed. */
  room: number;
};
let wallet: {
  account?: string;
  /** The call its owner refuses to sign. */
  refuses?: "depositBatch" | "redeemBatch" | "redeem";
};
/** What the indexer has of the chain. */
let indexer: {
  holds: Ledger;
  hashes: string[];
  isDown: boolean;
  /** It says which transactions it has, and not what is held. */
  isListDown: boolean;
};

const holding = (account = ME) =>
  Object.fromEntries(
    Object.entries(heldBy(chain, account)).filter(([, shares]) => shares > 0n),
  );
const hold = (holdings: Holdings, account = ME) =>
  void (chain[account.toLowerCase()] = holdings);
/** The indexer gets to where the chain is. */
const catchUp = () => {
  indexer.holds = structuredClone(chain);
  indexer.hashes = [...fates.values()].map((fate) => fate.hash);
};
/** What the chain has gets to the page by itself, as the live updates bring it. */
const arrive = async () => {
  catchUp();
  void queries.invalidateQueries();
  await pass(1);
};
/** A transaction gets in a block, under another hash when the wallet raised its fee. */
const land = (hash: string, as?: string) => {
  const { by, stake = {}, redeem = {} } = sent[Number(hash) - 1];
  const holds = heldBy(chain, by);
  for (const [term, shares] of Object.entries(stake))
    holds[term] = (holds[term] ?? 0n) + shares;
  for (const [term, shares] of Object.entries(redeem)) holds[term] -= shares;
  fates.set(hash, {
    status: "success",
    hash: as ?? hash,
    replaced: as ? "repriced" : undefined,
  });
};

interface Call {
  functionName: string;
  args?: unknown[];
}
const writeContractAsync = async ({ functionName, args = [] }: Call) => {
  if (functionName === wallet.refuses)
    throw new Error("User rejected the request.");
  // the arguments of a deposit and of a redemption, of one term or of several
  const [by, term, , amount] = args as [string, string, bigint, bigint];
  const terms = [term].flat();
  const amounts = [amount].flat();
  const change = Object.fromEntries(terms.map((id, i) => [id, amounts[i]]));
  sent.push(
    functionName.startsWith("deposit")
      ? { by, stake: change }
      : { by, redeem: change },
  );
  const hash = `0x${sent.length}`;
  if (node.room-- > 0) land(hash);
  if (node.isFailing) node.isDown = true;
  return hash;
};
const client = {
  readContract: async ({ functionName, args = [] }: Call) => {
    ask();
    const [account, term] = args as [string, string];
    switch (functionName) {
      case "getShares":
      case "maxRedeem":
        return heldBy(chain, account)[term] ?? 0n;
      case "previewDeposit":
      case "previewRedeem":
        return [args[2], args[2]];
      case "getBondingCurveConfig":
        return { defaultCurveId: 1n };
      case "getGeneralConfig":
        return { minDeposit: ETHER / 100n };
      default:
        return 0n;
    }
  },
  /** As viem's, which gives up after three minutes. */
  waitForTransactionReceipt: async ({
    hash,
    timeout = 180_000,
    onReplaced,
  }: {
    hash: string;
    timeout?: number;
    onReplaced?: (by: { reason: string }) => void;
  }) => {
    for (const start = Date.now(); Date.now() - start < timeout;) {
      ask();
      const fate = fates.get(hash);
      if (fate?.replaced) onReplaced?.({ reason: fate.replaced });
      if (fate) return receiptOf(fate);
      await sleep(1_000);
    }
    throw new Error("Timed out while waiting for transaction");
  },
  getTransactionReceipt: async ({ hash }: { hash: string }) => {
    ask();
    const fate = fates.get(hash);
    // it knows a transaction by the hash it landed under
    if (fate?.hash !== hash) throw new Error("Receipt not found");
    return receiptOf(fate);
  },
};
/** What a node that is down answers. */
const ask = () => {
  if (node.isDown) throw new Error("HTTP request failed. Status: 429");
};

const toastError = vi.fn<(message: string) => void>();
const requests = vi.fn<(query: string) => void>();

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: wallet.account }),
  usePublicClient: () => client,
  useSwitchChain: () => ({ switchChainAsync: async () => {} }),
  useWriteContract: () => ({ writeContractAsync, isPending: false }),
}));
vi.mock("@intuition-box/core/delegation/rpc-client", () => ({
  delegationClient: () => client,
}));
vi.mock("@intuition-box/core/intuition/graphql", () => ({
  gqlRequest: async (
    query: string,
    { hash, address = "" }: { hash?: string; address?: string } = {},
  ) => {
    requests(query);
    if (indexer.isDown) throw new Error("Intuition GraphQL HTTP 503");
    if (hash)
      return { events: indexer.hashes.includes(hash) ? [{ id: "1" }] : [] };
    if (indexer.isListDown) throw new Error("Intuition GraphQL HTTP 503");
    const holds = heldBy(indexer.holds, address);
    const held = (pro: string, con: string) =>
      holds[con]
        ? ({ side: "against", wei: holds[con] } as const)
        : holds[pro]
          ? ({ side: "for", wei: holds[pro] } as const)
          : undefined;
    return {
      triples: [
        // others stake three times more on A than on B
        daoClaim({ id: "0xa", name: "A", for: 3n, held: held(A, A_NO) }),
        daoClaim({ id: "0xb", name: "B", for: 1n, held: held(B, B_NO) }),
      ],
    };
  },
  gqlSubscribe: () => () => {},
  toLiveSubscriptions: () => [],
}));
vi.mock("@waveso/ui/toast", () => ({
  toast: { error: (message: string) => toastError(message), success: () => {} },
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: !!wallet.account, login: () => {} }),
}));
/** What the browser key can do for a quest's vote; the values go through the wallet. */
let prepare: () => Promise<object>;
vi.mock("@/quests/use-quests", () => ({ useQuestAtom: () => ({}) }));
vi.mock("@/quests/standings", () => ({}));
vi.mock("./use-own-vote", () => ({
  useOwnVote: () => ({ prepare: () => prepare() }),
  castOutcome: (result: object) => result,
}));
vi.mock("@/delegation/use-account-setup", () => ({
  useAccountSetup: () => ({ status: { kind: "loading" } }),
}));
vi.mock("@/delegation/use-manager-security", () => ({}));
vi.mock("@/delegation/account-setup", () => ({}));
vi.mock("@/delegation/manager-security", () => ({}));

/** Has the page show what an account sees. */
let switchTo: (account: string | undefined) => void;
/** Has the wallet move to an account, and the page with it. */
const connect = async (account: string | undefined) => {
  wallet.account = account;
  await act(async () => switchTo(account));
  await pass(1);
};

interface ValuesProps {
  /** How the page writes the visitor's account, when it isn't as the wallet does. */
  as?: string;
  /** The value A alone, on its own page. */
  isAlone?: boolean;
  /** Starts from everyone's stakes, or from one's own once there are some, as the pages do. */
  hasPerspectives?: boolean;
  /** They stand for a quest's entries. */
  questId?: string;
}

/** The values, to split a stake between. */
function Values({ as, isAlone, hasPerspectives, questId }: ValuesProps) {
  const [account, setMe] = useState(wallet.account);
  const me = as ?? account;
  useEffect(() => {
    switchTo = setMe;
  }, []);
  const { data } = useDaoClaims("value", me);
  if (!data) return null;
  if (hasPerspectives)
    return (
      <StakeFromPerspective
        claims={data}
        // the members' vote is another perspective, not looked at here
        standings={{ standings: [] } as unknown as ClaimStandings}
        claimHint={{ noun: "value", stakes: "" }}
        userAddress={me}
      />
    );
  if (!isAlone)
    return (
      <StakeDistribution
        questId={questId}
        triplesData={data}
        userAddress={me}
      />
    );
  return (
    <StakeOnOne
      title="A"
      intro=""
      claims={{ ...data, triples: data.triples.slice(0, 1) }}
      isLoading={false}
      missing=""
      compare={{ href: "/values", label: "See every value" }}
      userAddress={me}
    />
  );
}

let queries: QueryClient;
/** Lets time pass, half a second at a time for the page to follow, and less closely when it is long. */
const pass = async (seconds: number) => {
  const step = seconds > 60 ? 5 : 0.5;
  for (let i = 0; i < seconds / step; i++)
    await act(() => vi.advanceTimersByTimeAsync(step * 1000));
};
const open = async (page = <Values />, at = "/values") => {
  const { unmount } = render(
    <QueryClientProvider client={queries}>
      <MemoryRouter initialEntries={[at]}>{page}</MemoryRouter>
    </QueryClientProvider>,
  );
  await pass(1);
  return unmount;
};

const share = (name: string) =>
  screen.getByRole<HTMLInputElement>("spinbutton", {
    name: `Share of your stake on ${name} (%)`,
  });
const total = () => screen.getByLabelText<HTMLInputElement>(/Your total stake/);
/** The vote the form shows: the total, then the shares of A and of B. */
const shown = () => [total().value, share("A").value, share("B").value];
const setShare = (name: string, value: number) =>
  fireEvent.change(share(name), { target: { value: String(value) } });
const vote = (amount: string, a: number, b: number) => {
  fireEvent.change(total(), { target: { value: amount } });
  // room for both: the shares never go over 100% in all
  setShare("A", 0);
  setShare("B", b);
  setShare("A", a);
};
/** A button by what it says; the dialog over it hides it from the others. */
const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name, hidden: true });
/** The form's own button, whatever it says. */
const submit = () =>
  button(/^(Submit vote|Update vote|No changes|Syncing|Updating)/);
const send = async (name: string) => {
  fireEvent.click(button(name));
  // the dialog closes by itself a moment after
  await pass(2);
};
/** Closes the dialog of a vote that stopped. */
const close = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await pass(1);
};
const isClosed = () =>
  submit().disabled && submit().textContent.startsWith("Syncing");
const LATE = /What you sent doesn’t show here yet/;
const CHANGED = /What you hold has changed since this page read it/;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  chain = {};
  sent = [];
  fates = new Map();
  node = { isDown: false, isFailing: false, room: Infinity };
  wallet = { account: ME };
  indexer = { holds: {}, hashes: [], isDown: false, isListDown: false };
  queries = new QueryClient();
  requests.mockReset();
  toastError.mockReset();
});
afterEach(() => {
  queries.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("A vote that landed", () => {
  it("shows once the indexer has it, with nothing left to send", async () => {
    await open();
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    expect(isClosed()).toBe(true);
    catchUp();
    await pass(5);
    expect(button("No changes to submit").disabled).toBe(true);
    expect(total().value).toBe("5");
    expect(sent).toEqual([{ by: ME, stake: { [A]: 5n * ETHER } }]);
  });

  it.each([
    ["is behind", () => {}],
    ["can’t be reached", () => (indexer.isDown = true)],
  ])(
    "is never offered again while the indexer %s, and says why",
    async (_, happen) => {
      await open();
      vote("5", 100, 0);
      fireEvent.click(button("Submit vote (1 vote)"));
      happen();
      await pass(9);
      expect(isClosed()).toBe(true);
      expect(screen.queryByText(LATE)).toBeNull();
      await pass(3);
      expect(screen.getByText(LATE)).toBeTruthy();
      // nor in ten minutes, and it asks little meanwhile
      requests.mockClear();
      await pass(600);
      expect(isClosed()).toBe(true);
      expect(requests.mock.calls.length).toBeLessThanOrEqual(40 * 4);

      indexer.isDown = false;
      catchUp();
      await pass(30);
      expect(screen.queryByText(LATE)).toBeNull();
      expect(button("No changes to submit").disabled).toBe(true);
      expect(sent).toHaveLength(1);
    },
  );

  it("isn’t sent again, though the indexer has the transaction before what it changed", async () => {
    await open();
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    indexer.hashes = ["0x1"];
    await pass(5);
    fireEvent.click(submit());
    await pass(1);
    expect(screen.getByText(CHANGED)).toBeTruthy();
    catchUp();
    void queries.invalidateQueries();
    await pass(1);
    await close();
    expect(button("No changes to submit").disabled).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("stays closed until the page could read it", async () => {
    await open();
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    catchUp();
    indexer.isListDown = true;
    await pass(60);
    expect(isClosed()).toBe(true);
    // it asks little meanwhile
    requests.mockClear();
    await pass(300);
    expect(isClosed()).toBe(true);
    expect(requests.mock.calls.length).toBeLessThanOrEqual(5 * 4 * 4);

    indexer.isListDown = false;
    await pass(30);
    expect(button("No changes to submit").disabled).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("opens again, though one ends up holding what one did before", async () => {
    await open();
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    catchUp();
    await pass(5);
    // redeemed elsewhere: nothing held, as before the vote
    hold({});
    catchUp();
    void queries.invalidateQueries();
    await pass(3);
    vote("2", 0, -100);
    await send("Submit vote (1 vote)");
    expect(holding()).toEqual({ [B_NO]: 2n * ETHER });
  });

  it("adds to a stake held AGAINST", async () => {
    hold({ [A_NO]: 2n * ETHER });
    catchUp();
    await open();
    vote("3", -100, 0);
    await send("Update vote (1 vote)");
    expect(holding()).toEqual({ [A_NO]: 3n * ETHER });
  });

  it("stays closed while only the first half of a switch shows", async () => {
    hold({ [A]: 2n * ETHER });
    catchUp();
    await open();
    vote("2", -100, 0);
    fireEvent.click(button("Update vote (1 flip)"));
    await pass(1);
    expect(holding()).toEqual({ [A_NO]: 2n * ETHER });
    indexer.holds = {};
    indexer.hashes = ["0x1"];
    void queries.invalidateQueries();
    await pass(2);
    // it would stake AGAINST a second time
    expect(isClosed()).toBe(true);
    catchUp();
    await pass(5);
    expect(button("No changes to submit").disabled).toBe(true);
    expect(share("A").value).toBe("-100");
  });

  it("goes on from the part that landed when the rest was refused", async () => {
    hold({ [A]: 4n * ETHER });
    catchUp();
    await open();
    vote("4", 25, 75);
    wallet.refuses = "depositBatch";
    fireEvent.click(button("Update vote (1 vote, 1 withdrawal)"));
    await pass(1);
    await close();
    // the withdrawal landed: until it shows, the page would withdraw it again
    expect(isClosed()).toBe(true);
    catchUp();
    await pass(5);
    expect(shown()).toEqual(["4", "25", "75"]);
    wallet.refuses = undefined;
    await send("Update vote (1 vote)");
    expect(holding()).toEqual({ [A]: ETHER, [B]: 3n * ETHER });
    expect(sent).toHaveLength(2);
  });

  it("is looked for under the hash it landed with, when the wallet raised its fee", async () => {
    node.room = 0;
    await open();
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    land("0x1", "0xfaster");
    await pass(4);
    expect(isClosed()).toBe(true);
    // the first hash never gets to the indexer
    catchUp();
    expect(indexer.hashes).toEqual(["0xfaster"]);
    await pass(3);
    expect(button("No changes to submit").disabled).toBe(true);
  });

  it("leaves nothing to add, whatever its fee was", async () => {
    await open();
    vote("5", 80, 0);
    await send("Submit vote (1 vote)");
    // of the 4 it staked
    hold({ [A]: 3n * ETHER });
    catchUp();
    await pass(3);
    expect(shown()).toEqual(["3", "100", "0"]);
    expect(button("No changes to submit").disabled).toBe(true);
  });
});

describe("A vote nobody can say yet has landed", () => {
  /** Sends 5 on A, and waits for as long as the app does. */
  const sendInVain = async () => {
    node.room = 0;
    await open();
    vote("5", 100, 0);
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(190);
    await close();
  };

  it("isn’t sent a second time, however long it takes to land", async () => {
    await sendInVain();
    fireEvent.click(submit());
    await pass(600);
    fireEvent.click(submit());
    await pass(2);
    expect(sent).toHaveLength(1);
    expect(isClosed()).toBe(true);
    expect(screen.getByText(LATE)).toBeTruthy();

    land("0x1");
    catchUp();
    await pass(30);
    expect(button("No changes to submit").disabled).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("can be sent again once the chain refused it", async () => {
    await sendInVain();
    fates.set("0x1", { status: "reverted", hash: "0x1" });
    await pass(20);
    expect(shown()).toEqual(["5", "100", "0"]);
    node.room = Infinity;
    await send("Submit vote (1 vote)");
    expect(holding()).toEqual({ [A]: 5n * ETHER });
  });

  it("shows when it landed after all, though the node stopped answering", async () => {
    await open();
    vote("5", 100, 0);
    node.isFailing = true;
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(1);
    await close();
    fireEvent.click(submit());
    await pass(2);
    expect(isClosed()).toBe(true);
    node.isFailing = node.isDown = false;
    catchUp();
    await pass(20);
    expect(button("No changes to submit").disabled).toBe(true);
    expect(sent).toHaveLength(1);
  });
});

describe("A vote in two parts, the second of which nobody can say has landed", () => {
  it("stays closed, and offers that part again once the chain refused it", async () => {
    hold({ [A]: 2n * ETHER });
    catchUp();
    await open();
    vote("2", -100, 0);
    // the withdrawal gets in a block, and what comes after it doesn't
    node.room = 1;
    fireEvent.click(button("Update vote (1 flip)"));
    await pass(190);
    catchUp();
    await close();
    fireEvent.click(submit());
    await pass(30);
    expect(sent).toHaveLength(2);
    expect(isClosed()).toBe(true);

    fates.set("0x2", { status: "reverted", hash: "0x2" });
    node.room = Infinity;
    await pass(20);
    expect(shown()).toEqual(["2", "-100", "0"]);
    await send("Submit vote (1 vote)");
    expect(holding()).toEqual({ [A_NO]: 2n * ETHER });
  });
});

describe("A vote cancelled in the wallet", () => {
  it("stays in the form, which opens again at once", async () => {
    node.room = 0;
    await open();
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    // the wallet's own transaction lands in its place, and nothing is staked
    fates.set("0x1", {
      status: "success",
      hash: "0xcancel",
      replaced: "cancelled",
    });
    await pass(2);
    expect(screen.getByText(/cancelled in your wallet/)).toBeTruthy();
    await close();
    expect(shown()).toEqual(["5", "100", "0"]);
    node.room = Infinity;
    await send("Submit vote (1 vote)");
    expect(holding()).toEqual({ [A]: 5n * ETHER });
  });
});

describe("A vote the wallet refused", () => {
  it("can be sent again as it was, however small the change", async () => {
    hold({ [A]: 500n * ETHER });
    catchUp();
    await open();
    fireEvent.change(total(), { target: { value: "495" } });
    wallet.refuses = "redeemBatch";
    await send("Update vote (1 withdrawal)");
    await close();
    wallet.refuses = undefined;
    await send("Update vote (1 withdrawal)");
    expect(holding()).toEqual({ [A]: 495n * ETHER });
  });

  it("isn’t read off a total that is being typed", async () => {
    await open();
    vote("5", 100, 0);
    wallet.refuses = "depositBatch";
    await send("Submit vote (1 vote)");
    await close();
    fireEvent.change(total(), { target: { value: "" } });
    // one stakes on another claim meanwhile
    hold({ [B]: ETHER });
    catchUp();
    void queries.invalidateQueries();
    await pass(1);
    expect(shown()).toEqual(["", "100", "0"]);
    expect(button("Enter an amount").disabled).toBe(true);
    fireEvent.change(total(), { target: { value: "7" } });
    expect(shown()).toEqual(["8", "87.5", "12.5"]);
  });
});

describe("A page that is behind what the wallet holds", () => {
  it.each([
    ["the same stake, made in another tab", { [A]: 5n * ETHER }],
    ["a stake on the other side", { [A_NO]: ETHER }],
    ["a stake on another claim of the list", { [B]: ETHER }],
  ])("sends nothing over %s", async (_, holds) => {
    await open();
    vote("5", 100, 0);
    hold(holds);
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(1);
    expect(screen.getByText(CHANGED)).toBeTruthy();
    expect(sent).toEqual([]);
  });

  it("keeps the vote, and sends only the difference once it shows what is held", async () => {
    await open();
    vote("8", 100, 0);
    hold({ [A]: 5n * ETHER });
    fireEvent.click(button("Submit vote (1 vote)"));
    catchUp();
    await pass(1);
    await close();
    expect(shown()).toEqual(["8", "100", "0"]);
    await send("Update vote (1 vote)");
    expect(sent).toEqual([{ by: ME, stake: { [A]: 3n * ETHER } }]);
  });

  it("leaves a stake made elsewhere on a claim nobody touched, and counts it in", async () => {
    await open();
    vote("5", 100, 0);
    hold({ [B]: ETHER });
    fireEvent.click(button("Submit vote (1 vote)"));
    catchUp();
    await pass(1);
    await close();
    // 5 on A, as it was set, and the 1 that is on B
    expect(shown()).toEqual(["6", "83.33", "16.67"]);
    await send("Update vote (1 vote)");
    expect(sent).toHaveLength(1);
    expect(Object.keys(sent[0].stake ?? {})).toEqual([A]);
    expect(Number(holding()[A]) / 1e18).toBeCloseTo(5, 6);
    expect(holding()[B]).toBe(ETHER);
  });

  it("doesn’t stake again on a claim nobody touched, redeemed elsewhere", async () => {
    hold({ [A]: 2n * ETHER, [B]: 2n * ETHER });
    catchUp();
    await open();
    setShare("A", 0);
    hold({ [A]: 2n * ETHER });
    fireEvent.click(button("Update vote (1 withdrawal)"));
    catchUp();
    await pass(1);
    await close();
    expect(shown()).toEqual(["4", "0", "0"]);
    await send("Update vote (1 withdrawal)");
    expect(sent).toEqual([{ by: ME, redeem: { [A]: 2n * ETHER } }]);
    expect(holding()).toEqual({});
  });
});

describe("A page that starts from everyone’s stakes", () => {
  it("keeps the vote being set when a first stake is made elsewhere", async () => {
    await open(<Values hasPerspectives />);
    expect(shown()).toEqual(["0.01", "75", "25"]);
    vote("5", 100, 0);
    hold({ [B]: ETHER });
    fireEvent.click(button("Submit vote (1 vote)"));
    catchUp();
    await pass(1);
    await close();
    expect(shown()).toEqual(["6", "83.33", "16.67"]);
    expect(button("Update vote (1 vote)").disabled).toBe(false);
  });

  it("does the same in the perspective one picked, and still takes out what it leaves out", async () => {
    hold({ [B]: ETHER });
    catchUp();
    await open(<Values hasPerspectives />, "/values?view=global");
    vote("5", 100, 0);
    // staked elsewhere on the claim that was set, not on the one to take out
    hold({ [A]: ETHER, [B]: ETHER });
    fireEvent.click(button("Update vote (1 vote, 1 withdrawal)"));
    catchUp();
    await pass(1);
    await close();
    expect(shown()).toEqual(["5", "100", "0"]);
    await send("Update vote (1 vote, 1 withdrawal)");
    expect(holding()).toEqual({ [A]: 5n * ETHER });
    catchUp();
    await pass(5);

    // and nothing of a claim that got a stake since
    vote("7", 100, 0);
    hold({ [A]: 5n * ETHER, [B]: ETHER });
    fireEvent.click(button("Update vote (1 vote)"));
    catchUp();
    await pass(1);
    await close();
    expect(shown()).toEqual(["8", "87.5", "12.5"]);
    await send("Update vote (1 vote)");
    expect(Object.keys(holding())).toEqual([A, B]);
    expect(holding()[B]).toBe(ETHER);
  });

  it("compares the next vote with what the last one left", async () => {
    await open(<Values hasPerspectives />, "/values?view=global");
    vote("5", 60, 40);
    await send("Submit vote (2 votes)");
    catchUp();
    await pass(5);
    setShare("B", 0);
    expect(shown()).toEqual(["5", "60", "0"]);
    vote("5", 100, 0);
    wallet.refuses = "redeemBatch";
    await send("Update vote (1 vote, 1 withdrawal)");
    await close();
    expect(shown()).toEqual(["5", "100", "0"]);
    wallet.refuses = undefined;
    await send("Update vote (1 vote, 1 withdrawal)");
    expect(holding()).toEqual({ [A]: 5n * ETHER });
  });

  it("starts another account from them too, and not from the first one’s total", async () => {
    wallet.account = ALT;
    await open(<Values hasPerspectives />);
    await connect(ME);
    vote("5", 100, 0);
    await connect(ALT);
    expect(shown()).toEqual(["0.01", "75", "25"]);
  });

  it("doesn’t offer their vote once one took out one’s last stake", async () => {
    hold({ [A]: 4n * ETHER });
    catchUp();
    await open(<Values hasPerspectives />);
    setShare("A", 0);
    await send("Update vote (1 withdrawal)");
    catchUp();
    await pass(5);
    expect(shown()).toEqual(["0.01", "0", "0"]);
    expect(button("No changes to submit").disabled).toBe(true);
  });

  it("nor once it was redeemed elsewhere", async () => {
    hold({ [A]: 4n * ETHER });
    catchUp();
    await open(<Values hasPerspectives />);
    expect(shown()).toEqual(["4", "100", "0"]);
    setShare("A", 0);
    hold({});
    fireEvent.click(button("Update vote (1 withdrawal)"));
    catchUp();
    await pass(1);
    await close();
    expect(shown().slice(1)).toEqual(["0", "0"]);
    expect(button("No changes to submit").disabled).toBe(true);
  });
});

describe("A chain that can’t be reached", () => {
  it("is asked nothing more, and the vote waits for the next try", async () => {
    await open();
    vote("5", 100, 0);
    node.isDown = true;
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(1);
    expect(
      screen.getByText(
        "What you hold couldn’t be checked, so nothing was sent. Try again in a moment.",
      ),
    ).toBeTruthy();
    expect(sent).toEqual([]);

    node.isDown = false;
    await close();
    await send("Submit vote (1 vote)");
    expect(holding()).toEqual({ [A]: 5n * ETHER });
  });
});

describe("Redeeming a stake now", () => {
  const redeemHalf = async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Redeem/ }));
    fireEvent.click(screen.getByRole("button", { name: "50%" }));
    fireEvent.click(screen.getByRole("button", { name: "Redeem stake" }));
    await pass(1);
  };
  beforeEach(() => {
    hold({ [A]: 4n * ETHER });
    catchUp();
  });

  it("sends nothing from a page that is behind, and shows what is held", async () => {
    await open();
    // half of it was redeemed already
    hold({ [A]: 2n * ETHER });
    catchUp();
    await redeemHalf();
    expect(sent).toEqual([]);
    expect(toastError).toHaveBeenCalledWith(expect.stringMatching(CHANGED));
    expect(shown()).toEqual(["2", "100", "0"]);

    await redeemHalf();
    expect(sent).toEqual([{ by: ME, redeem: { [A]: ETHER } }]);
  });

  it("can be tried again at once when the wallet refused it", async () => {
    await open();
    wallet.refuses = "redeem";
    await redeemHalf();
    wallet.refuses = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Redeem stake" }));
    await pass(1);
    expect(sent).toEqual([{ by: ME, redeem: { [A]: 2n * ETHER } }]);
  });

  it("closes the vote until it shows, or until it was cancelled", async () => {
    await open();
    await redeemHalf();
    expect(isClosed()).toBe(true);
    catchUp();
    await pass(5);
    expect(shown()).toEqual(["2", "100", "0"]);

    node.room = 0;
    await redeemHalf();
    expect(isClosed()).toBe(true);
    fates.set("0x2", {
      status: "success",
      hash: "0xcancel",
      replaced: "cancelled",
    });
    await pass(3);
    expect(toastError).toHaveBeenLastCalledWith(
      "It was cancelled in your wallet.",
    );
    expect(button("No changes to submit").disabled).toBe(true);
  });

  it("isn’t done twice while nobody can say it landed, nor by the vote", async () => {
    node.room = 0;
    await open();
    await redeemHalf();
    await pass(190);
    expect(toastError).toHaveBeenCalledWith(
      expect.stringMatching(/It was sent, but/),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Redeem/ }));
    fireEvent.click(screen.getByRole("button", { name: "50%" }));
    const again = button("Syncing your stake…");
    fireEvent.click(again);
    await pass(2);
    expect(again.disabled).toBe(true);
    expect(sent).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    vote("2", 100, 0);
    fireEvent.click(submit());
    await pass(2);
    expect(sent).toHaveLength(1);
    expect(isClosed()).toBe(true);

    land("0x1");
    catchUp();
    await pass(30);
    expect(shown()).toEqual(["2", "100", "0"]);
    expect(button("No changes to submit").disabled).toBe(true);
  });
});

describe("A quest’s vote through the browser key", () => {
  /** The key sends it with no wallet to ask, says so, then waits for its receipt. */
  const byKey = (
    stake: Holdings,
    { by = ME, walletReason = null as string | null } = {},
  ) => ({
    kind: "key",
    carried: walletReason ? 1 : 0,
    walletReason,
    cast: async (on?: { submitted?: (hash: string) => void }) => {
      sent.push({ by, stake });
      const hash = `0x${sent.length}`;
      if (node.room-- > 0) land(hash);
      on?.submitted?.(hash);
      await client.waitForTransactionReceipt({ hash });
      return fates.get(hash)?.isRefused
        ? { ok: false, message: "The account’s call reverted", hash }
        : { ok: true, hash };
    },
  });
  let leave: () => void;

  beforeEach(async () => {
    prepare = async () => byKey({ [A]: 5n * ETHER });
    leave = await open(<Values questId="0xq" />);
    vote("5", 100, 0);
  });

  it("stays closed until it shows, as one from the wallet", async () => {
    await send("Submit vote (1 vote)");
    expect(isClosed()).toBe(true);
    catchUp();
    await pass(5);
    expect(button("No changes to submit").disabled).toBe(true);
  });

  it("isn’t sent again by the wallet while nobody can say it has landed", async () => {
    node.room = 0;
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(1);
    expect(screen.getByText("Confirming on-chain…")).toBeTruthy();
    await pass(190);
    expect(screen.getByText(/It was sent, but/)).toBeTruthy();
    await close();
    // more than the voting account holds: the wallet would sign this one
    prepare = async () => ({ kind: "wallet", reason: "" });
    fireEvent.change(total(), { target: { value: "8" } });
    expect(isClosed()).toBe(true);
    fireEvent.click(submit());
    await pass(2);
    expect(sent).toHaveLength(1);

    land("0x1");
    catchUp();
    await pass(30);
    node.room = Infinity;
    await send("Update vote (1 vote)");
    expect(holding()).toEqual({ [A]: 8n * ETHER });
  });

  it("is closed for whoever left while it was being sent, and came back", async () => {
    node.room = 0;
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(1);
    leave();
    await open(<Values questId="0xq" />);
    expect(isClosed()).toBe(true);
  });

  it("says one’s own stake wasn’t sent, when nobody can say the voices it carries have landed", async () => {
    prepare = async () =>
      byKey({ [A]: 5n * ETHER }, { by: ALT, walletReason: "It holds less" });
    node.room = 0;
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(190);
    expect(screen.queryByText(/It was sent, but/)).toBeNull();
    expect(screen.getByText(/Your own stake wasn’t sent/)).toBeTruthy();
    expect(sent.map(({ by }) => by)).toEqual([ALT]);
  });

  it("says why it was never sent, and can be sent again", async () => {
    prepare = async () => ({
      ...byKey({}),
      cast: async () => {
        throw new Error("The key can’t pay its gas.");
      },
    });
    await send("Submit vote (1 vote)");
    expect(screen.getByText("The key can’t pay its gas.")).toBeTruthy();
    await close();
    expect(button("Submit vote (1 vote)").disabled).toBe(false);
  });

  it("can be sent again once the account refused it, in a transaction that went through", async () => {
    node.room = 0;
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(1);
    fates.set("0x1", { status: "success", hash: "0x1", isRefused: true });
    await pass(2);
    expect(screen.getByText("The account’s call reverted")).toBeTruthy();
    await close();
    expect(shown()).toEqual(["5", "100", "0"]);
    node.room = Infinity;
    await send("Submit vote (1 vote)");
    expect(holding()).toEqual({ [A]: 5n * ETHER });
  });

  it("can be sent again once the page reads that it was refused, which the key couldn’t", async () => {
    node.room = 0;
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(190);
    await close();
    expect(isClosed()).toBe(true);
    fates.set("0x1", { status: "success", hash: "0x1", isRefused: true });
    await pass(20);
    expect(shown()).toEqual(["5", "100", "0"]);
    expect(button("Submit vote (1 vote)").disabled).toBe(false);
  });

  it("opens at once when the key has read that it was refused, and nobody else can", async () => {
    prepare = async () => {
      const prep = byKey({ [A]: 5n * ETHER });
      return {
        ...prep,
        cast: async (on?: { submitted?: (hash: string) => void }) => {
          node.room = 0;
          fates.set("0x1", { status: "success", hash: "0x1", isRefused: true });
          const result = await prep.cast(on);
          node.isDown = true;
          return result;
        },
      };
    };
    // the page's own look at it fails from the start
    const wait = client.waitForTransactionReceipt;
    vi.spyOn(client, "waitForTransactionReceipt")
      .mockImplementationOnce(wait)
      .mockRejectedValue(new Error("HTTP request failed. Status: 429"));
    await send("Submit vote (1 vote)");
    expect(screen.getByText("The account’s call reverted")).toBeTruthy();
    await close();
    expect(button("Submit vote (1 vote)").disabled).toBe(false);
  });

  it("stays closed for the stake the wallet took out first, when the key’s part was refused", async () => {
    hold({ [A]: 2n * ETHER });
    await arrive();
    vote("2", -100, 0);
    // the vote is planned before the withdrawal is sent (ADR 0191)
    prepare = async () => {
      const prep = byKey({ [A_NO]: 2n * ETHER });
      return {
        ...prep,
        cast: async (on?: { submitted?: (hash: string) => void }) => {
          // the withdrawal landed, and what the key sends after it is refused
          node.room = 0;
          fates.set("0x2", { status: "success", hash: "0x2", isRefused: true });
          return prep.cast(on);
        },
      };
    };
    fireEvent.click(button("Update vote (1 flip)"));
    await pass(2);
    await close();
    // it would withdraw what it already did
    expect(isClosed()).toBe(true);
    catchUp();
    await pass(5);
    expect(shown()).toEqual(["2", "-100", "0"]);
    expect(button("Submit vote (1 vote)").disabled).toBe(false);
    expect(holding()).toEqual({});
  });

  it("closes nothing for the voices it casts, when the wallet refused one’s own", async () => {
    prepare = async () =>
      byKey(
        { [A]: 5n * ETHER },
        {
          by: ALT,
          walletReason: "Your voting account holds less than this vote",
        },
      );
    wallet.refuses = "depositBatch";
    await send("Submit vote (1 vote)");
    await close();
    // nothing of one's own is on its way
    expect(button("Submit vote (1 vote)").disabled).toBe(false);
    expect(holding()).toEqual({});
  });
});

describe("An account two pages write in two ways", () => {
  it("has its claims closed on both, so one stake isn’t made twice", async () => {
    node.room = 0;
    // a route takes it from a cookie, a panel from the wallet
    const leave = await open(<Values as={ME.toLowerCase()} />);
    vote("5", 100, 0);
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(1);
    leave();
    await open(<Values as={ME} />);
    vote("5", 100, 0);
    fireEvent.click(submit());
    await pass(1);
    expect(sent).toHaveLength(1);
    expect(isClosed()).toBe(true);
  });
});

describe("The visitor’s other account", () => {
  it("isn’t held back by what the first one sent, and starts from its own vote", async () => {
    wallet.account = ALT;
    await open();
    await connect(ME);
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    await connect(ALT);
    // the vote of the first one isn't this one's to send
    expect(shown()).toEqual(["0.01", "0", "0"]);
    expect(button("No changes to submit").disabled).toBe(true);
    vote("2", 0, 100);
    await send("Submit vote (1 vote)");
    expect(holding(ALT)).toEqual({ [B]: 2n * ETHER });
    expect(holding(ME)).toEqual({ [A]: 5n * ETHER });

    // the first one still waits for its own to show
    await connect(ME);
    fireEvent.click(submit());
    await pass(2);
    expect(sent).toHaveLength(2);
    expect(isClosed()).toBe(true);
    catchUp();
    await pass(30);
    expect(shown()).toEqual(["5", "100", "0"]);
    expect(button("No changes to submit").disabled).toBe(true);
  });

  it("is the one held back when it sent the vote, before the page knew of it", async () => {
    await open();
    vote("5", 100, 0);
    // the wallet moves first, and the page's address comes from its loader
    wallet.account = ALT;
    fireEvent.change(total(), { target: { value: "6" } });
    node.room = 0;
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(190);
    await close();
    expect(sent).toEqual([{ by: ALT, stake: { [A]: 6n * ETHER } }]);
    await connect(ALT);
    expect(isClosed()).toBe(true);
    await connect(ME);
    expect(isClosed()).toBe(false);
  });

  it("isn’t given a vote the first one couldn’t send, nor the other way round", async () => {
    hold({ [B]: 9n * ETHER }, ALT);
    catchUp();
    wallet.account = ALT;
    await open();
    await connect(ME);
    vote("5", 100, 0);
    wallet.refuses = "depositBatch";
    fireEvent.click(button("Submit vote (1 vote)"));
    await pass(1);
    await close();
    await connect(ALT);
    expect(shown()).toEqual(["9", "0", "100"]);
    await connect(ME);
    expect(shown()).toEqual(["0.01", "0", "0"]);
    expect(sent).toEqual([]);
    // and it follows what it holds from here
    hold({ [A]: 5n * ETHER });
    catchUp();
    void queries.invalidateQueries();
    await pass(1);
    expect(shown()).toEqual(["5", "100", "0"]);
  });
});

describe("A vote being set, not sent yet", () => {
  it("stays when a stake is made elsewhere, which takes the room left", async () => {
    await open();
    vote("5", 60, 0);
    hold({ [B]: ETHER });
    await arrive();
    expect(shown()).toEqual(["5", "60", "20"]);
    // and once more
    hold({ [B]: 2n * ETHER });
    await arrive();
    expect(shown()).toEqual(["5", "60", "40"]);
    await send("Update vote (1 vote)");
    expect(holding()).toEqual({ [A]: 3n * ETHER, [B]: 2n * ETHER });
  });

  it("gets a larger total only when there is no room left", async () => {
    await open();
    vote("5", 100, 0);
    hold({ [B]: ETHER });
    await arrive();
    expect(shown()).toEqual(["6", "83.33", "16.67"]);
  });

  it("keeps its total when what one held on another claim is redeemed elsewhere", async () => {
    hold({ [A]: 2n * ETHER, [B]: 2n * ETHER });
    catchUp();
    await open();
    setShare("A", 25);
    hold({ [A]: 2n * ETHER });
    await arrive();
    expect(shown()).toEqual(["4", "25", "0"]);
    await send("Update vote (1 withdrawal)");
    expect(holding()).toEqual({ [A]: ETHER });
  });

  it("doesn’t count the total the form starts at as a stake", async () => {
    await open();
    vote("0.01", 100, 0);
    hold({ [B]: 5n * ETHER });
    await arrive();
    expect(shown()).toEqual(["5.01", "0.2", "99.8"]);
  });

  it("stays a total that was typed first, before any share", async () => {
    await open();
    fireEvent.change(total(), { target: { value: "8" } });
    hold({ [A]: 2n * ETHER });
    await arrive();
    expect(shown()).toEqual(["8", "25", "0"]);
    expect(button("No changes to submit").disabled).toBe(true);
  });

  it("stays on top of the last one, while that one is still on its way", async () => {
    await open();
    vote("5", 50, 0);
    await send("Submit vote (1 vote)");
    expect(isClosed()).toBe(true);
    setShare("B", -25);
    catchUp();
    await pass(5);
    expect(shown()).toEqual(["5", "50", "-25"]);
    await send("Update vote (1 vote)");
    expect(sent[1]).toEqual({ by: ME, stake: { [B_NO]: (5n * ETHER) / 4n } });
  });

  it("gives way to what is held when nothing was set", async () => {
    hold({ [A]: 2n * ETHER });
    catchUp();
    await open();
    // a visit of a field sets nothing
    fireEvent.blur(share("A"));
    hold({ [A]: 3n * ETHER, [B]: ETHER });
    await arrive();
    expect(shown()).toEqual(["4", "75", "25"]);
  });
});

describe("Redeeming now, with a vote being set", () => {
  /** Redeems the whole stake on A or on B, with the button of its card. */
  const redeemAll = async (card: 0 | 1) => {
    fireEvent.click(screen.getAllByRole("button", { name: /^Redeem/ })[card]);
    fireEvent.click(screen.getByRole("button", { name: "Redeem stake" }));
    await pass(1);
    catchUp();
    await pass(5);
  };
  beforeEach(() => {
    hold({ [A]: 3n * ETHER, [B]: ETHER });
    catchUp();
  });

  it("leaves the rest of the vote as it was set", async () => {
    await open();
    fireEvent.change(total(), { target: { value: "8" } });
    await redeemAll(1);
    expect(holding()).toEqual({ [A]: 3n * ETHER });
    // 6 on A, as it was set
    expect(shown()).toEqual(["8", "75", "0"]);
    expect(button("Update vote (1 vote)").disabled).toBe(false);
  });

  it("doesn’t offer to stake again on the claim it was", async () => {
    await open();
    // its stake of 3 is a share of 7 that doesn't come out even
    vote("7", 90, 5);
    await redeemAll(0);
    expect(holding()).toEqual({ [B]: ETHER });
    expect(shown()).toEqual(["7", "0", "5"]);
    expect(button("Update vote (1 withdrawal)").disabled).toBe(false);
  });

  it("starts an item’s own page over from what is left", async () => {
    await open(<Values isAlone />);
    const amount = () => screen.getByLabelText<HTMLInputElement>(/Your stake/);
    fireEvent.change(amount(), { target: { value: "8" } });
    fireEvent.click(button("Redeem now"));
    fireEvent.click(screen.getByRole("button", { name: "50%" }));
    fireEvent.click(screen.getByRole("button", { name: "Redeem stake" }));
    await pass(1);
    catchUp();
    await pass(5);
    expect(amount().value).toBe("1.5");
    expect(button("No change to make").disabled).toBe(true);
  });
});

describe("Someone who connects a wallet", () => {
  it("keeps the vote they set before", async () => {
    wallet.account = undefined;
    await open();
    vote("5", 100, 0);
    await connect(ME);
    expect(shown()).toEqual(["5", "100", "0"]);
    await send("Submit vote (1 vote)");
    expect(holding()).toEqual({ [A]: 5n * ETHER });
  });

  it("keeps it beside what they hold already", async () => {
    hold({ [A]: ETHER, [B]: 2n * ETHER });
    catchUp();
    wallet.account = undefined;
    await open(<Values hasPerspectives />);
    vote("5", 40, 0);
    await connect(ME);
    expect(shown()).toEqual(["5", "40", "40"]);
    await send("Update vote (1 vote)");
    expect(sent).toEqual([{ by: ME, stake: { [A]: ETHER } }]);
  });

  it("sees their own vote when they set nothing", async () => {
    hold({ [A]: ETHER });
    catchUp();
    wallet.account = undefined;
    await open(<Values hasPerspectives />);
    expect(shown()).toEqual(["0.01", "75", "25"]);
    await connect(ME);
    expect(shown()).toEqual(["1", "100", "0"]);
  });

  it("keeps the side and the amount on an item’s own page", async () => {
    hold({ [A]: ETHER });
    catchUp();
    wallet.account = undefined;
    await open(<Values isAlone />);
    fireEvent.click(screen.getByRole("radio", { name: "FOR" }));
    fireEvent.change(screen.getByLabelText(/Your stake/), {
      target: { value: "5" },
    });
    await connect(ME);
    fireEvent.click(button("Add 4 tTRUST FOR"));
    await pass(2);
    expect(holding()).toEqual({ [A]: 5n * ETHER });
  });

  it("sees what they hold there when they picked no side", async () => {
    hold({ [A_NO]: ETHER });
    catchUp();
    wallet.account = undefined;
    await open(<Values isAlone />);
    fireEvent.change(screen.getByLabelText(/Your stake/), {
      target: { value: "5" },
    });
    await connect(ME);
    expect(
      screen.getByRole("radio", { name: "AGAINST", checked: true }),
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/Your stake/).value).toBe(
      "1",
    );
    expect(button("No change to make").disabled).toBe(true);
  });

  it("never sees what the account before held", async () => {
    hold({ [A]: 9n * ETHER });
    catchUp();
    await open();
    expect(shown()).toEqual(["9", "100", "0"]);
    // the other one's claims aren't read yet
    wallet.account = ALT;
    await act(async () => switchTo(ALT));
    expect(screen.queryByRole("spinbutton")).toBeNull();
    await pass(1);
    expect(shown()).toEqual(["0.01", "0", "0"]);
  });
});

describe("A page one left and comes back to", () => {
  it("never offers what was sent again, though it can’t be read", async () => {
    const leave = await open();
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    leave();
    catchUp();
    await pass(20);
    indexer.isListDown = true;
    await open();
    await pass(10);
    // what it knew was from before, and nothing is better than that
    expect(screen.queryByLabelText(/Your total stake/)).toBeNull();
    indexer.isListDown = false;
    void queries.invalidateQueries();
    await pass(1);
    expect(shown()).toEqual(["5", "100", "0"]);
    expect(button("No changes to submit").disabled).toBe(true);
  });
});

describe("A claim that is on two pages", () => {
  it("is closed on both until what was sent shows", async () => {
    const leave = await open();
    vote("5", 100, 0);
    await send("Submit vote (1 vote)");
    leave();
    await open(<Values isAlone />);
    expect(button("Syncing your stake…").disabled).toBe(true);
    catchUp();
    await pass(5);
    expect(button("No change to make").disabled).toBe(true);
    expect(sent).toHaveLength(1);
  });
});

describe("A page that can’t be read again", () => {
  it("keeps the vote being set", async () => {
    await open();
    vote("3", 60, -40);
    indexer.isDown = true;
    void queries.invalidateQueries();
    await pass(30);
    expect(shown()).toEqual(["3", "60", "-40"]);
    expect(button("Submit vote (2 votes)").disabled).toBe(false);
  });
});

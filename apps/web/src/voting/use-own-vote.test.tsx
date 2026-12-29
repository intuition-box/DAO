import { createAndKeepManagerKey } from "@intuition-box/core/delegation/account-setup";
import { deriveDelegationAccount } from "@intuition-box/core/delegation/delegation-account";
import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { FRAMEWORK } from "@intuition-box/core/delegation/framework";
import {
  buildManagerLink,
  signManagerLink,
} from "@intuition-box/core/delegation/manager-link";
import { keepManagerLink } from "@intuition-box/core/delegation/manager-link-store";
import { deriveVotingAccount } from "@intuition-box/core/delegation/voting-account";
import { INTUITION } from "@intuition-box/core/intuition/network";
import type { ScheduleTriple } from "@intuition-box/core/quests/schedule";
import {
  CHAIN,
  memoryKeyStorage,
  net,
  OTHER,
  OWNER,
  publishDelegation,
  resetNet,
  tripleOf,
  walletClientFor,
} from "@intuition-box/core/test/fake-network";
import { act, renderHook } from "@testing-library/react";
import {
  isAddressEqual,
  keccak256,
  parseEther,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MANAGER_LINK_CAP } from "@/delegation/use-account-setup";
import { wrapper } from "@/test/delegation-harness";

import { useOwnVote } from "./use-own-vote";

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
vi.mock("@intuition-box/core/delegation/manager-key-store", async (actual) =>
  (await import("@/test/delegation-harness")).keyStoreMock(actual),
);
vi.mock("@/lib/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/constants")>()),
  questAdmins: () => ["0x9999999999999999999999999999999999999999"],
}));

const ADMIN: Address = "0x9999999999999999999999999999999999999999";

const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
if (deployment.kind !== "deployed")
  throw new Error("the testnet manifest ships with the app");
const config = deployment.config;

const QUEST: Hex = keccak256(stringToHex("quest"));
const ENTRY: Hex = keccak256(stringToHex("entry"));
const FOR = tripleOf(ENTRY, config.bestOfId, QUEST);
const AGAINST: Hex = keccak256(stringToHex("against"));
const MIN = parseEther("0.001");

let va: Address;
let dm: Address;
let key: Address;

/** The wallet set up: voting account with a budget, DA with the key, the manager link kept in this browser. */
async function setUp() {
  va = (await deriveVotingAccount(CHAIN, OWNER.address)).address;
  const manager = await deriveDelegationAccount(CHAIN, OWNER.address, 1);
  dm = manager.address;
  key = (
    await createAndKeepManagerKey(CHAIN, OWNER.address, memoryKeyStorage())
  ).address;
  net.owners[va] = OWNER.address;
  net.owners[dm] = OWNER.address;
  net.signers[dm] = [OWNER.address, key];
  net.balances[va] = parseEther("5");
  net.balances[key] = parseEther("1");
  const link = await signManagerLink(
    walletClientFor(OWNER),
    await buildManagerLink({
      config,
      wallet: OWNER.address,
      capPerQuest: MANAGER_LINK_CAP,
      manager,
    }),
    CHAIN,
  );
  await keepManagerLink(CHAIN, OWNER.address, link, memoryKeyStorage());
}

/** The vault's answers for one quest entry, FOR and AGAINST, the owner holding `against` on the AGAINST side. */
function vault(against = 0n) {
  net.reads.triple = ({ args }) => [ENTRY, config.bestOfId, QUEST, args?.[0]];
  net.reads.getCounterIdFromTripleId = () => AGAINST;
  net.reads.getShares = ({ args }) =>
    isAddressEqual(args?.[0] as Address, OWNER.address) && args?.[1] === AGAINST
      ? against
      : 0n; // (owner, term, curve)
  net.reads.getBondingCurveConfig = () => ({ defaultCurveId: 1n });
  net.reads.getGeneralConfig = () => ({ minDeposit: MIN });
  net.reads.previewDeposit = ({ args }) => [args?.[2], 0n]; // shares = assets
}

const DAY = 86_400n;

/** The wallet carries OTHER's voice, on a quest whose delegation window is open. Returns its schedule. */
async function carry(): Promise<ScheduleTriple[]> {
  resetNet(OWNER.address);
  vault();
  Object.assign(net.reads, {
    isAdmin: ({ args }: { args?: readonly unknown[] }) => args?.[0] === ADMIN,
    getShares: ({ args }: { args?: readonly unknown[] }) =>
      args?.[0] === ADMIN ? 1n : 0n,
    isUsed: () => false,
    getVaultFees: () => ({ entryFee: 0n, exitFee: 0n, protocolFee: 0n }),
    getGeneralConfig: () => ({ feeDenominator: 10_000n, minDeposit: MIN }),
  });
  await publishDelegation(config, OTHER, OWNER.address);
  net.balances[net.members[OWNER.address].key.address] = parseEther("1");
  for (const { votingAccount } of Object.values(net.members))
    net.balances[votingAccount] = parseEther("5");
  const at = (label: string, time: bigint): ScheduleTriple => ({
    creator_id: ADMIN,
    predicate: { label },
    object: { label: String(time), data: String(time) },
    positions: [{ account_id: ADMIN, shares: "1" }],
  });
  return [
    at("starts_on", net.block - 4n * DAY),
    at("ends_on", net.block + 3n * DAY),
  ];
}

const hook = (meta: ScheduleTriple[] = []) =>
  renderHook(() => useOwnVote({ questId: QUEST, meta }), {
    wrapper: wrapper(),
  }).result.current;
const ONE = [{ termId: FOR, side: "for" as const, amount: parseEther("1") }];

beforeEach(async () => {
  resetNet(OWNER.address);
  vault();
  await setUp();
});

describe("useOwnVote: the own vote through the browser key (ADRs 0033, 0070, 0072)", () => {
  it("casts through the key, with no wallet popup", async () => {
    const prep = await hook().prepare(ONE);
    if (prep.kind !== "key")
      throw new Error(`not by the key: ${JSON.stringify(prep)}`);
    expect(prep.walletReason).toBeNull();
    const submitted = vi.fn<(hash: Hex) => void>();
    const result = await prep.cast({ submitted });
    expect(result.ok).toBe(true);
    expect(net.senders).toEqual(["key"]);
    expect(isAddressEqual(net.sent[0].to, FRAMEWORK.entryPoint)).toBe(true);
    // a wait that fails must not lose it (ADR 0176)
    expect(submitted.mock.calls).toEqual([[result.hash]]);
  });

  it("casts the voices it carries with it, and says what it sent too", async () => {
    const prep = await hook(await carry()).prepare(ONE);
    if (prep.kind !== "key")
      throw new Error(`not by the key: ${JSON.stringify(prep)}`);
    expect(prep.carried).toBe(1);
    const submitted = vi.fn<(hash: Hex) => void>();
    const result = await prep.cast({ submitted });
    expect(result.ok).toBe(true);
    expect(net.senders).toEqual(["key"]);
    expect(submitted.mock.calls).toEqual([[result.hash]]);
  });

  it("asks for a top-up when the key is low on gas, then goes through the key", async () => {
    net.balances[key] = 0n;
    const { prepare, topUpKey } = hook();
    expect(await prepare(ONE)).toMatchObject({ kind: "top-up", have: 0n });
    await act(async () => {
      await topUpKey(parseEther("1"));
    });
    expect(net.sent).toEqual([
      { to: key, value: parseEther("1"), data: undefined, gas: undefined },
    ]);
    net.balances[key] = parseEther("1");
    expect((await prepare(ONE)).kind).toBe("key");
  });

  it("hands the vote to the wallet with one line when the budget is short", async () => {
    net.balances[va] = parseEther("0.5");
    expect(await hook().prepare(ONE)).toEqual({
      kind: "wallet",
      reason:
        "Your voting account holds less than this vote: your wallet signs it",
    });
  });

  it("hands it to the wallet when the account is not set up", async () => {
    resetNet(OWNER.address);
    vault();
    expect(await hook().prepare(ONE)).toEqual({
      kind: "wallet",
      reason: "Your account is not set up: your wallet signs this vote",
    });
  });

  it("blocks a vote whose line the vault would refuse, sending nothing (ADR 0052)", async () => {
    vault(parseEther("1"));
    const prep = await hook().prepare(ONE);
    expect(prep).toMatchObject({
      kind: "blocked",
      carriedWait: false,
      blocked: [{ termId: FOR, reason: "holds-other-side" }],
    });
    expect(net.sent).toEqual([]);
  });
});

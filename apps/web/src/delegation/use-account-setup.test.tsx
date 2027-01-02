import { deriveDelegationAccount } from "@intuition-box/core/delegation/delegation-account";
import { loadQuestVoteEnforcer } from "@intuition-box/core/delegation/deployments";
import { FRAMEWORK } from "@intuition-box/core/delegation/framework";
import { loadManagerKey } from "@intuition-box/core/delegation/manager-key-store";
import { loadKeptManagerLink } from "@intuition-box/core/delegation/manager-link-store";
import { encodeManagerPublication } from "@intuition-box/core/delegation/publication";
import {
  decodeEnforcerTerms,
  TREE_TERMS_LENGTH,
} from "@intuition-box/core/delegation/quest-vote-enforcer";
import { deriveVotingAccount } from "@intuition-box/core/delegation/voting-account";
import { multivaultV2Abi } from "@intuition-box/core/intuition/abi";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { failedRead } from "@intuition-box/core/test/failed-read";
import {
  accountAtom,
  atomOf,
  CHAIN,
  memoryKeyStorage,
  net,
  OWNER,
  resetNet,
  tripleOf,
  type Sent,
} from "@intuition-box/core/test/fake-network";
import { earlierManagerLink } from "@intuition-box/core/test/older-terms";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  decodeFunctionData,
  getAddress,
  isAddressEqual,
  maxUint256,
  parseAbi,
  parseEther,
  size,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wrapper } from "@/test/delegation-harness";

import { useAccountSetup, type SetupProgress } from "./use-account-setup";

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
vi.mock(
  "@/intuition/ipfs-utils",
  async () => (await import("@/test/delegation-harness")).ipfsMock,
);
vi.mock("@intuition-box/core/delegation/manager-key-store", async (actual) =>
  (await import("@/test/delegation-harness")).keyStoreMock(actual),
);

const AMOUNTS = { budget: parseEther("5"), float: parseEther("1") };
const approveAbi = parseAbi([
  "function approve(address sender, uint8 approvalType)",
]);

let va: Address;
let dm: Address;

/**
 * The chain, as far as the setup moves it: a value transfer credits its
 * receiver (and a forward leaves the key), the SimpleFactory deploys the
 * voting account, the vault's `approve` logs the approval, the DA's
 * `handleOps` deploys it and adds the key.
 */
function simulateChain(tx: Sent, by: "wallet" | "key", from: Address) {
  {
    const value = tx.value ?? 0n;
    if (value > 0n) {
      net.balances[getAddress(tx.to)] =
        (net.balances[getAddress(tx.to)] ?? 0n) + value;
      if (by === "key") net.balances[from] = (net.balances[from] ?? 0n) - value;
    }
    if (isAddressEqual(tx.to, FRAMEWORK.simpleFactory))
      net.owners[va] = OWNER.address;
    if (isAddressEqual(tx.to, INTUITION.multivault) && tx.data) {
      const { args } = decodeFunctionData({ abi: approveAbi, data: tx.data });
      net.approvalLogs = [
        { blockNumber: 1n, logIndex: 0, args: { approvalType: args[1] } },
      ];
    }
    if (isAddressEqual(tx.to, FRAMEWORK.entryPoint) && tx.data) {
      const decoded = decodeFunctionData({
        abi: entryPoint07Abi,
        data: tx.data,
      });
      if (
        decoded.functionName === "handleOps" &&
        decoded.args[0].some((op) => isAddressEqual(op.sender, dm))
      ) {
        // the key submits the operation that adds it (ADR 0045's float first)
        net.owners[dm] = OWNER.address;
        net.signers[dm] = [OWNER.address, from];
      }
    }
  }
}

const storedKey = async () =>
  (await loadManagerKey(CHAIN, OWNER.address, memoryKeyStorage()))?.address ??
  null;

beforeEach(async () => {
  resetNet(OWNER.address);
  va = (await deriveVotingAccount(CHAIN, OWNER.address)).address;
  dm = (await deriveDelegationAccount(CHAIN, OWNER.address, 1)).address;
  net.onSend = simulateChain;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            tripleId: `0x${"ab".repeat(32)}`,
            atoms: ["delegation"],
            triple: true,
            transactions: [],
          }),
          { status: 200 },
        ),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

const loaded = async () => {
  const hook = renderHook(() => useAccountSetup(), { wrapper: wrapper() });
  await waitFor(() => expect(hook.result.current.status.kind).toBe("read"));
  return hook;
};

describe("useAccountSetup: the one-time setup in one guided sequence (ADRs 0042, 0065, 0070)", () => {
  it("plans a fresh wallet in four popups, each step naming who acts", async () => {
    const { result } = await loaded();
    const status = result.current.status;
    if (status.kind !== "read") throw new Error("not read");
    expect(status.setup.steps.map((s) => `${s.id}:${s.by}`)).toEqual([
      "create-key:key",
      "send-float-and-budget:wallet-tx",
      "deploy-voting-account:key",
      "forward-budget:key",
      "approve-deposit:wallet-tx",
      "sign-add-signer:wallet-signature",
      "submit-add-signer:key",
      "sign-manager-link:wallet-signature",
      "publish-manager-link:publisher",
    ]);
    expect(status.setup.popups).toBe(4);
    expect(status.setup.ready).toBe(false);
  });

  it("runs the sequence: the wallet sends two transactions and signs twice, the key the rest, the publisher shares the link", async () => {
    const { result } = await loaded();
    const events: Array<[string, string]> = [];
    const onProgress: SetupProgress = (id, event) =>
      events.push([id, event.phase]);
    await act(() => result.current.run({ amounts: AMOUNTS }, onProgress));

    expect(net.senders).toEqual(["wallet", "key", "key", "wallet", "key"]);
    expect(net.sent[0]).toMatchObject({
      value: AMOUNTS.budget + AMOUNTS.float,
    });
    expect(net.balances[va]).toBe(AMOUNTS.budget);
    expect(net.signers[dm]).toHaveLength(2);
    const kept = await loadKeptManagerLink(
      CHAIN,
      OWNER.address,
      memoryKeyStorage(),
    );
    expect(kept?.published).toBe(true);
    expect(kept?.link.delegate).toBe(dm);
    expect(
      events.filter(([, phase]) => phase === "done").map(([id]) => id),
    ).toEqual([
      "create-key",
      "send-float-and-budget",
      "deploy-voting-account",
      "forward-budget",
      "approve-deposit",
      "sign-add-signer",
      "submit-add-signer",
      "sign-manager-link",
      "publish-manager-link",
    ]);

    await waitFor(() =>
      expect(result.current.status).toMatchObject({
        setup: { ready: true, steps: [] },
      }),
    );
  });

  it("publishes from the wallet when the Quest publisher does not answer: a wallet with no atom yet is set up in one run, each term created once (ADR 0053)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    // the vault holds only what the run creates, and refuses an atom it holds
    const created: Hex[] = [];
    net.reads.isTermCreated = (r) => created.some((id) => id === r.args?.[0]);
    net.onSend = (tx, by, from) => {
      if (isAddressEqual(tx.to, INTUITION.multivault) && tx.data) {
        const call = decodeFunctionData({
          abi: multivaultV2Abi,
          data: tx.data,
        });
        if (call.functionName === "createAtoms") {
          const atoms = call.args[0].map(atomOf);
          if (atoms.some((id) => created.includes(id)))
            throw new Error("MultiVault_AtomExists");
          created.push(...atoms);
        }
        if (call.functionName === "createTriples") {
          const [subjects, predicates, objects] = call.args;
          created.push(
            ...subjects.map((s, i) => tripleOf(s, predicates[i], objects[i])),
          );
        }
        if (call.functionName !== "approve") return;
      }
      simulateChain(tx, by, from);
    };
    const { result } = await loaded();
    await result.current.run({ amounts: AMOUNTS });

    // the link's atom, the wallet's and the voting account's, and two triples
    expect(created).toHaveLength(5);
    expect(new Set(created).size).toBe(created.length);
    expect(created).toEqual(
      expect.arrayContaining([accountAtom(OWNER.address), accountAtom(va)]),
    );
    expect(
      (await loadKeptManagerLink(CHAIN, OWNER.address, memoryKeyStorage()))
        ?.published,
    ).toBe(true);
  });

  it("resumes where it stopped: a refused approval leaves the next run with the approval and what follows", async () => {
    const { result } = await loaded();
    net.callError = null;
    const failing = net.onSend;
    net.onSend = (tx, by, from) => {
      failing?.(tx, by, from);
      // the approval is the fifth transaction: it is refused before the wallet sends it
      if (net.sent.length === 3)
        net.callError = new Error("execution reverted: refused");
    };
    await expect(result.current.run({ amounts: AMOUNTS })).rejects.toThrow(
      "refused",
    );
    net.callError = null;
    net.onSend = failing;

    const again = await loaded();
    const status = again.result.current.status;
    if (status.kind !== "read") throw new Error("not read");
    expect(status.setup.steps.map((s) => s.id)).toEqual([
      "approve-deposit",
      "sign-add-signer",
      "submit-add-signer",
      "sign-manager-link",
      "publish-manager-link",
    ]);
    expect(status.setup.popups).toBe(3);
  });

  it("signs the manager link with no cap per quest: the budget is the bound (ADR 0073)", async () => {
    const { result } = await loaded();
    await result.current.run({ amounts: AMOUNTS });
    const kept = await loadKeptManagerLink(
      CHAIN,
      OWNER.address,
      memoryKeyStorage(),
    );
    const terms = kept ? decodeEnforcerTerms(kept.link.caveats[0].terms) : null;
    expect(terms).toMatchObject({
      kind: "manager-link",
      capPerQuest: maxUint256,
      wallet: OWNER.address,
      manager: dm,
    });
  });

  it("signs the manager link in the 224-byte terms, at depth 8 on the live tree (ADRs 0159, 0168)", async () => {
    const { result } = await loaded();
    await result.current.run({ amounts: AMOUNTS });
    const kept = await loadKeptManagerLink(
      CHAIN,
      OWNER.address,
      memoryKeyStorage(),
    );
    const terms = kept?.link.caveats[0].terms;
    expect(terms && size(terms)).toBe(TREE_TERMS_LENGTH);
    expect(terms && decodeEnforcerTerms(terms)).toMatchObject({
      kind: "manager-link",
      capPerQuest: maxUint256,
      manager: dm,
      maxDepth: 8n,
      snapshotRoot: zeroHash,
    });
  });

  it("asks the enforcer to read the terms first, and moves and signs nothing when it can’t (ADR 0195)", async () => {
    const reverted = await failedRead({ reverts: "0x" });
    net.reads.getTermsInfo = () => {
      throw reverted;
    };
    const { result } = await loaded();
    await expect(result.current.run({ amounts: AMOUNTS })).rejects.toThrow(
      "Delegation is not available on this network yet: your wallet can still vote",
    );
    expect(net.sent).toEqual([]);
    expect(
      await loadKeptManagerLink(CHAIN, OWNER.address, memoryKeyStorage()),
    ).toBeNull();
  });

  it("asks before a run that signs no link too: a member whose budget is gone sends nothing (ADR 0195)", async () => {
    const reverted = await failedRead({ reverts: "0x" });
    const { result } = await loaded();
    await act(() => result.current.run({ amounts: AMOUNTS }));
    // the link is signed and shared: all that is left is to fund the voting account again
    net.balances[va] = 0n;
    const sent = net.sent.length;
    net.reads.getTermsInfo = () => {
      throw reverted;
    };
    await act(async () => {
      await expect(result.current.run({ amounts: AMOUNTS })).rejects.toThrow(
        "Delegation is not available on this network yet: your wallet can still vote",
      );
    });
    expect(net.sent).toHaveLength(sent);
  });

  it("signs no new manager link while one signed for an earlier version is live: the run stops before its first step (ADR 0207)", async () => {
    const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
    if (deployment.kind !== "deployed")
      throw new Error("the 13579 manifest is the fixture");
    const earlier = await earlierManagerLink(deployment.config, OWNER, dm);
    net.managerLinkRows.push({
      creator: OWNER.address,
      description: encodeManagerPublication({
        chainId: CHAIN,
        kind: "manager-link",
        from: OWNER.address,
        to: OWNER.address,
        delegation: earlier,
      }).description,
    });
    const { result } = await loaded();
    await expect(result.current.run({ amounts: AMOUNTS })).rejects.toThrow(
      "A manager link you signed for an earlier version of the app is still live: revoke everything on your profile’s delegation account card, then set up again",
    );
    expect(net.sent).toEqual([]);
    expect(await storedKey()).toBeNull();
  });

  it("runs once that earlier link is revoked", async () => {
    const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
    if (deployment.kind !== "deployed")
      throw new Error("the 13579 manifest is the fixture");
    const earlier = await earlierManagerLink(deployment.config, OWNER, dm);
    net.managerLinkRows.push({
      creator: OWNER.address,
      description: encodeManagerPublication({
        chainId: CHAIN,
        kind: "manager-link",
        from: OWNER.address,
        to: OWNER.address,
        delegation: earlier,
      }).description,
    });
    net.disabled.add(earlier.hash.toLowerCase());
    const { result } = await loaded();
    await act(() => result.current.run({ amounts: AMOUNTS }));
    expect(
      (await loadKeptManagerLink(CHAIN, OWNER.address, memoryKeyStorage()))
        ?.published,
    ).toBe(true);
  });

  it("does not block a wallet whose own link counts: beside an earlier live link, a run that signs no link funds the voting account again (ADR 0207)", async () => {
    const deployment = loadQuestVoteEnforcer(CHAIN, INTUITION.multivault);
    if (deployment.kind !== "deployed")
      throw new Error("the 13579 manifest is the fixture");
    const { result } = await loaded();
    await act(() => result.current.run({ amounts: AMOUNTS }));
    // the wallet's link is signed and shared; one signed for an earlier
    // version is live beside it, and the budget is gone
    const earlier = await earlierManagerLink(deployment.config, OWNER, dm);
    net.managerLinkRows.push({
      creator: OWNER.address,
      description: encodeManagerPublication({
        chainId: CHAIN,
        kind: "manager-link",
        from: OWNER.address,
        to: OWNER.address,
        delegation: earlier,
      }).description,
    });
    net.balances[va] = 0n;
    await act(() => result.current.run({ amounts: AMOUNTS }));
    expect(net.balances[va]).toBe(AMOUNTS.budget);
  });

  it("tops up the key from the wallet: one transfer", async () => {
    const { result } = await loaded();
    await act(() => result.current.run({ amounts: AMOUNTS }));
    const key = await storedKey();
    if (!key) throw new Error("no key");
    const before = net.sent.length;
    await act(() => result.current.topUpKey(parseEther("1")));
    expect(net.sent.slice(before)).toEqual([
      { to: key, value: parseEther("1"), data: undefined, gas: undefined },
    ]);
  });

  it("has nothing to read without a wallet", () => {
    resetNet(undefined);
    const { result } = renderHook(() => useAccountSetup(), {
      wrapper: wrapper(),
    });
    expect(result.current.status).toEqual({ kind: "no-wallet" });
  });
});

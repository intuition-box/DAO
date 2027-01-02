// @vitest-environment node
import type { Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  createWalletClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodePacked,
  hashTypedData,
  parseAbi,
  parseEther,
  recoverAddress,
  verifyTypedData,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type Log,
  type TransactionReceipt,
} from "viem";
import { entryPoint07Abi } from "viem/account-abstraction";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { olderTerms } from "../test/older-terms";
import type { ManagerLinkReader } from "./active-manager";
import {
  deriveDelegationAccount,
  type DelegationAccount,
} from "./delegation-account";
import {
  buildDelegation,
  buildRelay,
  delegationTerms,
  expiryOf,
} from "./delegations";
import {
  FOLLOW_GAS_PER_DELEGATION,
  planFollow,
  runFollow,
  type FollowContext,
  type FollowInput,
} from "./follow";
import { FRAMEWORK } from "./framework";
import {
  keyAccount,
  signDelegationWithKey,
  type ManagerKey,
} from "./manager-key";
import {
  buildManagerLink,
  delegateLinkOf,
  managerLinkHash,
  signManagerLink,
  type DelegateLink,
} from "./manager-link";
import {
  encodeTreeTerms,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { delegationTypedData, type SignedDelegation } from "./signing";
import {
  userOpHash,
  type PackedUserOp,
  type Submitter,
} from "./user-operation";

const CHAIN = 13579;
/** `packages/core/deployments/13579.json`: the enforcer with the delegate link (ADR 0039) and the collection. */
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6",
  enforcer: "0xEF4bf8cD70729BD1121011D25b58830fD52328C6",
  daoId: null,
  collectionId:
    "0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659",
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};
const QUEST: Hex = `0x${"0a".repeat(32)}`;

// Throwaway keys, used only to sign offline in this test.
const OWNER = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const DELEGATE = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const GIVER = privateKeyToAccount(
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
);
const KEY: ManagerKey = {
  privateKey:
    "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  address: privateKeyToAccount(
    "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  ).address,
};
const DIGEST: Hex = `0x${"ab".repeat(32)}`;
const TX: Hex = `0x${"77".repeat(32)}`;

const walletOf = (account: PrivateKeyAccount) =>
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("signing is local: no request reaches the network");
      },
    }),
  });

const dm = (wallet: Address, version: number) =>
  deriveDelegationAccount(CHAIN, wallet, version);
const ownerDm = await dm(OWNER.address, 1);
const delegateV1 = await dm(DELEGATE.address, 1);
const delegateV2 = await dm(DELEGATE.address, 2);
const giverDm = await dm(GIVER.address, 1);

/** A manager link of `account`'s wallet to `manager`, signed by the wallet. */
async function linkOf(
  account: PrivateKeyAccount,
  manager: DelegationAccount,
  salt: Hex = "0x01",
): Promise<SignedDelegation> {
  const unsigned = await buildManagerLink({
    config: CONFIG,
    wallet: account.address,
    capPerQuest: parseEther("5"),
    manager,
    salt,
  });
  return signManagerLink(walletOf(account), unsigned, CONFIG);
}

async function delegateLink(
  wallet: Address,
  link: Delegation,
): Promise<DelegateLink> {
  const result = await delegateLinkOf(CONFIG, wallet, link);
  if (!result.ok) throw new Error(result.reason);
  return result.delegateLink;
}

const ownerLink = await linkOf(OWNER, ownerDm);
const delegateLinkV1 = await linkOf(DELEGATE, delegateV1);
const delegateLinkV2 = await linkOf(DELEGATE, delegateV2, "0x02");

/** The owner's delegation to the delegate's DA v1, naming its v1 link, with an expiry. */
const toV1 = await signDelegationWithKey(
  KEY,
  buildDelegation({
    config: CONFIG,
    managerLink: ownerLink,
    delegateManager: delegateV1.address,
    delegateLink: await delegateLink(DELEGATE.address, delegateLinkV1),
    domainId: QUEST,
    capPerQuest: parseEther("0.3"),
    expiresAt: 2_000_000_000n,
  }),
  CHAIN,
);

/** A voice the giver's DA gave the owner's DA, and the owner's relay of it to the delegate's DA v1. */
const giverLink = await linkOf(GIVER, giverDm);
const fromGiver = buildDelegation({
  config: CONFIG,
  managerLink: giverLink,
  delegateManager: ownerDm.address,
  delegateLink: await delegateLink(OWNER.address, ownerLink),
  domainId: CONFIG.collectionId,
  capPerQuest: parseEther("1"),
});
const relayToV1 = await signDelegationWithKey(
  KEY,
  buildRelay({
    config: CONFIG,
    parent: fromGiver,
    carrierManager: ownerDm.address,
    nextManager: delegateV1.address,
    delegateLink: await delegateLink(DELEGATE.address, delegateLinkV1),
    domainId: QUEST,
    capPerQuest: parseEther("0.5"),
  }),
  CHAIN,
);

/** The chain at the network boundary. */
function chainOf({
  disabled = [],
  balance = parseEther("1"),
  revert,
  now = 1_900_000_000n,
}: { disabled?: Hex[]; balance?: bigint; revert?: Hex; now?: bigint } = {}) {
  const isDisabled = (hash: Hex) =>
    disabled.some((d) => d.toLowerCase() === hash.toLowerCase());
  const readContract = vi.fn<
    (call: {
      functionName: string;
      args?: readonly unknown[];
    }) => Promise<unknown>
  >(async ({ functionName, args }) => {
    if (functionName === "disabledDelegations")
      return isDisabled(args![0] as Hex); // `disabledDelegations(bytes32)`
    if (functionName === "getNonce") return 4n;
    if (functionName === "getPackedUserOperationTypedDataHash") return DIGEST;
    throw new Error(`unexpected read ${functionName}`);
  });
  const call = vi.fn<() => Promise<{ data: Hex }>>(async () => {
    if (revert)
      throw Object.assign(new Error("execution reverted"), { data: revert });
    return { data: "0x" as Hex };
  });
  const client = {
    readContract,
    call,
    verifyTypedData: vi.fn<typeof verifyTypedData>(verifyTypedData),
    estimateFeesPerGas: vi.fn<
      () => Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }>
    >(async () => ({
      maxFeePerGas: 1_000_000_000n,
      maxPriorityFeePerGas: 0n,
    })),
    getBalance: vi.fn<() => Promise<bigint>>(async () => balance),
    getBlock: vi.fn<() => Promise<{ timestamp: bigint }>>(async () => ({
      timestamp: now,
    })),
  };
  // the follow reaches the chain only through these six methods
  return {
    client: client as unknown as FollowContext["client"],
    readContract,
    call,
    getBlock: client.getBlock,
  };
}

const readerOf = (links: Record<Address, SignedDelegation[]>) => ({
  managerLinksOf: vi.fn<ManagerLinkReader["managerLinksOf"]>(
    async (wallet) => links[wallet] ?? [],
  ),
});

/** The delegate moved: its v1 link disabled, a live link to v2. */
const moved = { [DELEGATE.address]: [delegateLinkV1, delegateLinkV2] };
const movedDisabled = [managerLinkHash(delegateLinkV1)];

function ctxOf(
  links: Record<Address, SignedDelegation[]>,
  chain = chainOf(),
): FollowContext {
  return {
    config: CONFIG,
    client: chain.client,
    links: readerOf(links),
    managerLink: ownerLink,
  };
}

const coreAbi = parseAbi([
  "struct Caveat { address enforcer; bytes terms; bytes args; }",
  "struct Delegation { address delegate; address delegator; bytes32 authority; Caveat[] caveats; uint256 salt; bytes signature; }",
  "function disableDelegation(Delegation delegation)",
]);
const opOf = (data: Hex): PackedUserOp => {
  const { args } = decodeFunctionData({ abi: entryPoint07Abi, data });
  // handleOps(ops, beneficiary): the single op a revocation sends
  return (args[0] as readonly PackedUserOp[])[0];
};

/** A submitter whose receipt reports the operation's outcome. */
function submitterOf(
  outcome: { success: boolean; reason?: Hex } = { success: true },
) {
  const send = vi.fn<Submitter["send"]>(async ({ data }) => {
    const op = opOf(data);
    const hash = userOpHash(CHAIN, op);
    const logs: Log[] = [];
    if (outcome.reason) {
      logs.push({
        address: FRAMEWORK.entryPoint,
        topics: encodeEventTopics({
          abi: entryPoint07Abi,
          eventName: "UserOperationRevertReason",
          args: { userOpHash: hash, sender: op.sender },
        }),
        data: encodeAbiParameters(
          [{ type: "uint256" }, { type: "bytes" }],
          [op.nonce, outcome.reason],
        ),
      } as unknown as Log); // a receipt log: only address, topics and data are read
    }
    logs.push({
      address: FRAMEWORK.entryPoint,
      topics: encodeEventTopics({
        abi: entryPoint07Abi,
        eventName: "UserOperationEvent",
        args: { userOpHash: hash, sender: op.sender, paymaster: zeroAddress },
      }),
      data: encodeAbiParameters(
        [
          { type: "uint256" },
          { type: "bool" },
          { type: "uint256" },
          { type: "uint256" },
        ],
        [op.nonce, outcome.success, 0n, 0n],
      ),
    } as unknown as Log); // as above
    // a receipt carries more fields; runUserOp reads status and logs
    return {
      hash: TX,
      receipt: { status: "success", logs } as unknown as TransactionReceipt,
    };
  });
  const submitter: Submitter = { address: KEY.address, send };
  return { submitter, send };
}

const mine = (
  delegation: SignedDelegation,
  extra: Partial<FollowInput> = {},
): FollowInput => ({
  delegation,
  delegateWallet: DELEGATE.address,
  ...extra,
});

/** `signed` with other caveats, signed again by the key. */
const withCaveats = (
  signed: SignedDelegation,
  caveats: Delegation["caveats"],
) => signDelegationWithKey(KEY, { ...signed, caveats, signature: "0x" }, CHAIN);

describe("planFollow", () => {
  it("is up-to-date when the delegate’s active DA and link are the ones the delegation names", async () => {
    const plan = await planFollow(
      ctxOf({ [DELEGATE.address]: [delegateLinkV1] }),
      [mine(toV1)],
    );
    expect(plan).toEqual([{ kind: "up-to-date", delegation: toV1 }]);
  });

  it("follows a delegate that moved to DA v2: same terms, the new DA and link, a fresh salt", async () => {
    const [item] = await planFollow(
      ctxOf(moved, chainOf({ disabled: movedDisabled })),
      [mine(toV1)],
    );
    expect(item.kind).toBe("follow");
    if (item.kind !== "follow") return;
    const { next } = item;
    expect(next.delegate).toBe(delegateV2.address);
    expect(next.delegator).toBe(toV1.delegator);
    expect(next.authority).toBe(toV1.authority);
    expect(next.salt).not.toBe(toV1.salt);
    expect(next.signature).toBe("0x");
    const terms = delegationTerms(next, CONFIG);
    const old = delegationTerms(toV1, CONFIG);
    expect(terms).toEqual({
      ...old,
      delegateLink: managerLinkHash(delegateLinkV2),
    });
    expect(expiryOf(next)).toBe(2_000_000_000n);
    expect(item.manager).toEqual(delegateV2);
  });

  it("follows a relay keeping its authority, domain and cap", async () => {
    const [item] = await planFollow(
      ctxOf(moved, chainOf({ disabled: movedDisabled })),
      [mine(relayToV1, { parent: fromGiver })],
    );
    expect(item.kind).toBe("follow");
    if (item.kind !== "follow") return;
    expect(item.next.authority).toBe(relayToV1.authority);
    expect(item.next.authority).toBe(getDelegationHashOffchain(fromGiver));
    expect(item.next.delegate).toBe(delegateV2.address);
    expect(delegationTerms(item.next, CONFIG)).toEqual({
      ...delegationTerms(relayToV1, CONFIG),
      delegateLink: managerLinkHash(delegateLinkV2),
    });
    expect(expiryOf(item.next)).toBeNull();
  });

  it("follows a relay keeping its expiry: the new relay ends when the old one did (ADR 0012)", async () => {
    const expiring = await signDelegationWithKey(
      KEY,
      buildRelay({
        config: CONFIG,
        parent: fromGiver,
        carrierManager: ownerDm.address,
        nextManager: delegateV1.address,
        delegateLink: await delegateLink(DELEGATE.address, delegateLinkV1),
        capPerQuest: parseEther("0.5"),
        expiresAt: 2_000_000_000n,
      }),
      CHAIN,
    );
    const [item] = await planFollow(
      ctxOf(moved, chainOf({ disabled: movedDisabled })),
      [mine(expiring, { parent: fromGiver })],
    );
    expect(item.kind === "follow" && expiryOf(item.next)).toBe(2_000_000_000n);
  });

  it("follows when the delegate re-linked the same DA: the old link is dead (ADR 0039)", async () => {
    const relinked = await linkOf(DELEGATE, delegateV1, "0x03");
    const ctx = ctxOf(
      { [DELEGATE.address]: [delegateLinkV1, relinked] },
      chainOf({ disabled: movedDisabled }),
    );
    const [item] = await planFollow(ctx, [mine(toV1)]);
    expect(item.kind).toBe("follow");
    if (item.kind !== "follow") return;
    expect(item.next.delegate).toBe(delegateV1.address);
    expect(delegationTerms(item.next, CONFIG)?.delegateLink).toBe(
      managerLinkHash(relinked),
    );
  });

  it("does nothing on an ambiguous active DA, and says so", async () => {
    const [item] = await planFollow(ctxOf(moved), [mine(toV1)]);
    expect(item).toEqual({ kind: "ambiguous", delegation: toV1 });
  });

  it("waits when the delegate disabled its link without signing a new one (ADR 0039)", async () => {
    const ctx = ctxOf(
      { [DELEGATE.address]: [delegateLinkV1] },
      chainOf({ disabled: movedDisabled }),
    );
    const [item] = await planFollow(ctx, [mine(toV1)]);
    expect(item).toEqual({ kind: "unlinked", delegation: toV1 });
  });

  it("adds the check once a delegate that had not onboarded signs its first link (ADR 0039)", async () => {
    const unlinked = await signDelegationWithKey(
      KEY,
      buildDelegation({
        config: CONFIG,
        managerLink: ownerLink,
        delegateManager: delegateV1.address,
        delegateLink: null,
        domainId: QUEST,
        capPerQuest: parseEther("0.3"),
      }),
      CHAIN,
    );
    expect((await planFollow(ctxOf({}), [mine(unlinked)]))[0]).toEqual({
      kind: "up-to-date",
      delegation: unlinked,
    });
    const [item] = await planFollow(
      ctxOf({ [DELEGATE.address]: [delegateLinkV1] }),
      [mine(unlinked)],
    );
    expect(item.kind).toBe("follow");
    if (item.kind !== "follow") return;
    expect(delegationTerms(item.next, CONFIG)?.delegateLink).toBe(
      managerLinkHash(delegateLinkV1),
    );
  });

  it("follows a delegation that names the delegate’s live link but another of its DAs", async () => {
    const elsewhere = await signDelegationWithKey(
      KEY,
      buildDelegation({
        config: CONFIG,
        managerLink: ownerLink,
        delegateManager: delegateV2.address,
        delegateLink: await delegateLink(DELEGATE.address, delegateLinkV1),
        domainId: QUEST,
        capPerQuest: parseEther("0.3"),
      }),
      CHAIN,
    );
    const [item] = await planFollow(
      ctxOf({ [DELEGATE.address]: [delegateLinkV1] }),
      [mine(elsewhere)],
    );
    expect(item.kind === "follow" && item.next.delegate).toBe(
      delegateV1.address,
    );
  });

  it("waits when a delegation names no link and a DA that is not the default one, for a delegate with no live link (ADR 0039)", async () => {
    const toV2 = await signDelegationWithKey(
      KEY,
      buildDelegation({
        config: CONFIG,
        managerLink: ownerLink,
        delegateManager: delegateV2.address,
        delegateLink: null,
        domainId: QUEST,
        capPerQuest: parseEther("0.3"),
      }),
      CHAIN,
    );
    expect((await planFollow(ctxOf({}), [mine(toV2)]))[0]).toEqual({
      kind: "unlinked",
      delegation: toV2,
    });
  });

  it("reports an unknown wallet when the delegate’s wallet is not known or does not own the delegate DA", async () => {
    const ctx = ctxOf(moved);
    expect(
      (await planFollow(ctx, [mine(toV1, { delegateWallet: null })]))[0],
    ).toEqual({ kind: "unknown-wallet", delegation: toV1 });
    expect(
      (
        await planFollow(ctx, [mine(toV1, { delegateWallet: GIVER.address })])
      )[0],
    ).toEqual({
      kind: "unknown-wallet",
      delegation: toV1,
    });
  });

  it("skips a delegation already disabled", async () => {
    const ctx = ctxOf(
      moved,
      chainOf({ disabled: [...movedDisabled, toV1.hash] }),
    );
    expect((await planFollow(ctx, [mine(toV1)]))[0]).toEqual({
      kind: "disabled",
      delegation: toV1,
    });
  });

  it("does not follow an expired delegation: the chain’s clock, not the browser’s, decides", async () => {
    // toV1 expires at 2_000_000_000: valid while block.timestamp < expiresAt (TimestampEnforcer)
    const atExpiry = chainOf({ disabled: movedDisabled, now: 2_000_000_000n });
    expect((await planFollow(ctxOf(moved, atExpiry), [mine(toV1)]))[0]).toEqual(
      { kind: "expired", delegation: toV1 },
    );
    expect(atExpiry.getBlock).toHaveBeenCalled();
    const before = chainOf({ disabled: movedDisabled, now: 1_999_999_999n });
    expect((await planFollow(ctxOf(moved, before), [mine(toV1)]))[0].kind).toBe(
      "follow",
    );
  });

  it("refuses a relay handed in without its parent", async () => {
    await expect(
      planFollow(ctxOf(moved, chainOf({ disabled: movedDisabled })), [
        mine(relayToV1),
      ]),
    ).rejects.toThrow(/parent/);
  });

  it("refuses a relay handed in with a delegation that is not its parent: the new relay would stand on another voice", async () => {
    const otherVoice = buildDelegation({
      config: CONFIG,
      managerLink: giverLink,
      delegateManager: ownerDm.address,
      delegateLink: await delegateLink(OWNER.address, ownerLink),
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther("1"),
    });
    await expect(
      planFollow(ctxOf(moved, chainOf({ disabled: movedDisabled })), [
        mine(relayToV1, { parent: otherVoice }),
      ]),
    ).rejects.toThrow(/parent/);
  });

  it("refuses a delegation another delegation account signed", async () => {
    const giversOwn = await signDelegationWithKey(KEY, fromGiver, CHAIN);
    await expect(
      planFollow(ctxOf(moved, chainOf({ disabled: movedDisabled })), [
        mine(giversOwn),
      ]),
    ).rejects.toThrow(/is not the user's delegation account/);
  });

  it.each([
    [
      "a second before which it is not valid",
      (signed: SignedDelegation) => [
        signed.caveats[0],
        {
          enforcer: FRAMEWORK.enforcers.timestamp,
          terms: encodePacked(["uint128", "uint128"], [1_000n, 2_000_000_000n]),
          args: "0x" as Hex,
        },
      ],
    ],
    [
      "a caveat the app does not sign",
      (signed: SignedDelegation) => [
        ...signed.caveats,
        {
          enforcer: FRAMEWORK.enforcers.redeemer,
          terms: "0x" as Hex,
          args: "0x" as Hex,
        },
      ],
    ],
  ])(
    "refuses a delegation with %s: the new one would be signed without it",
    async (_label, caveats) => {
      const signed = await withCaveats(toV1, caveats(toV1));
      await expect(
        planFollow(ctxOf(moved, chainOf({ disabled: movedDisabled })), [
          mine(signed),
        ]),
      ).rejects.toThrow(
        "The delegation carries caveats the follow cannot rebuild",
      );
    },
  );

  describe("the follow signs the terms again, at the depth it reads (ADR 0168)", () => {
    const onTree = async (domainId: Hex) =>
      signDelegationWithKey(
        KEY,
        buildDelegation({
          config: CONFIG,
          managerLink: ownerLink,
          delegateManager: delegateV1.address,
          delegateLink: await delegateLink(DELEGATE.address, delegateLinkV1),
          domainId,
          capPerQuest: parseEther("0.3"),
        }),
        CHAIN,
      );
    /** `signed` with its QuestVoteEnforcer terms replaced, signed again by the key. */
    const withTerms = (signed: SignedDelegation, terms: Hex) =>
      withCaveats(signed, [
        { ...signed.caveats[0], terms },
        ...signed.caveats.slice(1),
      ]);
    const onCollection = {
      wallet: OWNER.address,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther("0.3"),
      manager: zeroAddress,
    };
    const plan = (delegation: SignedDelegation, parent?: Delegation) =>
      planFollow(ctxOf(moved, chainOf({ disabled: movedDisabled })), [
        mine(delegation, { parent }),
      ]);

    it("is followed at the same depth, on the live tree, to the new DA and link", async () => {
      for (const [domainId, maxDepth] of [
        [CONFIG.collectionId, 8n],
        [QUEST, 0n],
      ] as const) {
        const [item] = await plan(await onTree(domainId));
        expect(item.kind).toBe("follow");
        if (item.kind !== "follow") return;
        expect(item.next.caveats[0].terms).toBe(
          encodeTreeTerms({
            wallet: OWNER.address,
            domainId,
            capPerQuest: parseEther("0.3"),
            manager: zeroAddress,
            delegateLink: managerLinkHash(delegateLinkV2),
            maxDepth,
            snapshotRoot: zeroHash,
          }),
        );
      }
    });

    it("keeps a depth the app does not sign today: the new delegation reaches what the old one reached", async () => {
      const signed = await withTerms(
        await onTree(CONFIG.collectionId),
        encodeTreeTerms({
          ...onCollection,
          delegateLink: managerLinkHash(delegateLinkV1),
          maxDepth: 3n,
          snapshotRoot: zeroHash,
        }),
      );
      const [item] = await plan(signed);
      expect(item.kind === "follow" && item.next.caveats[0].terms).toBe(
        encodeTreeTerms({
          ...onCollection,
          delegateLink: managerLinkHash(delegateLinkV2),
          maxDepth: 3n,
          snapshotRoot: zeroHash,
        }),
      );
    });

    it("signs no 160-byte delegation again: the enforcer reads none, so the follow has no depth to keep (ADR 0196)", async () => {
      const signed = await withTerms(
        await onTree(CONFIG.collectionId),
        olderTerms(160, {
          ...onCollection,
          delegateLink: managerLinkHash(delegateLinkV1),
        }),
      );
      await expect(plan(signed)).rejects.toThrow(
        "The delegation carries no QuestVoteEnforcer delegation terms of this deployment",
      );
    });

    it("a relay is followed the same way", async () => {
      const relay = await signDelegationWithKey(
        KEY,
        buildRelay({
          config: CONFIG,
          parent: fromGiver,
          carrierManager: ownerDm.address,
          nextManager: delegateV1.address,
          delegateLink: await delegateLink(DELEGATE.address, delegateLinkV1),
          domainId: QUEST,
          capPerQuest: parseEther("0.5"),
        }),
        CHAIN,
      );
      const [item] = await plan(relay, fromGiver);
      expect(item.kind === "follow" && item.next.caveats[0].terms).toBe(
        encodeTreeTerms({
          wallet: GIVER.address,
          domainId: QUEST,
          capPerQuest: parseEther("0.5"),
          manager: zeroAddress,
          delegateLink: managerLinkHash(delegateLinkV2),
          maxDepth: 0n,
          snapshotRoot: zeroHash,
        }),
      );
    });

    it("a relay keeps a depth the app does not sign today, as a delegation does", async () => {
      const relay = await signDelegationWithKey(
        KEY,
        buildRelay({
          config: CONFIG,
          parent: fromGiver,
          carrierManager: ownerDm.address,
          nextManager: delegateV1.address,
          delegateLink: await delegateLink(DELEGATE.address, delegateLinkV1),
          capPerQuest: parseEther("0.5"),
          maxDepth: 3n,
        }),
        CHAIN,
      );
      const [item] = await plan(relay, fromGiver);
      expect(item.kind === "follow" && item.next.caveats[0].terms).toBe(
        encodeTreeTerms({
          wallet: GIVER.address,
          domainId: CONFIG.collectionId,
          capPerQuest: parseEther("0.5"),
          manager: zeroAddress,
          delegateLink: managerLinkHash(delegateLinkV2),
          maxDepth: 3n,
          snapshotRoot: zeroHash,
        }),
      );
    });

    it("refuses a snapshot root, which the app never signs: it could not rebuild it with no proofs to give (ADR 0162)", async () => {
      const signed = await withTerms(
        await onTree(CONFIG.collectionId),
        encodeTreeTerms({
          ...onCollection,
          delegateLink: managerLinkHash(delegateLinkV1),
          maxDepth: 8n,
          snapshotRoot: `0x${"5a".repeat(32)}`,
        }),
      );
      await expect(plan(signed)).rejects.toThrow(
        "The delegation carries caveats the follow cannot rebuild",
      );
    });
  });
});

describe("runFollow", () => {
  const planMoved = async (chain = chainOf({ disabled: movedDisabled })) => {
    const ctx = ctxOf(moved, chain);
    return { ctx, plan: await planFollow(ctx, [mine(toV1)]) };
  };

  it("revokes the old delegation, then signs the new one with the browser key", async () => {
    const chain = chainOf({ disabled: movedDisabled });
    const { ctx, plan } = await planMoved(chain);
    const { submitter, send } = submitterOf();
    const [outcome] = await runFollow(ctx, plan, {
      key: KEY,
      submitter,
      enabled: true,
    });

    expect(outcome.kind).toBe("followed");
    if (outcome.kind !== "followed" || plan[0].kind !== "follow") return;
    // the revoke went first: the DA's user operation disabling the old delegation
    expect(send).toHaveBeenCalledTimes(1);
    const op = opOf(send.mock.calls[0]![0].data);
    expect(op.sender).toBe(ownerDm.address);
    const inner = decodeFunctionData({ abi: coreAbi, data: op.callData });
    expect(inner.functionName).toBe("disableDelegation");
    expect(
      getDelegationHashOffchain({
        ...inner.args[0],
        signature: "0x",
      } as unknown as Delegation),
    ).toBe(toV1.hash); // the decoded struct is the Delegation shape
    expect(
      await recoverAddress({ hash: DIGEST, signature: op.signature }),
    ).toBe(KEY.address);
    expect(outcome.revokeHash).toBe(TX);

    // the replacement: the planned delegation, signed by the key on the DelegationManager's domain
    const { signed } = outcome;
    expect({ ...signed, signature: "0x", hash: undefined }).toEqual({
      ...plan[0].next,
      hash: undefined,
    });
    expect(signed.hash).toBe(getDelegationHashOffchain(plan[0].next));
    const digest = hashTypedData(delegationTypedData(signed, CHAIN));
    expect(
      await recoverAddress({ hash: digest, signature: signed.signature }),
    ).toBe(keyAccount(KEY).address);
  });

  it("never signs the replacement when the revoke fails, and surfaces the reason", async () => {
    const reason = encodeErrorResult({
      abi: parseAbi(["error AlreadyDisabled()"]),
      errorName: "AlreadyDisabled",
    });
    const { ctx, plan } = await planMoved();
    const { submitter } = submitterOf({ success: false, reason });
    const [outcome] = await runFollow(ctx, plan, {
      key: KEY,
      submitter,
      enabled: true,
    });
    expect(outcome).toMatchObject({
      kind: "revoke-failed",
      reason: "AlreadyDisabled",
      message: "This delegation is already revoked.",
    });
    expect(outcome).not.toHaveProperty("signed");
  });

  it("never signs the replacement when the revoke preflight reverts", async () => {
    const revert = encodeErrorResult({
      abi: parseAbi(["error AlreadyDisabled()"]),
      errorName: "AlreadyDisabled",
    });
    const { ctx, plan } = await planMoved(
      chainOf({ disabled: movedDisabled, revert }),
    );
    const { submitter, send } = submitterOf();
    const [outcome] = await runFollow(ctx, plan, {
      key: KEY,
      submitter,
      enabled: true,
    });
    expect(outcome).toMatchObject({
      kind: "revoke-failed",
      reason: "AlreadyDisabled",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("never signs the replacement when sending the revoke throws", async () => {
    const { ctx, plan } = await planMoved();
    const submitter: Submitter = {
      address: KEY.address,
      send: vi.fn<Submitter["send"]>(async () =>
        Promise.reject(new Error("nonce too low")),
      ),
    };
    const [outcome] = await runFollow(ctx, plan, {
      key: KEY,
      submitter,
      enabled: true,
    });
    expect(outcome).toMatchObject({
      kind: "revoke-failed",
      reason: "error",
      message: "nonce too low",
    });
  });

  it("with the follow off, returns the mismatches as warnings and touches nothing", async () => {
    const { ctx, plan } = await planMoved();
    const { submitter, send } = submitterOf();
    const [outcome] = await runFollow(ctx, plan, {
      key: KEY,
      submitter,
      enabled: false,
    });
    expect(outcome).toEqual({
      kind: "warning",
      reason: "follow-off",
      item: plan[0],
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("falls back to warnings when the key’s float cannot pay the revocations (ADR 0038)", async () => {
    const need = FOLLOW_GAS_PER_DELEGATION * 1_000_000_000n;
    const { ctx, plan } = await planMoved(
      chainOf({ disabled: movedDisabled, balance: need - 1n }),
    );
    const { submitter, send } = submitterOf();
    const [outcome] = await runFollow(ctx, plan, {
      key: KEY,
      submitter,
      enabled: true,
    });
    expect(outcome).toEqual({
      kind: "warning",
      reason: "no-float",
      item: plan[0],
      need,
      have: need - 1n,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("asks the float for every revocation of the run: a float that pays one of two sends none (ADR 0038)", async () => {
    const need = 2n * FOLLOW_GAS_PER_DELEGATION * 1_000_000_000n;
    const ctx = ctxOf(
      moved,
      chainOf({ disabled: movedDisabled, balance: need - 1n }),
    );
    const plan = await planFollow(ctx, [
      mine(toV1),
      mine(relayToV1, { parent: fromGiver }),
    ]);
    const { submitter, send } = submitterOf();
    const outcomes = await runFollow(ctx, plan, {
      key: KEY,
      submitter,
      enabled: true,
    });
    expect(outcomes).toEqual(
      plan.map((item) => ({
        kind: "warning",
        reason: "no-float",
        item,
        need,
        have: need - 1n,
      })),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("neither revokes nor signs an expired delegation", async () => {
    const ctx = ctxOf(
      moved,
      chainOf({ disabled: movedDisabled, now: 2_100_000_000n }),
    );
    const plan = await planFollow(ctx, [mine(toV1)]);
    const { submitter, send } = submitterOf();
    expect(
      await runFollow(ctx, plan, { key: KEY, submitter, enabled: true }),
    ).toEqual([{ kind: "unchanged", item: plan[0] }]);
    expect(send).not.toHaveBeenCalled();
  });

  it("passes the other plan entries through untouched", async () => {
    const ctx = ctxOf({ [DELEGATE.address]: [delegateLinkV1] });
    const plan = await planFollow(ctx, [mine(toV1)]);
    const { submitter, send } = submitterOf();
    expect(
      await runFollow(ctx, plan, { key: KEY, submitter, enabled: true }),
    ).toEqual([{ kind: "unchanged", item: plan[0] }]);
    expect(send).not.toHaveBeenCalled();
  });
});

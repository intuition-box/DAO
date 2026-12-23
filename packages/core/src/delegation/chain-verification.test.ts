// @vitest-environment node
import {
  ANY_BENEFICIARY,
  type Caveat,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import {
  createWalletClient,
  custom,
  isAddressEqual,
  parseEther,
  recoverAddress,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";

import {
  checkChainShape,
  checkManagerChainShape,
  delegationHash,
  verifyChain,
  verifyManagerChain,
} from "./chain-verification";
import { deriveDelegationAccount } from "./delegation-account";
import { buildDelegation, buildRelay, expiryCaveat } from "./delegations";
import { FRAMEWORK } from "./framework";
import {
  buildManagerLink,
  frameworkCaveats,
  signManagerLink,
} from "./manager-link";
import {
  encodeLinkedTerms,
  encodeManagerLinkTerms,
  encodeQuestVoteTerms,
  encodeTreeTerms,
  MAX_PATH_HOPS,
  questVoteCaveat,
  type LinkedTerms,
  type QuestVoteEnforcerConfig,
  type TreeTerms,
} from "./quest-vote-enforcer";
import { signDelegation, type SignedDelegation } from "./signing";
import { deriveVotingAccount } from "./voting-account";

const CHAIN = 13579;
// Placeholders: QuestVoteEnforcer is deployed nowhere yet; never real ids.
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: CHAIN,
  multivault: "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91",
  enforcer: "0x5555555555555555555555555555555555555555",
  daoId: null,
  collectionId: `0x${"c0".repeat(32)}`,
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};
const QUEST: Hex = `0x${"0a".repeat(32)}`;
// Throwaway keys, used only to sign typed data offline in this test.
const A = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const B = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const C = privateKeyToAccount(
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
);

const walletOf = (account: typeof A) =>
  // A wallet client whose transport is never reached: the local account signs.
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("no network in this test");
      },
    }),
  });

const ERC1271_MAGIC = "0x1626ba7e";

/**
 * Chain reads at the network boundary: deployed accounts (voting accounts, DAs) answer
 * ERC-1271 like a HybridDeleGator (their EOA owner's ECDSA signature over the
 * typed-data hash); the DelegationManager knows the disabled hashes.
 */
const chainReads = ({
  owners,
  disabled = [],
}: {
  owners: Record<Address, Address>;
  disabled?: Hex[];
}) => {
  const ownerOf = (account: Address) =>
    Object.entries(owners).find(([va]) =>
      isAddressEqual(va as Address, account),
    )?.[1]; // keys are addresses
  return {
    getCode: async ({ address }: { address: Address }) =>
      ownerOf(address) ? "0x60806040" : undefined,
    readContract: async ({
      address,
      functionName,
      args,
    }: {
      address: Address;
      functionName: string;
      args: readonly unknown[];
    }) => {
      if (functionName === "isValidSignature") {
        const [hash, signature] = args as [Hex, Hex]; // the ERC-1271 call's two arguments
        const owner = ownerOf(address);
        const signer = await recoverAddress({ hash, signature }).catch(
          () => null,
        );
        return owner && signer && isAddressEqual(owner, signer)
          ? ERC1271_MAGIC
          : "0xffffffff";
      }
      if (functionName === "disabledDelegations") {
        expect(isAddressEqual(address, FRAMEWORK.delegationManager)).toBe(true);
        return disabled.includes(args[0] as Hex); // the hash argument
      }
      throw new Error(`unexpected read ${functionName}`);
    },
  } as unknown as PublicClient; // only `getCode` and `readContract` are reached
};

let VA_A: Address;
let VA_C: Address;
let aToB: SignedDelegation;
let bToC: SignedDelegation;
let ownC: SignedDelegation;

beforeAll(async () => {
  VA_A = (await deriveVotingAccount(CHAIN, A.address)).address;
  VA_C = (await deriveVotingAccount(CHAIN, C.address)).address;
  aToB = await signDelegation(
    walletOf(A),
    buildDelegation({
      config: CONFIG,
      ownerVotingAccount: VA_A,
      ownerWallet: A.address,
      delegateWallet: B.address,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther("2"),
      expiresAt: 1_900_000_000n,
    }),
    CHAIN,
  );
  bToC = await signDelegation(
    walletOf(B),
    buildRelay({
      config: CONFIG,
      parent: aToB,
      carrierWallet: B.address,
      nextWallet: C.address,
      domainId: QUEST,
    }),
    CHAIN,
  );
  // a step 1 style self-delegation: C's account to C's own wallet, never built any more (ADR 0012)
  const toSelf = buildDelegation({
    config: CONFIG,
    ownerVotingAccount: VA_C,
    ownerWallet: C.address,
    delegateWallet: B.address,
    domainId: CONFIG.collectionId,
    capPerQuest: 1n,
  });
  ownC = await signDelegation(
    walletOf(C),
    { ...toSelf, delegate: C.address },
    CHAIN,
  );
});

describe("delegationHash", () => {
  it("is the framework’s EIP-712 struct hash, args left out", () => {
    expect(delegationHash(aToB)).toBe(getDelegationHashOffchain(aToB));
    const withArgs = {
      ...aToB,
      caveats: aToB.caveats.map((c) => ({ ...c, args: "0x1234" as Hex })),
    };
    expect(delegationHash(withArgs)).toBe(aToB.hash);
  });
});

describe("checkChainShape (ADR 0012)", () => {
  const shape = (chain: Delegation[], redeemer: Address = C.address) =>
    checkChainShape(chain, { redeemer, config: CONFIG });

  it("accepts a relayed voice, leaf to root, and names its owner from QuestVoteEnforcer’s terms", () => {
    expect(shape([bToC, aToB])).toEqual({
      ok: true,
      owner: A.address,
      hashes: [bToC.hash, aToB.hash],
    });
  });

  it("accepts a delegation given directly", () => {
    expect(shape([aToB], B.address)).toMatchObject({
      ok: true,
      owner: A.address,
    });
  });

  it("refuses a self-delegation: the wallet votes its own voice directly (ADR 0012)", () => {
    expect(shape([ownC])).toEqual({
      ok: false,
      fault: { kind: "self-delegation" },
    });
  });

  it("refuses an empty chain", () => {
    expect(shape([])).toEqual({ ok: false, fault: { kind: "empty" } });
  });

  it("refuses a chain whose leaf is not delegated to the redeemer", () => {
    expect(shape([aToB], C.address)).toEqual({
      ok: false,
      fault: {
        kind: "not-the-redeemer",
        delegate: B.address,
        redeemer: C.address,
      },
    });
  });

  it("refuses ANY_DELEGATE anywhere in the chain", () => {
    // ANY_BENEFICIARY is typed as a plain string by the SDK; it is an address
    const any = ANY_BENEFICIARY as Address;
    expect(shape([{ ...aToB, delegate: any }], any)).toEqual({
      ok: false,
      fault: { kind: "any-delegate", index: 0 },
    });
  });

  it("refuses a link whose authority is not its parent’s hash, or whose delegator is not its parent’s delegate", () => {
    expect(
      shape([{ ...bToC, authority: `0x${"99".repeat(32)}` }, aToB]),
    ).toEqual({ ok: false, fault: { kind: "broken-authority", index: 0 } });
    expect(shape([{ ...bToC, delegator: A.address }, aToB])).toEqual({
      ok: false,
      fault: { kind: "broken-link", index: 0 },
    });
  });

  it("refuses a root that does not stand on ROOT_AUTHORITY", () => {
    expect(
      shape([{ ...aToB, authority: `0x${"99".repeat(32)}` }], B.address),
    ).toEqual({ ok: false, fault: { kind: "not-rooted" } });
  });

  it("refuses any link other than QuestVoteEnforcer, optionally followed by TimestampEnforcer", () => {
    const [enforcer, expiry] = aToB.caveats;
    const other = {
      enforcer: "0x7777777777777777777777777777777777777777" as Address,
      terms: "0x" as Hex,
      args: "0x" as Hex,
    };
    const variants: Delegation["caveats"][] = [
      [],
      [expiry],
      [expiry, enforcer],
      [enforcer, expiry, expiry],
      [enforcer, other],
      [{ ...enforcer, enforcer: "0x6666666666666666666666666666666666666666" }],
      [{ ...enforcer, terms: "0x1234" }],
      [enforcer, { ...expiryCaveat(5n), terms: "0x00" }],
    ];
    for (const caveats of variants) {
      expect(shape([{ ...aToB, caveats }], B.address)).toEqual({
        ok: false,
        fault: { kind: "caveats", index: 0 },
      });
    }
  });

  it("refuses a relay that names another owner than its root", () => {
    const otherOwner = {
      ...bToC,
      caveats: [
        questVoteCaveat(CONFIG, {
          wallet: B.address,
          domainId: QUEST,
          capPerQuest: 1n,
        }),
      ],
    };
    expect(shape([otherOwner, aToB])).toEqual({
      ok: false,
      fault: { kind: "mixed-owners", index: 0 },
    });
  });

  it("refuses a relay of a self-delegation", () => {
    const relaysSelf = {
      ...bToC,
      delegator: C.address,
      authority: ownC.hash,
      delegate: B.address,
      caveats: [
        questVoteCaveat(CONFIG, {
          wallet: C.address,
          domainId: QUEST,
          capPerQuest: 1n,
        }),
      ],
    };
    expect(shape([relaysSelf, ownC], B.address)).toEqual({
      ok: false,
      fault: { kind: "self-delegation" },
    });
  });
});

describe("verifyChain", () => {
  const verify = (
    chain: Delegation[],
    reads: PublicClient,
    redeemer: Address = C.address,
  ) => verifyChain(reads, chain, { redeemer, config: CONFIG });

  it("accepts a signed, live chain rooted in the owner’s voting account", async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address } });
    expect(await verify([bToC, aToB], reads)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [bToC.hash, aToB.hash],
    });
  });

  it("refuses a root delegator that is not the owner’s voting account", async () => {
    const reads = chainReads({
      owners: { [VA_A]: A.address, [VA_C]: C.address },
    });
    expect(
      await verify([{ ...aToB, delegator: VA_C }], reads, B.address),
    ).toEqual({
      ok: false,
      fault: {
        kind: "root-not-voting-account",
        delegator: VA_C,
        expected: VA_A,
      },
    });
  });

  it("refuses a delegation its voting account does not accept (ERC-1271)", async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address } });
    const resigned = await signDelegation(walletOf(B), aToB, CHAIN);
    expect(await verify([resigned], reads, B.address)).toEqual({
      ok: false,
      fault: { kind: "bad-signature", index: 0 },
    });
  });

  it("refuses a relay not signed by its delegator’s key (ECDSA)", async () => {
    const reads = chainReads({ owners: { [VA_A]: A.address } });
    const resigned = await signDelegation(walletOf(C), bToC, CHAIN);
    expect(await verify([resigned, aToB], reads)).toEqual({
      ok: false,
      fault: { kind: "bad-signature", index: 0 },
    });
  });

  it("refuses a delegation whose voting account is not deployed: the delegation account would check ECDSA against it", async () => {
    expect(await verify([aToB], chainReads({ owners: {} }), B.address)).toEqual(
      { ok: false, fault: { kind: "bad-signature", index: 0 } },
    );
  });

  it("refuses a chain with a revoked link (disabledDelegations)", async () => {
    const reads = chainReads({
      owners: { [VA_A]: A.address },
      disabled: [aToB.hash],
    });
    expect(await verify([bToC, aToB], reads)).toEqual({
      ok: false,
      fault: { kind: "disabled", index: 1, hash: aToB.hash },
    });
  });

  it("stops on a shape fault before any read", async () => {
    const reads = {
      getCode: async () => {
        throw new Error("no read expected");
      },
    } as unknown as PublicClient; // never reached
    expect(await verify([], reads)).toEqual({
      ok: false,
      fault: { kind: "empty" },
    });
  });
});

// The chains of the delegation account (spec/plan/delegation-account.md "Chains"): leaf to root
// [relay…, delegation, manager link]. KEY_A and KEY_B are A's and B's browser keys, throwaway.
const KEY_A = privateKeyToAccount(
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
);
const KEY_B = privateKeyToAccount(
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
);

const expiry: Caveat = expiryCaveat(1_900_000_000n);

/** `QuestVoteEnforcer` with the 224-byte terms the app signs, at depth 8 on the live tree (ADR 0168). */
const linkedCaveat = (terms: LinkedTerms): Caveat => ({
  enforcer: CONFIG.enforcer,
  terms: encodeTreeTerms({
    ...terms,
    maxDepth: BigInt(MAX_PATH_HOPS),
    snapshotRoot: zeroHash,
  }),
  args: "0x",
});

/** Sets the upper bytes of the 32-byte word `word` of the first caveat's terms: viem still decodes it, Solidity reverts. */
const dirtyWord = (link: Delegation, word: number): Delegation => {
  const [caveat, ...rest] = link.caveats;
  const hex = caveat.terms.slice(2);
  const at = word * 64;
  const dirty = `0x${hex.slice(0, at)}ff${hex.slice(at + 2)}` as Hex; // same length, one byte changed
  return { ...link, caveats: [{ ...caveat, terms: dirty }, ...rest] };
};

let DM_A: Address;
let DM_B: Address;
let DM_C: Address;
let linkA: SignedDelegation;
let linkB: SignedDelegation;
let dmAToB: SignedDelegation;
let dmBToC: SignedDelegation;
let dmReads: PublicClient;

beforeAll(async () => {
  const managerA = await deriveDelegationAccount(CHAIN, A.address);
  const managerB = await deriveDelegationAccount(CHAIN, B.address);
  DM_A = managerA.address;
  DM_B = managerB.address;
  DM_C = (await deriveDelegationAccount(CHAIN, C.address)).address;

  linkA = await signManagerLink(
    walletOf(A),
    await buildManagerLink({
      config: CONFIG,
      wallet: A.address,
      capPerQuest: parseEther("5"),
      manager: managerA,
    }),
    CONFIG,
  );
  linkB = await signManagerLink(
    walletOf(B),
    await buildManagerLink({
      config: CONFIG,
      wallet: B.address,
      capPerQuest: parseEther("1"),
      manager: managerB,
    }),
    CONFIG,
  );
  // A's DA delegates to B's DA, naming B's live manager link; signed by A's browser key.
  dmAToB = await signDelegation(
    walletOf(KEY_A),
    {
      delegator: DM_A,
      delegate: DM_B,
      authority: linkA.hash,
      caveats: [
        linkedCaveat({
          wallet: A.address,
          domainId: CONFIG.collectionId,
          capPerQuest: parseEther("2"),
          manager: zeroAddress,
          delegateLink: linkB.hash,
        }),
        expiry,
      ],
      salt: "0x01",
      signature: "0x",
    },
    CHAIN,
  );
  // B relays A's voice to C, who has not onboarded: no delegate link; signed by B's browser key.
  dmBToC = await signDelegation(
    walletOf(KEY_B),
    {
      delegator: DM_B,
      delegate: DM_C,
      authority: dmAToB.hash,
      caveats: [
        linkedCaveat({
          wallet: A.address,
          domainId: QUEST,
          capPerQuest: parseEther("1"),
          manager: zeroAddress,
          delegateLink: zeroHash,
        }),
      ],
      salt: "0x02",
      signature: "0x",
    },
    CHAIN,
  );
  dmReads = chainReads({
    owners: { [VA_A]: A.address, [DM_A]: KEY_A.address, [DM_B]: KEY_B.address },
  });
});

describe('checkManagerChainShape (spec "Chains", ADRs 0033, 0039)', () => {
  const shape = (chain: Delegation[], redeemer: Address) =>
    checkManagerChainShape(chain, { redeemer, config: CONFIG });

  it("accepts an own vote: the manager link alone, redeemed by the DA it names", () => {
    expect(shape([linkA], DM_A)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [linkA.hash],
    });
  });

  it("accepts a delegation standing on the manager link", () => {
    expect(shape([dmAToB, linkA], DM_B)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [dmAToB.hash, linkA.hash],
    });
  });

  it("accepts a relay, leaf to root", () => {
    expect(shape([dmBToC, dmAToB, linkA], DM_C)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [dmBToC.hash, dmAToB.hash, linkA.hash],
    });
  });

  it("refuses an empty chain", () => {
    expect(shape([], DM_A)).toEqual({ ok: false, fault: { kind: "empty" } });
  });

  it("refuses a chain whose leaf is not delegated to the redeeming DA", () => {
    expect(shape([dmAToB, linkA], DM_C)).toEqual({
      ok: false,
      fault: { kind: "not-the-redeemer", delegate: DM_B, redeemer: DM_C },
    });
    expect(shape([linkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "not-the-redeemer", delegate: DM_A, redeemer: DM_B },
    });
  });

  it("refuses ANY_DELEGATE anywhere in the chain", () => {
    // ANY_BENEFICIARY is typed as a plain string by the SDK; it is an address
    const any = ANY_BENEFICIARY as Address;
    expect(shape([{ ...dmAToB, delegate: any }, linkA], any)).toEqual({
      ok: false,
      fault: { kind: "any-delegate", index: 0 },
    });
  });

  it("refuses a link whose authority is not its parent’s hash, or whose delegator is not its parent’s delegate", () => {
    expect(
      shape(
        [{ ...dmBToC, authority: `0x${"99".repeat(32)}` }, dmAToB, linkA],
        DM_C,
      ),
    ).toEqual({ ok: false, fault: { kind: "broken-authority", index: 0 } });
    expect(shape([{ ...dmAToB, authority: linkB.hash }, linkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "broken-authority", index: 0 },
    });
    expect(
      shape([{ ...dmBToC, delegator: DM_A }, dmAToB, linkA], DM_C),
    ).toEqual({ ok: false, fault: { kind: "broken-link", index: 0 } });
  });

  it("refuses a root that does not stand on ROOT_AUTHORITY", () => {
    expect(
      shape([{ ...linkA, authority: `0x${"99".repeat(32)}` }], DM_A),
    ).toEqual({ ok: false, fault: { kind: "not-rooted" } });
  });

  it("refuses a root that is not a manager link: QuestVoteEnforcer first, with the 224-byte manager-link terms (ADR 0168)", () => {
    const [caveat, ...bounds] = linkA.caveats;
    const shorter = (terms: Hex) => [{ ...caveat, terms }, ...bounds];
    const variants: Delegation["caveats"][] = [
      [],
      [
        { ...caveat, enforcer: "0x6666666666666666666666666666666666666666" },
        ...bounds,
      ],
      [
        {
          ...caveat,
          terms: encodeQuestVoteTerms({
            wallet: A.address,
            domainId: CONFIG.collectionId,
            capPerQuest: 1n,
          }),
        },
        ...bounds,
      ],
      // a delegate link named: the terms of a delegation, not of a manager link
      [
        linkedCaveat({
          wallet: A.address,
          domainId: CONFIG.collectionId,
          capPerQuest: 1n,
          manager: DM_A,
          delegateLink: linkB.hash,
        }),
        ...bounds,
      ],
      [...bounds, caveat],
      // the shorter layouts: v3 reads them, the app signs only the 224-byte terms (ADR 0168)
      shorter(
        encodeManagerLinkTerms({
          wallet: A.address,
          domainId: CONFIG.collectionId,
          capPerQuest: 1n,
          manager: DM_A,
        }),
      ),
      shorter(
        encodeLinkedTerms({
          wallet: A.address,
          domainId: CONFIG.collectionId,
          capPerQuest: 1n,
          manager: DM_A,
          delegateLink: zeroHash,
        }),
      ),
    ];
    for (const caveats of variants) {
      expect(shape([{ ...linkA, caveats }], DM_A)).toEqual({
        ok: false,
        fault: { kind: "caveats", index: 0 },
      });
    }
  });

  it("refuses a manager link without exactly the framework’s three caveats after QuestVoteEnforcer: the MultiVault, deposit and depositBatch, its wallet as receiver (ADR 0130)", () => {
    const [caveat, targets, methods, calldata] = linkA.caveats;
    const [otherVault, , otherReceiver] = frameworkCaveats(
      { multivault: "0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6" },
      B.address,
    );
    const variants: Record<string, Delegation["caveats"]> = {
      "QuestVoteEnforcer alone, as signed before ADR 0130": [caveat],
      "an expiry instead": [caveat, expiry],
      "no AllowedTargets": [caveat, methods, calldata],
      "no AllowedMethods": [caveat, targets, calldata],
      "no AllowedCalldata": [caveat, targets, methods],
      "out of order": [caveat, targets, calldata, methods],
      "another MultiVault": [caveat, otherVault, methods, calldata],
      "deposit alone": [
        caveat,
        targets,
        { ...methods, terms: "0x2fb1d270" },
        calldata,
      ],
      "another receiver": [caveat, targets, methods, otherReceiver],
      "an extra caveat": [caveat, targets, methods, calldata, expiry],
    };
    for (const [label, caveats] of Object.entries(variants)) {
      const root = { ...linkA, caveats };
      // the delegation hangs on this root: its hash changes with its caveats
      const below = { ...dmAToB, authority: delegationHash(root) };
      expect(shape([root], DM_A), label).toEqual({
        ok: false,
        fault: { kind: "manager-link-framework-caveats" },
      });
      expect(shape([below, root], DM_B), label).toEqual({
        ok: false,
        fault: { kind: "manager-link-framework-caveats" },
      });
    }
  });

  it("refuses a manager link whose delegate is not the DA its terms name", () => {
    expect(shape([{ ...linkA, delegate: DM_B }], DM_B)).toEqual({
      ok: false,
      fault: { kind: "delegate-not-manager", delegate: DM_B, manager: DM_A },
    });
  });

  /** `linkA` with its terms naming `domainId`, unsigned again: the shape reads no signature. */
  const linkAOn = (domainId: Hex) => ({
    ...linkA,
    caveats: [
      {
        enforcer: CONFIG.enforcer,
        terms: encodeTreeTerms({
          wallet: A.address,
          domainId,
          capPerQuest: 1n,
          manager: DM_A,
          delegateLink: zeroHash,
          maxDepth: BigInt(MAX_PATH_HOPS),
          snapshotRoot: zeroHash,
        }),
        args: "0x" as Hex,
      },
      ...frameworkCaveats(CONFIG, A.address),
    ],
  });
  const DAO: Hex = `0x${"da".repeat(32)}`;

  it("refuses a manager link whose domain is not the collection", () => {
    expect(shape([linkAOn(QUEST)], DM_A)).toEqual({
      ok: false,
      fault: { kind: "manager-link-domain", domainId: QUEST },
    });
  });

  it("accepts a manager link on the DAO where the deployment has a DAO level, and still one on the collection (ADR 0152)", () => {
    const withDao = { ...CONFIG, daoId: DAO };
    expect(
      checkManagerChainShape([linkAOn(DAO)], {
        redeemer: DM_A,
        config: withDao,
      }),
    ).toMatchObject({ ok: true, owner: A.address });
    expect(
      checkManagerChainShape([linkA], { redeemer: DM_A, config: withDao }),
    ).toMatchObject({ ok: true, owner: A.address });
  });

  it("refuses a manager link on a quest where the deployment has a DAO level, and one on the DAO where it has none (ADR 0152)", () => {
    expect(
      checkManagerChainShape([linkAOn(QUEST)], {
        redeemer: DM_A,
        config: { ...CONFIG, daoId: DAO },
      }),
    ).toEqual({
      ok: false,
      fault: { kind: "manager-link-domain", domainId: QUEST },
    });
    expect(shape([linkAOn(DAO)], DM_A)).toEqual({
      ok: false,
      fault: { kind: "manager-link-domain", domainId: DAO },
    });
  });

  it("refuses a delegation or a relay other than QuestVoteEnforcer with the 224-byte terms and no manager, optionally followed by TimestampEnforcer (ADR 0168)", () => {
    const [caveat] = dmAToB.caveats;
    const other = {
      enforcer: "0x7777777777777777777777777777777777777777" as Address,
      terms: "0x" as Hex,
      args: "0x" as Hex,
    };
    const variants: Delegation["caveats"][] = [
      [],
      [expiry],
      [expiry, caveat],
      [caveat, expiry, expiry],
      [caveat, other],
      [{ ...caveat, enforcer: "0x6666666666666666666666666666666666666666" }],
      [{ ...caveat, terms: "0x1234" }],
      [caveat, { ...expiry, terms: "0x00" }],
      // 96-byte terms: the app signs the delegate link on every delegation (ADR 0039)
      [
        {
          ...caveat,
          terms: encodeQuestVoteTerms({
            wallet: A.address,
            domainId: QUEST,
            capPerQuest: 1n,
          }),
        },
      ],
      // a delegation account named: the enforcer would take it for a manager link
      [
        linkedCaveat({
          wallet: A.address,
          domainId: QUEST,
          capPerQuest: 1n,
          manager: DM_A,
          delegateLink: zeroHash,
        }),
      ],
      // the 160-byte terms: v3 reads them, the app signs only the 224-byte ones (ADR 0168)
      [
        {
          ...caveat,
          terms: encodeLinkedTerms({
            wallet: A.address,
            domainId: CONFIG.collectionId,
            capPerQuest: parseEther("2"),
            manager: zeroAddress,
            delegateLink: linkB.hash,
          }),
        },
        expiry,
      ],
    ];
    for (const caveats of variants) {
      expect(shape([{ ...dmAToB, caveats }, linkA], DM_B)).toEqual({
        ok: false,
        fault: { kind: "caveats", index: 0 },
      });
    }
  });

  it("refuses terms whose address words are not canonical: Solidity’s abi.decode reverts on them", () => {
    // the wallet word of a manager link, the wallet word of a delegation, the delegation account word of each
    expect(shape([dirtyWord(linkA, 0)], DM_A)).toEqual({
      ok: false,
      fault: { kind: "non-canonical-terms", index: 0 },
    });
    expect(shape([dirtyWord(linkA, 3)], DM_A)).toEqual({
      ok: false,
      fault: { kind: "non-canonical-terms", index: 0 },
    });
    expect(shape([dirtyWord(dmAToB, 0), linkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "non-canonical-terms", index: 0 },
    });
    expect(shape([dirtyWord(dmAToB, 3), linkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "non-canonical-terms", index: 0 },
    });
  });

  it("refuses a link that names another owner than its root", () => {
    const otherOwner = {
      ...dmAToB,
      caveats: [
        linkedCaveat({
          wallet: B.address,
          domainId: QUEST,
          capPerQuest: 1n,
          manager: zeroAddress,
          delegateLink: zeroHash,
        }),
      ],
    };
    expect(shape([otherOwner, linkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "mixed-owners", index: 0 },
    });
  });

  it("refuses a delegation from the owner’s DA to itself or to the owner’s wallet: the owner votes its own voice", () => {
    expect(shape([{ ...dmAToB, delegate: DM_A }, linkA], DM_A)).toEqual({
      ok: false,
      fault: { kind: "self-delegation" },
    });
    expect(
      shape([{ ...dmAToB, delegate: A.address }, linkA], A.address),
    ).toEqual({ ok: false, fault: { kind: "self-delegation" } });
  });
});

describe("verifyManagerChain", () => {
  const verify = (
    chain: Delegation[],
    redeemer: Address,
    client: PublicClient = dmReads,
  ) => verifyManagerChain(client, chain, { redeemer, config: CONFIG });

  it("accepts a signed, live own-vote chain", async () => {
    expect(await verify([linkA], DM_A)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [linkA.hash],
    });
  });

  it("accepts a signed, live delegation whose delegate link is live", async () => {
    expect(await verify([dmAToB, linkA], DM_B)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [dmAToB.hash, linkA.hash],
    });
  });

  it("accepts a signed, live relay to a DA that has not onboarded (zero delegate link)", async () => {
    expect(await verify([dmBToC, dmAToB, linkA], DM_C)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [dmBToC.hash, dmAToB.hash, linkA.hash],
    });
  });

  it("refuses a manager link the wallet signed with QuestVoteEnforcer alone, live as it is: before ADR 0130 it bounds nothing an upgrade could change", async () => {
    const { hash: _link, ...link } = linkA;
    const alone = await signDelegation(
      walletOf(A),
      { ...link, caveats: [linkA.caveats[0]], signature: "0x" },
      CHAIN,
    );
    const { hash: _delegation, ...delegation } = dmAToB;
    const below = await signDelegation(
      walletOf(KEY_A),
      { ...delegation, authority: alone.hash, signature: "0x" },
      CHAIN,
    );
    expect(await verify([alone], DM_A)).toEqual({
      ok: false,
      fault: { kind: "manager-link-framework-caveats" },
    });
    expect(await verify([below, alone], DM_B)).toEqual({
      ok: false,
      fault: { kind: "manager-link-framework-caveats" },
    });
  });

  it("refuses a manager link whose delegator is not the voting account of the wallet its terms name", async () => {
    expect(await verify([{ ...linkA, delegator: VA_C }], DM_A)).toEqual({
      ok: false,
      fault: {
        kind: "root-not-voting-account",
        delegator: VA_C,
        expected: VA_A,
      },
    });
  });

  it("refuses a manager link its voting account does not accept (ERC-1271)", async () => {
    const resigned = await signDelegation(walletOf(KEY_A), linkA, CHAIN);
    expect(await verify([resigned], DM_A)).toEqual({
      ok: false,
      fault: { kind: "bad-signature", index: 0 },
    });
  });

  it("refuses a delegation its DA does not accept (ERC-1271): signed by another key", async () => {
    const resigned = await signDelegation(walletOf(KEY_B), dmAToB, CHAIN);
    expect(await verify([resigned, linkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "bad-signature", index: 0 },
    });
  });

  it("refuses a delegation whose DA is not deployed: the delegation account would check ECDSA against it", async () => {
    const noDmA = chainReads({
      owners: { [VA_A]: A.address, [DM_B]: KEY_B.address },
    });
    expect(await verify([dmAToB, linkA], DM_B, noDmA)).toEqual({
      ok: false,
      fault: { kind: "bad-signature", index: 0 },
    });
  });

  it("refuses a chain with a revoked link, the manager link included (disabledDelegations)", async () => {
    const aRevoked = chainReads({
      owners: {
        [VA_A]: A.address,
        [DM_A]: KEY_A.address,
        [DM_B]: KEY_B.address,
      },
      disabled: [dmAToB.hash],
    });
    expect(await verify([dmBToC, dmAToB, linkA], DM_C, aRevoked)).toEqual({
      ok: false,
      fault: { kind: "disabled", index: 1, hash: dmAToB.hash },
    });
    const linkRevoked = chainReads({
      owners: { [VA_A]: A.address, [DM_A]: KEY_A.address },
      disabled: [linkA.hash],
    });
    expect(await verify([linkA], DM_A, linkRevoked)).toEqual({
      ok: false,
      fault: { kind: "disabled", index: 0, hash: linkA.hash },
    });
  });

  it("refuses a link whose delegate’s manager link is disabled, as the enforcer reverts DelegateLinkDisabled (ADR 0039)", async () => {
    const bLinkRevoked = chainReads({
      owners: {
        [VA_A]: A.address,
        [DM_A]: KEY_A.address,
        [DM_B]: KEY_B.address,
      },
      disabled: [linkB.hash],
    });
    expect(await verify([dmBToC, dmAToB, linkA], DM_C, bLinkRevoked)).toEqual({
      ok: false,
      fault: {
        kind: "delegate-link-disabled",
        index: 1,
        delegateLink: linkB.hash,
      },
    });
  });

  it("stops on a shape fault before any read", async () => {
    const noReads = {
      getCode: async () => {
        throw new Error("no read expected");
      },
      readContract: async () => {
        throw new Error("no read expected");
      },
    } as unknown as PublicClient; // never reached
    expect(await verify([], DM_A, noReads)).toEqual({
      ok: false,
      fault: { kind: "empty" },
    });
  });
});

describe("chains of the 224-byte terms, the only ones the app's checks accept (ADRs 0159, 0162, 0168)", () => {
  const ROOT: Hex = `0x${"5a".repeat(32)}`;
  /** `QuestVoteEnforcer` with 224-byte terms: depth 8 and the live tree unless a test says otherwise. */
  const treeCaveat = (
    terms: Omit<TreeTerms, "maxDepth" | "snapshotRoot"> &
      Partial<Pick<TreeTerms, "maxDepth" | "snapshotRoot">>,
  ): Caveat => ({
    enforcer: CONFIG.enforcer,
    terms: encodeTreeTerms({ maxDepth: 8n, snapshotRoot: zeroHash, ...terms }),
    args: "0x",
  });
  const owner = { wallet: A.address, capPerQuest: parseEther("2") };
  const shape = (chain: Delegation[], redeemer: Address) =>
    checkManagerChainShape(chain, { redeemer, config: CONFIG });
  /** The root's QuestVoteEnforcer caveat replaced, its framework three kept. */
  const withRoot = (link: Delegation, caveat: Caveat): Delegation => ({
    ...link,
    caveats: [caveat, ...link.caveats.slice(1)],
  });

  let treeLinkA: SignedDelegation;
  let treeAToB: SignedDelegation;
  let treeBToC: SignedDelegation;

  beforeAll(async () => {
    treeLinkA = await signManagerLink(
      walletOf(A),
      await buildManagerLink({
        config: CONFIG,
        wallet: A.address,
        capPerQuest: parseEther("5"),
        manager: await deriveDelegationAccount(CHAIN, A.address),
      }),
      CONFIG,
    );
    treeAToB = await signDelegation(
      walletOf(KEY_A),
      {
        delegator: DM_A,
        delegate: DM_B,
        authority: treeLinkA.hash,
        caveats: [
          treeCaveat({
            ...owner,
            domainId: CONFIG.collectionId,
            manager: zeroAddress,
            delegateLink: linkB.hash,
          }),
          expiry,
        ],
        salt: "0x0b",
        signature: "0x",
      },
      CHAIN,
    );
    treeBToC = await signDelegation(
      walletOf(KEY_B),
      {
        delegator: DM_B,
        delegate: DM_C,
        authority: treeAToB.hash,
        caveats: [
          treeCaveat({
            ...owner,
            domainId: QUEST,
            manager: zeroAddress,
            delegateLink: zeroHash,
            maxDepth: 0n,
          }),
        ],
        salt: "0x0c",
        signature: "0x",
      },
      CHAIN,
    );
  });

  it("accepts an own vote, a delegation and a relay of 224-byte terms", () => {
    expect(shape([treeLinkA], DM_A)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [treeLinkA.hash],
    });
    expect(shape([treeBToC, treeAToB, treeLinkA], DM_C)).toEqual({
      ok: true,
      owner: A.address,
      hashes: [treeBToC.hash, treeAToB.hash, treeLinkA.hash],
    });
  });

  it("refuses the shorter layouts, alone or below and above the 224-byte terms: the app signs only those (ADR 0168)", () => {
    const shortRoot = withRoot(treeLinkA, {
      enforcer: CONFIG.enforcer,
      terms: encodeManagerLinkTerms({
        ...owner,
        domainId: CONFIG.collectionId,
        manager: DM_A,
      }),
      args: "0x",
    });
    const onShortRoot: Delegation = {
      ...treeAToB,
      authority: delegationHash(shortRoot),
    };
    const shortOnTreeLink: Delegation = {
      ...treeAToB,
      caveats: [
        {
          enforcer: CONFIG.enforcer,
          terms: encodeLinkedTerms({
            ...owner,
            domainId: CONFIG.collectionId,
            manager: zeroAddress,
            delegateLink: linkB.hash,
          }),
          args: "0x",
        },
        expiry,
      ],
    };
    expect(shape([shortRoot], DM_A)).toEqual({
      ok: false,
      fault: { kind: "caveats", index: 0 },
    });
    expect(shape([onShortRoot, shortRoot], DM_B)).toEqual({
      ok: false,
      fault: { kind: "caveats", index: 1 },
    });
    expect(shape([shortOnTreeLink, treeLinkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "caveats", index: 0 },
    });
  });

  it("refuses a snapshot root, at the root or below: the app has no proofs to give, and signs none (ADRs 0159, 0162)", () => {
    const rootWithSnapshot = withRoot(
      treeLinkA,
      treeCaveat({
        ...owner,
        domainId: CONFIG.collectionId,
        manager: DM_A,
        delegateLink: zeroHash,
        snapshotRoot: ROOT,
      }),
    );
    expect(shape([rootWithSnapshot], DM_A)).toEqual({
      ok: false,
      fault: { kind: "caveats", index: 0 },
    });
    const delegationWithSnapshot: Delegation = {
      ...treeAToB,
      caveats: [
        treeCaveat({
          ...owner,
          domainId: CONFIG.collectionId,
          manager: zeroAddress,
          delegateLink: zeroHash,
          snapshotRoot: ROOT,
        }),
      ],
    };
    expect(shape([delegationWithSnapshot, treeLinkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "caveats", index: 0 },
    });
  });

  it("refuses a depth past MAX_PATH_HOPS: the enforcer reverts InvalidMaxDepth", () => {
    const tooDeep = (manager: Address): Caveat => {
      const terms = encodeTreeTerms({
        ...owner,
        domainId: CONFIG.collectionId,
        manager,
        delegateLink: zeroHash,
        maxDepth: BigInt(MAX_PATH_HOPS),
        snapshotRoot: zeroHash,
      });
      // the depth word, 0x08, raised to 0x09 in place: the encoder refuses it
      const word = 5 * 64 + 2;
      return {
        enforcer: CONFIG.enforcer,
        terms: `${terms.slice(0, word + 62)}09${terms.slice(word + 64)}` as Hex, // same length, the depth's last byte changed
        args: "0x",
      };
    };
    expect(shape([withRoot(treeLinkA, tooDeep(DM_A))], DM_A)).toEqual({
      ok: false,
      fault: { kind: "caveats", index: 0 },
    });
    expect(
      shape(
        [{ ...treeAToB, caveats: [tooDeep(zeroAddress)] }, treeLinkA],
        DM_B,
      ),
    ).toEqual({ ok: false, fault: { kind: "caveats", index: 0 } });
  });

  it("refuses a 224-byte root that is no manager link, and a 224-byte delegation that names a delegation account", () => {
    for (const caveat of [
      treeCaveat({
        ...owner,
        domainId: CONFIG.collectionId,
        manager: zeroAddress,
        delegateLink: zeroHash,
      }),
      treeCaveat({
        ...owner,
        domainId: CONFIG.collectionId,
        manager: DM_A,
        delegateLink: linkB.hash,
      }),
    ]) {
      expect(shape([withRoot(treeLinkA, caveat)], DM_A)).toEqual({
        ok: false,
        fault: { kind: "caveats", index: 0 },
      });
    }
    const namesAManager: Delegation = {
      ...treeAToB,
      caveats: [
        treeCaveat({
          ...owner,
          domainId: CONFIG.collectionId,
          manager: DM_A,
          delegateLink: zeroHash,
        }),
      ],
    };
    expect(shape([namesAManager, treeLinkA], DM_B)).toEqual({
      ok: false,
      fault: { kind: "caveats", index: 0 },
    });
  });

  it("refuses 224-byte terms whose address words are not canonical", () => {
    for (const word of [0, 3]) {
      expect(shape([dirtyWord(treeLinkA, word)], DM_A)).toEqual({
        ok: false,
        fault: { kind: "non-canonical-terms", index: 0 },
      });
      expect(shape([dirtyWord(treeAToB, word), treeLinkA], DM_B)).toEqual({
        ok: false,
        fault: { kind: "non-canonical-terms", index: 0 },
      });
    }
  });

  it("verifies a signed, live chain of 224-byte terms", async () => {
    expect(
      await verifyManagerChain(dmReads, [treeBToC, treeAToB, treeLinkA], {
        redeemer: DM_C,
        config: CONFIG,
      }),
    ).toEqual({
      ok: true,
      owner: A.address,
      hashes: [treeBToC.hash, treeAToB.hash, treeLinkA.hash],
    });
  });
});

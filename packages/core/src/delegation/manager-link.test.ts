import { ROOT_AUTHORITY, type Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  concat,
  createWalletClient,
  custom,
  encodeAbiParameters,
  encodeErrorResult,
  hashTypedData,
  hexToBigInt,
  keccak256,
  parseAbiParameters,
  parseEther,
  recoverTypedDataAddress,
  size,
  slice,
  toHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { failedRead } from "../test/failed-read";
import { fakeClient } from "../test/fake-network";
import { olderTerms } from "../test/older-terms";
import { deriveDelegationAccount } from "./delegation-account";
import { expiryCaveat } from "./delegations";
import { FRAMEWORK } from "./framework";
import {
  buildManagerLink,
  delegateLinkOf,
  frameworkCaveats,
  isManagerLinkLive,
  managerLinkHash,
  requireReadableTerms,
  signManagerLink,
} from "./manager-link";
import {
  TREE_TERMS_LENGTH,
  decodeEnforcerTerms,
  encodeTreeTerms,
  questVoteEnforcerErrorsAbi,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { delegationTypedData } from "./signing";
import { deriveVotingAccount } from "./voting-account";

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
/** A placeholder DAO level, for a deployment that has one (ADR 0112). */
const DAO: Hex = `0x${"da".repeat(32)}`;

/**
 * The three caveats ADR 0130 puts on the manager link after
 * `QuestVoteEnforcer`, as the ADR writes them: the framework v1.3.0
 * enforcers at their canonical addresses, and the selectors of `deposit` and
 * `depositBatch`.
 */
const ADR_0130 = {
  allowedTargets: "0x7F20f61b1f09b08D970938F6fa563634d65c4EeB",
  allowedMethods: "0x2c21fD0Cb9DC8445CB3fb0DC5E7Bb0Aca01842B5",
  allowedCalldata: "0xc2b0d624c1c4319760C96503BA27C347F3260f55",
  methods: "0x2fb1d270dea9423a",
} as const;

/** `AllowedCalldataEnforcer`'s terms: the start, 4, as a 32-byte word, then the wallet as a 32-byte word. */
const receiverTerms = (wallet: Address): Hex =>
  `0x${"00".repeat(31)}04${"00".repeat(12)}${wallet.slice(2).toLowerCase()}`;

/**
 * The manager link of trust-testing-account1 the stress test signed on 13579
 * (scratchpad st-state.json, user 1), with `QuestVoteEnforcer` alone, before
 * ADR 0130. Its hash is `getDelegationHash` read from the DelegationManager on
 * 13579, and it is not disabled (`disabledDelegations`), 2026-12-08.
 */
const REFERENCE = {
  wallet: "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74",
  votingAccount: "0xb6387Fa120e00122ae0A861D85bdfcE8FF933f96",
  manager: "0x9FC89E5804E90d7441150485919A6001657fA9d4",
  capPerQuest: parseEther("0.02"),
  salt: "0x00",
  signature:
    "0xbfb16d14c869bfb8c8a753c8e944e8d8e88c0c3bb55aa18ef03f73a75ae5174e41b85eef64955d0dad9b2fa93df4222510c402bb0ed1da513fc4674e44459b6a1b",
  hash: "0xf3c6d55e0aa50436c6c4d7c9a944315b88a81b92204e23a43d68d8985379ffd2",
} as const;

/** The reference link as it was signed: its one caveat, written out. */
const referenceLink: Delegation = {
  delegate: REFERENCE.manager,
  delegator: REFERENCE.votingAccount,
  authority: ROOT_AUTHORITY,
  caveats: [
    {
      enforcer: CONFIG.enforcer,
      terms: olderTerms(128, {
        wallet: REFERENCE.wallet,
        domainId: CONFIG.collectionId,
        capPerQuest: REFERENCE.capPerQuest,
        manager: REFERENCE.manager,
      }),
      args: "0x",
    },
  ],
  salt: REFERENCE.salt,
  signature: "0x",
};

/** The framework v1.3.0's typehashes (`utils/Constants.sol`). */
const CAVEAT_TYPEHASH = keccak256(
  toHex("Caveat(address enforcer,bytes terms)"),
);
const DELEGATION_TYPEHASH = keccak256(
  toHex(
    "Delegation(address delegate,address delegator,bytes32 authority,Caveat[] caveats,uint256 salt)Caveat(address enforcer,bytes terms)",
  ),
);
const EIP712_DOMAIN_TYPEHASH = keccak256(
  toHex(
    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
  ),
);

/** `EncoderLib._getDelegationHash` of the framework v1.3.0, written out: the hash the DelegationManager disables and chains name. */
const frameworkHash = (delegation: Delegation): Hex => {
  const caveatHashes = delegation.caveats.map((caveat) =>
    keccak256(
      encodeAbiParameters(parseAbiParameters("bytes32, address, bytes32"), [
        CAVEAT_TYPEHASH,
        caveat.enforcer,
        keccak256(caveat.terms),
      ]),
    ),
  );
  return keccak256(
    encodeAbiParameters(
      parseAbiParameters(
        "bytes32, address, address, bytes32, bytes32, uint256",
      ),
      [
        DELEGATION_TYPEHASH,
        delegation.delegate,
        delegation.delegator,
        delegation.authority,
        keccak256(concat(caveatHashes)),
        hexToBigInt(delegation.salt),
      ],
    ),
  );
};

/** The digest the DelegationManager checks a signature against (`getDelegationHash` on its EIP-712 domain). */
const frameworkDigest = (delegation: Delegation): Hex => {
  const domainSeparator = keccak256(
    encodeAbiParameters(
      parseAbiParameters("bytes32, bytes32, bytes32, uint256, address"),
      [
        EIP712_DOMAIN_TYPEHASH,
        keccak256(toHex("DelegationManager")),
        keccak256(toHex("1")),
        BigInt(CHAIN),
        FRAMEWORK.delegationManager,
      ],
    ),
  );
  return keccak256(
    concat(["0x1901", domainSeparator, frameworkHash(delegation)]),
  );
};

// Throwaway key, used only to sign typed data offline in this test.
const OWNER = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const OTHER = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
/** A MultiVault the chain's configuration does not name. */
const OTHER_VAULT: Address = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";

const walletOf = (account: typeof OWNER) =>
  createWalletClient({
    account,
    transport: custom({
      request: async () => {
        throw new Error("signing is local: no request reaches the network");
      },
    }),
  });

async function ownerLink(salt?: Hex): Promise<Delegation> {
  return buildManagerLink({
    config: CONFIG,
    wallet: OWNER.address,
    capPerQuest: parseEther("1"),
    manager: await deriveDelegationAccount(CHAIN, OWNER.address),
    salt,
  });
}

/**
 * The owner's manager link with the caveats after `QuestVoteEnforcer` other
 * than the framework's three for its wallet and the chain's MultiVault, in
 * their order (ADR 0130), by what is wrong.
 */
function withoutTheBounds(link: Delegation): [string, Delegation][] {
  const [questVote, targets, methods, calldata] = link.caveats;
  const expiry = expiryCaveat(1_900_000_000n);
  const variants: Record<string, Delegation["caveats"]> = {
    "QuestVoteEnforcer alone, as signed before ADR 0130": [questVote],
    "no AllowedTargets": [questVote, methods, calldata],
    "no AllowedMethods": [questVote, targets, calldata],
    "no AllowedCalldata": [questVote, targets, methods],
    "out of order": [questVote, methods, targets, calldata],
    "an expiry in place of AllowedCalldata": [
      questVote,
      targets,
      methods,
      expiry,
    ],
    "another MultiVault": [
      questVote,
      { ...targets, terms: OTHER_VAULT.toLowerCase() as Hex }, // an address's 20 bytes, as hex
      methods,
      calldata,
    ],
    "a second target": [
      questVote,
      { ...targets, terms: concat([targets.terms, OTHER_VAULT]) },
      methods,
      calldata,
    ],
    "deposit alone": [
      questVote,
      targets,
      { ...methods, terms: "0x2fb1d270" },
      calldata,
    ],
    "depositBatch then deposit": [
      questVote,
      targets,
      { ...methods, terms: "0xdea9423a2fb1d270" },
      calldata,
    ],
    // `redeem(address,bytes32,uint256,uint256,uint256)`
    "redeem allowed too": [
      questVote,
      targets,
      { ...methods, terms: concat([methods.terms, "0xa814c1fe"]) },
      calldata,
    ],
    "another receiver": [
      questVote,
      targets,
      methods,
      { ...calldata, terms: receiverTerms(OTHER.address) },
    ],
    "the receiver read at another offset": [
      questVote,
      targets,
      methods,
      {
        ...calldata,
        terms: encodeAbiParameters(parseAbiParameters("uint256, address"), [
          36n,
          OWNER.address,
        ]),
      },
    ],
    "AllowedTargets at another address": [
      questVote,
      { ...targets, enforcer: FRAMEWORK.enforcers.redeemer },
      methods,
      calldata,
    ],
    "an extra caveat": [questVote, targets, methods, calldata, expiry],
    "AllowedCalldata twice": [questVote, targets, methods, calldata, calldata],
  };
  return Object.entries(variants).map(([label, caveats]) => [
    label,
    { ...link, caveats },
  ]);
}

/**
 * The link's terms in the 128-byte layout, which the enforcer reads no more
 * (ADR 0186), and in 224 bytes with a snapshot root, which it reads: the app
 * signs and accepts neither (ADRs 0162, 0168).
 */
function notTheAppsTerms(link: Delegation): Delegation[] {
  const [questVote, ...bounds] = link.caveats;
  const read = decodeEnforcerTerms(questVote.terms);
  if (read?.kind !== "manager-link") throw new Error("Not a manager link");
  const { wallet, domainId, capPerQuest, manager } = read;
  return [
    olderTerms(128, { wallet, domainId, capPerQuest, manager }),
    encodeTreeTerms({
      wallet,
      domainId,
      capPerQuest,
      manager,
      delegateLink: zeroHash,
      maxDepth: 8n,
      snapshotRoot: `0x${"5a".repeat(32)}`,
    }),
  ].map((terms) => ({
    ...link,
    caveats: [{ ...questVote, terms }, ...bounds],
  }));
}

/** The terms of a delegation on every quest: no manager, so no manager link (ADR 0039). */
const aDelegationsTerms = encodeTreeTerms({
  wallet: OWNER.address,
  domainId: CONFIG.collectionId,
  capPerQuest: 1n,
  manager: zeroAddress,
  delegateLink: zeroHash,
  maxDepth: 8n,
  snapshotRoot: zeroHash,
});

describe("buildManagerLink", () => {
  it("goes from the wallet’s voting account to its DA, the DA named by the terms (ADR 0033)", async () => {
    const dm = await deriveDelegationAccount(CHAIN, OWNER.address);
    const va = await deriveVotingAccount(CHAIN, OWNER.address);
    const link = await ownerLink();

    expect(link.delegator).toBe(va.address);
    expect(link.delegate).toBe(dm.address);
    expect(link.authority).toBe(ROOT_AUTHORITY);
    expect(link.signature).toBe("0x");
    const [caveat] = link.caveats;
    expect(caveat.enforcer).toBe(CONFIG.enforcer);
    expect(caveat.args).toBe("0x");
    const terms = decodeEnforcerTerms(caveat.terms);
    expect(terms).toEqual({
      kind: "manager-link",
      wallet: OWNER.address,
      domainId: CONFIG.collectionId,
      capPerQuest: parseEther("1"),
      manager: dm.address,
      maxDepth: 8n,
      snapshotRoot: zeroHash,
    });
    expect(size(caveat.terms)).toBe(TREE_TERMS_LENGTH);
    // Carried review item: delegate == terms.manager.
    expect(terms?.kind === "manager-link" && terms.manager).toBe(link.delegate);
  });

  it("carries, after QuestVoteEnforcer, the framework’s three caveats that bound every vote: the MultiVault, deposit and depositBatch, the wallet as receiver (ADR 0130)", async () => {
    const link = await ownerLink();
    expect(link.caveats.map((c) => c.enforcer)).toEqual([
      CONFIG.enforcer,
      ADR_0130.allowedTargets,
      ADR_0130.allowedMethods,
      ADR_0130.allowedCalldata,
    ]);
    const [, targets, methods, calldata] = link.caveats;
    expect(targets.terms).toBe(CONFIG.multivault.toLowerCase());
    expect(methods.terms).toBe(ADR_0130.methods);
    expect(calldata.terms).toBe(receiverTerms(OWNER.address));
    expect(link.caveats.map((c) => c.args)).toEqual(["0x", "0x", "0x", "0x"]);
  });

  it("names the chain’s MultiVault and the link’s wallet in the three: they are frameworkCaveats", async () => {
    const link = await ownerLink();
    expect(link.caveats.slice(1)).toEqual(
      frameworkCaveats(CONFIG, OWNER.address),
    );
    expect(
      frameworkCaveats({ multivault: OTHER_VAULT }, OTHER.address),
    ).toEqual([
      {
        enforcer: ADR_0130.allowedTargets,
        terms: OTHER_VAULT.toLowerCase(),
        args: "0x",
      },
      {
        enforcer: ADR_0130.allowedMethods,
        terms: ADR_0130.methods,
        args: "0x",
      },
      {
        enforcer: ADR_0130.allowedCalldata,
        terms: receiverTerms(OTHER.address),
        args: "0x",
      },
    ]);
  });

  it("names a DA of a later version the same way (ADR 0036)", async () => {
    const v2 = await deriveDelegationAccount(CHAIN, OWNER.address, 2);
    const link = await buildManagerLink({
      config: CONFIG,
      wallet: OWNER.address,
      capPerQuest: 1n,
      manager: v2,
    });
    const terms = decodeEnforcerTerms(link.caveats[0].terms);
    expect(link.delegate).toBe(v2.address);
    expect(terms?.kind === "manager-link" && terms.manager).toBe(v2.address);
  });

  it("names the DAO where the deployment has a DAO level, so the member’s own votes reach every domain (ADR 0152)", async () => {
    const link = await buildManagerLink({
      config: { ...CONFIG, daoId: DAO },
      wallet: OWNER.address,
      capPerQuest: 1n,
      manager: await deriveDelegationAccount(CHAIN, OWNER.address),
    });
    const terms = decodeEnforcerTerms(link.caveats[0].terms);
    expect(terms?.kind === "manager-link" && terms.domainId).toBe(DAO);
  });

  it("names the collection where the deployment has no DAO level (ADR 0152)", async () => {
    const terms = decodeEnforcerTerms((await ownerLink()).caveats[0].terms);
    expect(terms?.kind === "manager-link" && terms.domainId).toBe(
      CONFIG.collectionId,
    );
  });

  it("signs the 224-byte terms, the only ones the app signs: the DAO at depth 8, no delegate link, the live tree (ADRs 0159, 0168)", async () => {
    const dm = await deriveDelegationAccount(CHAIN, OWNER.address);
    const link = await buildManagerLink({
      config: { ...CONFIG, daoId: DAO },
      wallet: OWNER.address,
      capPerQuest: parseEther("1"),
      manager: dm,
    });
    const [caveat] = link.caveats;
    expect(caveat.terms).toBe(
      encodeTreeTerms({
        wallet: OWNER.address,
        domainId: DAO,
        capPerQuest: parseEther("1"),
        manager: dm.address,
        delegateLink: zeroHash,
        maxDepth: 8n,
        snapshotRoot: zeroHash,
      }),
    );
    expect(decodeEnforcerTerms(caveat.terms)?.kind).toBe("manager-link");
    expect(link.caveats.slice(1)).toEqual(
      frameworkCaveats(CONFIG, OWNER.address),
    );
  });

  it("is a link the app accepts and signs: delegateLinkOf and signManagerLink take it", async () => {
    const link = await ownerLink();
    expect(await delegateLinkOf(CONFIG, OWNER.address, link)).toEqual({
      ok: true,
      delegateLink: managerLinkHash(link),
    });
    const signed = await signManagerLink(walletOf(OWNER), link, CONFIG);
    expect(signed.hash).toBe(managerLinkHash(link));
  });

  it("draws a fresh salt for each link when none is given", async () => {
    const [a, b] = await Promise.all([ownerLink(), ownerLink()]);
    expect(a.salt).not.toBe(b.salt);
  });

  it("refuses a DA derived from another wallet", async () => {
    await expect(
      buildManagerLink({
        config: CONFIG,
        wallet: OWNER.address,
        capPerQuest: 1n,
        manager: await deriveDelegationAccount(CHAIN, OTHER.address),
      }),
    ).rejects.toThrow(/delegation account/);
  });

  it("refuses a zero cap", async () => {
    await expect(
      buildManagerLink({
        config: CONFIG,
        wallet: OWNER.address,
        capPerQuest: 0n,
        manager: await deriveDelegationAccount(CHAIN, OWNER.address),
      }),
    ).rejects.toThrow(/cap/);
  });
});

describe("managerLinkHash", () => {
  it("is the SDK’s off-chain delegation hash, signed or not", async () => {
    const link = await ownerLink();
    const signed = await signManagerLink(walletOf(OWNER), link, CONFIG);
    expect(managerLinkHash(link)).toBe(getDelegationHashOffchain(link));
    expect(managerLinkHash(signed)).toBe(managerLinkHash(link));
  });

  it("is the hash the DelegationManager computed for the reference link of 13579", () => {
    expect(managerLinkHash(referenceLink)).toBe(REFERENCE.hash);
    expect(frameworkHash(referenceLink)).toBe(REFERENCE.hash);
  });

  it("hashes the four caveats in their order, as the framework’s EncoderLib does (ADR 0130)", async () => {
    const link = await ownerLink(`0x${"5a".repeat(32)}`);
    expect(managerLinkHash(link)).toBe(frameworkHash(link));
    const [questVote, targets, methods, calldata] = link.caveats;
    expect(
      managerLinkHash({
        ...link,
        caveats: [questVote, methods, targets, calldata],
      }),
    ).not.toBe(managerLinkHash(link));
  });
});

describe("signManagerLink", () => {
  it("signs the DelegationManager’s EIP-712 payload with the wallet, which the VA checks by ERC-1271", async () => {
    const link = await ownerLink();
    const signed = await signManagerLink(walletOf(OWNER), link, CONFIG);
    expect(signed.hash).toBe(managerLinkHash(link));
    const signer = await recoverTypedDataAddress({
      ...delegationTypedData(link, CHAIN),
      signature: signed.signature,
    });
    expect(signer).toBe(OWNER.address);
  });

  it("signs, for the four caveats, the digest the DelegationManager checks (ADR 0130)", async () => {
    const link = await ownerLink();
    expect(hashTypedData(delegationTypedData(link, CHAIN))).toBe(
      frameworkDigest(link),
    );
  });

  it("produces the payload the reference link was signed over on 13579", async () => {
    const signer = await recoverTypedDataAddress({
      ...delegationTypedData(referenceLink, CHAIN),
      signature: REFERENCE.signature,
    });
    expect(signer).toBe(REFERENCE.wallet);
  });

  it("refuses a wallet other than the one the terms name", async () => {
    const link = await ownerLink();
    await expect(
      signManagerLink(walletOf(OTHER), link, CONFIG),
    ).rejects.toThrow(/wallet/);
  });

  it("refuses a link whose first caveat is not this deployment’s QuestVoteEnforcer with the 224-byte manager-link terms on the live tree (ADR 0168)", async () => {
    const link = await ownerLink();
    const [questVote, ...bounds] = link.caveats;
    const forged: Delegation[] = [
      { ...link, caveats: [] },
      {
        ...link,
        caveats: [
          {
            ...questVote,
            enforcer: "0x6666666666666666666666666666666666666666",
          },
          ...bounds,
        ],
      },
      {
        ...link,
        caveats: [
          {
            ...questVote,
            terms: aDelegationsTerms,
          },
          ...bounds,
        ],
      },
      { ...link, caveats: [...bounds, questVote] },
      ...notTheAppsTerms(link),
    ];
    for (const candidate of forged) {
      await expect(
        signManagerLink(walletOf(OWNER), candidate, CONFIG),
      ).rejects.toThrow(/Only a manager link/);
    }
  });

  it("refuses a link without exactly the framework’s three caveats after QuestVoteEnforcer (ADR 0130)", async () => {
    for (const [label, candidate] of withoutTheBounds(await ownerLink())) {
      await expect(
        signManagerLink(walletOf(OWNER), candidate, CONFIG),
        label,
      ).rejects.toThrow(/framework’s three caveats/);
    }
  });

  it("refuses a link built for another MultiVault than the chain’s", async () => {
    const elsewhere = await buildManagerLink({
      config: { ...CONFIG, multivault: OTHER_VAULT },
      wallet: OWNER.address,
      capPerQuest: 1n,
      manager: await deriveDelegationAccount(CHAIN, OWNER.address),
    });
    await expect(
      signManagerLink(walletOf(OWNER), elsewhere, CONFIG),
    ).rejects.toThrow(/framework’s three caveats/);
  });
});

describe("delegateLinkOf", () => {
  let link: Delegation;
  beforeAll(async () => {
    link = await ownerLink();
  });

  it("brands the hash of a delegate’s full manager link", async () => {
    const result = await delegateLinkOf(CONFIG, OWNER.address, link);
    expect(result).toEqual({ ok: true, delegateLink: managerLinkHash(link) });
  });

  it("rejects a link whose delegator is not the wallet’s voting account", async () => {
    const dm = await deriveDelegationAccount(CHAIN, OWNER.address);
    const other = await deriveVotingAccount(CHAIN, OTHER.address);
    for (const delegator of [dm.address, other.address]) {
      const result = await delegateLinkOf(CONFIG, OWNER.address, {
        ...link,
        delegator,
      });
      expect(result).toEqual({ ok: false, reason: "not-from-voting-account" });
    }
  });

  it("rejects a link whose delegate is not the delegation account its terms name", async () => {
    const elsewhere = await deriveDelegationAccount(CHAIN, OWNER.address, 2);
    const result = await delegateLinkOf(CONFIG, OWNER.address, {
      ...link,
      delegate: elsewhere.address,
    });
    expect(result).toEqual({ ok: false, reason: "delegate-not-manager" });
  });

  it("rejects a link of another wallet", async () => {
    const result = await delegateLinkOf(CONFIG, OTHER.address, link);
    expect(result).toEqual({ ok: false, reason: "wrong-wallet" });
  });

  it("rejects what is not a manager link of the 224-byte terms on the live tree (ADR 0168)", async () => {
    const [questVote, ...bounds] = link.caveats;
    const forged: Delegation[] = [
      { ...link, authority: `0x${"01".repeat(32)}` },
      { ...link, caveats: [] },
      {
        ...link,
        caveats: [
          { ...questVote, enforcer: FRAMEWORK.enforcers.timestamp },
          ...bounds,
        ],
      },
      {
        ...link,
        caveats: [{ ...questVote, terms: aDelegationsTerms }, ...bounds],
      },
      { ...link, caveats: [...bounds, questVote] },
      ...notTheAppsTerms(link),
    ];
    for (const candidate of forged) {
      expect(await delegateLinkOf(CONFIG, OWNER.address, candidate)).toEqual({
        ok: false,
        reason: "not-a-manager-link",
      });
    }
  });

  it("rejects a manager link without exactly the framework’s three caveats after QuestVoteEnforcer (ADR 0130)", async () => {
    for (const [label, candidate] of withoutTheBounds(link)) {
      expect(
        await delegateLinkOf(CONFIG, OWNER.address, candidate),
        label,
      ).toEqual({ ok: false, reason: "framework-caveats" });
    }
  });

  it("rejects the reference link of 13579: 128-byte terms (ADR 0168), and QuestVoteEnforcer alone, signed before ADR 0130", async () => {
    expect(
      await delegateLinkOf(CONFIG, REFERENCE.wallet, {
        ...referenceLink,
        signature: REFERENCE.signature,
      }),
    ).toEqual({ ok: false, reason: "not-a-manager-link" });
  });

  it("rejects a manager link the chain’s MultiVault is not named in", async () => {
    const elsewhere = await buildManagerLink({
      config: { ...CONFIG, multivault: OTHER_VAULT },
      wallet: OWNER.address,
      capPerQuest: 1n,
      manager: await deriveDelegationAccount(CHAIN, OWNER.address),
    });
    expect(await delegateLinkOf(CONFIG, OWNER.address, elsewhere)).toEqual({
      ok: false,
      reason: "framework-caveats",
    });
  });
});

describe("isManagerLinkLive", () => {
  const reads = (disabled: boolean) => {
    const readContract = vi.fn<() => Promise<boolean>>(async () => disabled);
    return {
      client: { readContract } as unknown as Pick<PublicClient, "readContract">,
      readContract,
    }; // only `readContract` is reached
  };

  it("is live while the DelegationManager does not report it disabled", async () => {
    const { client, readContract } = reads(false);
    expect(await isManagerLinkLive(client, REFERENCE.hash)).toBe(true);
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: FRAMEWORK.delegationManager,
        functionName: "disabledDelegations",
        args: [REFERENCE.hash],
      }),
    );
  });

  it("is dead once disabled", async () => {
    const { client } = reads(true);
    expect(await isManagerLinkLive(client, REFERENCE.hash)).toBe(false);
  });
});

describe("requireReadableTerms: the enforcer reads a link’s terms before anything is signed (ADR 0195)", () => {
  const REFUSAL =
    "Delegation is not available on this network yet: your wallet can still vote";
  /** A client whose read of the enforcer answers, or fails, as `answer` does. */
  const reads = (answer: () => Promise<unknown>) => {
    const readContract = vi.fn<() => Promise<unknown>>(answer);
    return {
      client: { readContract } as unknown as Pick<PublicClient, "readContract">,
      readContract,
    }; // only `readContract` is reached
  };
  const failing = (failure: Error) =>
    reads(async () => {
      throw failure;
    }).client;

  it("asks the manifest’s enforcer to read the exact terms the link signs", async () => {
    const link = await ownerLink();
    const { client, readContract } = reads(async () => ({}));
    await expect(
      requireReadableTerms(client, CONFIG, link),
    ).resolves.toBeUndefined();
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: CONFIG.enforcer,
        functionName: "getTermsInfo",
        args: [link.caveats[0].terms],
      }),
    );
  });

  it("refuses when the enforcer reverts on the terms: one of another version", async () => {
    const link = await ownerLink();
    const reverted = await failedRead({
      reverts: encodeErrorResult({
        abi: questVoteEnforcerErrorsAbi,
        errorName: "InvalidTermsLength",
        args: [BigInt(TREE_TERMS_LENGTH)],
      }),
    });
    const refusal = requireReadableTerms(failing(reverted), CONFIG, link);
    await expect(refusal).rejects.toThrow(REFUSAL);
    await expect(refusal).rejects.toMatchObject({ cause: reverted });
  });

  it("refuses when the manifest’s address holds no contract", async () => {
    const link = await ownerLink();
    const noCode = await failedRead({ returns: "0x" });
    await expect(
      requireReadableTerms(failing(noCode), CONFIG, link),
    ).rejects.toThrow(REFUSAL);
  });

  it("keeps a node’s own failure: it says nothing of the enforcer", async () => {
    const link = await ownerLink();
    const failure = await failedRead({
      error: { code: -32603, message: "Internal error" },
    });
    await expect(
      requireReadableTerms(failing(failure), CONFIG, link),
    ).rejects.toBe(failure);
  });

  describe("on the tests’ network, whose enforcer reads terms as `getTermsInfo` does (ADR 0186)", () => {
    /** `link` with other terms in its `QuestVoteEnforcer` caveat. */
    const withTerms = (link: Delegation, terms: Hex): Delegation => ({
      ...link,
      caveats: [{ ...link.caveats[0], terms }, ...link.caveats.slice(1)],
    });

    it("reads the manager link the app builds", async () => {
      await expect(
        requireReadableTerms(fakeClient, CONFIG, await ownerLink()),
      ).resolves.toBeUndefined();
    });

    it.each<[string, (terms: Hex) => Hex]>([
      [
        "terms of another length, as the 160 bytes an older enforcer read",
        (terms) => slice(terms, 0, 160),
      ],
      [
        "a depth past the 8 hops a path may have",
        (terms) =>
          concat([
            slice(terms, 0, 160),
            toHex(9n, { size: 32 }),
            slice(terms, 192),
          ]),
      ],
      [
        "a wallet word with stray upper bytes",
        (terms) => concat(["0xff", slice(terms, 1)]),
      ],
      [
        "a manager word with stray upper bytes",
        (terms) => concat([slice(terms, 0, 96), "0xff", slice(terms, 97)]),
      ],
    ])("refuses %s", async (_what, change) => {
      const link = await ownerLink();
      await expect(
        requireReadableTerms(
          fakeClient,
          CONFIG,
          withTerms(link, change(link.caveats[0].terms)),
        ),
      ).rejects.toThrow(REFUSAL);
    });
  });
});

describe("the move flow never re-enables a manager link", () => {
  // Carried review item (spec/plan/delegation-account.md, step 4): a disabled
  // manager link stays disabled; moving DA signs a new one.
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sources(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });

  it("no source calls enableDelegation", () => {
    // packages/core/src and apps/web/src, never a node_modules folder
    const roots = ["..", "../../../../apps/web/src"].map((path) =>
      fileURLToPath(new URL(path, import.meta.url)),
    );
    const callers = roots
      .flatMap(sources)
      .filter((path) =>
        /\benableDelegation\b/.test(readFileSync(path, "utf8")),
      );
    expect(callers).toEqual([]);
  });
});

// @vitest-environment node
import type { Caveat } from "@metamask/smart-accounts-kit";
import {
  concat,
  decodeFunctionData,
  getAddress,
  keccak256,
  size,
  sliceHex,
  stringToHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { multivaultV2Abi } from "../intuition/abi";
import { MANAGER_VERSIONS } from "../quests/resolution";
import type { GraphqlRequest } from "../quests/schedule";
import * as world from "../test/manager-world";
import { deriveDelegationAccount } from "./delegation-account";
import { signDelegationWithKey } from "./manager-key";
import {
  accountLinkTriples,
  checkManagerPublication,
  DELEGATES_TO_LABEL,
  decodeManagerPublication,
  encodeManagerPublication,
  prepareAccountLinks,
  prepareManagerLinkPublication,
  prepareManagerPublication,
  resolveDelegatesTo,
  signsForDelegator,
  type ManagerPublication,
} from "./publication";
import {
  TREE_TERMS_LENGTH,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import type { SignedDelegation } from "./signing";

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
const PREDICATE: Hex = `0x${"d7".repeat(32)}`;
// Throwaway key, used only as a fixture creator address in this test.
const A = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);

/** The indexer at the network boundary: atoms by label. */
const graphWithAtoms =
  (atoms: Array<{ term_id: string; type: string }>): GraphqlRequest =>
  async (_query, variables) => {
    expect(variables).toMatchObject({ label: DELEGATES_TO_LABEL });
    return {
      atoms: atoms.map((a) => ({
        ...a,
        label: DELEGATES_TO_LABEL,
        image: null,
        data: "ipfs://x",
        created_at: "now",
        creator_id: A.address,
      })),
    };
  };

describe("resolveDelegatesTo", () => {
  it("resolves the predicate’s term_id at runtime, a structured atom before a plain string", async () => {
    const gql = graphWithAtoms([
      { term_id: `0x${"01".repeat(32)}`, type: "TextObject" },
      { term_id: PREDICATE, type: "Thing" },
    ]);
    expect(await resolveDelegatesTo(gql)).toEqual({
      kind: "found",
      predicateId: PREDICATE,
    });
  });

  it("is predicate-missing when no structured atom carries the label (plan, open point 1)", async () => {
    expect(await resolveDelegatesTo(graphWithAtoms([]))).toEqual({
      kind: "predicate-missing",
      label: DELEGATES_TO_LABEL,
    });
    expect(
      await resolveDelegatesTo(
        graphWithAtoms([{ term_id: PREDICATE, type: "TextObject" }]),
      ),
    ).toEqual({
      kind: "predicate-missing",
      label: DELEGATES_TO_LABEL,
    });
  });

  it("rejects a response that is not the atoms list", async () => {
    await expect(
      resolveDelegatesTo(async () => ({ atoms: [{ term_id: "nope" }] })),
    ).rejects.toThrow(ZodError);
  });
});

const ATOM_COST = 1_000_000_001_000_000n;
const TRIPLE_COST = 1_000_000_002_000_000n;
const atomIdOf = (data: Hex) => keccak256(data);

/** MultiVault reads at the network boundary; `existing` are the term ids already created. */
const vaultReads = (existing: Hex[] = []) => {
  const previews: Array<{ functionName: string; args: readonly unknown[] }> =
    [];
  const client = {
    readContract: async ({
      address,
      functionName,
      args = [],
    }: {
      address: Address;
      functionName: string;
      args?: readonly unknown[];
    }) => {
      expect(address).toBe(CONFIG.multivault);
      switch (functionName) {
        case "getAtomCost":
          return ATOM_COST;
        case "getTripleCost":
          return TRIPLE_COST;
        case "calculateAtomId":
          return atomIdOf(args[0] as Hex); // the atom data
        case "calculateTripleId":
          return keccak256(concat(args as Hex[])); // subject, predicate, object
        case "isTermCreated":
          return existing.includes(args[0] as Hex); // the term id
        case "previewAtomCreate":
          previews.push({ functionName, args });
          return [0n, 0n, 0n];
        case "previewTripleCreate":
          // The deployed MultiVault previews a triple from its subject,
          // predicate and object, then the assets, and reverts on the old
          // (termId, assets) form.
          if (args.length !== 4) throw new Error("execution reverted");
          previews.push({ functionName, args });
          return [0n, 0n, 0n];
        default:
          throw new Error(`unexpected read ${functionName}`);
      }
    },
  } as unknown as PublicClient; // only `readContract` is reached
  return { client, previews };
};

const URI = "ipfs://bafkreidelegation";

describe("payload version 2: chains through the delegation account (ADRs 0041, 0047)", () => {
  let a: world.Member;
  let b: world.Member;
  let c: world.Member;
  let aToB: SignedDelegation;
  let bToC: SignedDelegation;

  beforeAll(async () => {
    [a, b, c] = await Promise.all([
      world.member(0),
      world.member(1),
      world.member(2),
    ]);
    aToB = await world.delegate(a, b);
    bToC = await world.relay(b, aToB, c);
  });

  const check = (p: ManagerPublication, members = [a, b, c]) =>
    checkManagerPublication(world.chainReads(members).client, world.CONFIG, p);

  describe("encodeManagerPublication / decodeManagerPublication", () => {
    it("round-trips a delegation, a relay and a manager link with their kind and both wallets", () => {
      for (const p of [
        world.publication("delegation", a, b, aToB),
        world.publication("relay", b, c, bToC),
        world.publication("manager-link", a, a, a.link),
      ]) {
        const thing = encodeManagerPublication(p);
        expect(thing.description.length).toBeLessThanOrEqual(5000);
        expect(JSON.parse(thing.description)).toMatchObject({
          type: "quest-delegation",
          version: 2,
          kind: p.kind,
        });
        expect(decodeManagerPublication(thing.description)).toEqual(p);
      }
      expect(
        encodeManagerPublication(
          world.publication("manager-link", a, a, a.link),
        ).name,
      ).toBe(`Quest manager link ${a.link.hash}`);
      expect(
        encodeManagerPublication(world.publication("relay", b, c, bToC)).name,
      ).toBe(`Quest relay ${bToC.hash}`);
    });

    it("reads a version-1 payload as unreadable (ADR 0047)", () => {
      const v1 = JSON.stringify({
        type: "quest-delegation",
        version: 1,
        chainId: CHAIN,
        delegation: aToB,
      });
      expect(decodeManagerPublication(v1)).toBeNull();
    });

    it("reads a kind its authority contradicts, or a malformed payload, as unreadable", () => {
      const good = JSON.parse(
        encodeManagerPublication(world.publication("delegation", a, b, aToB))
          .description,
      );
      const bad = [
        JSON.stringify({ ...good, kind: "manager-link" }),
        JSON.stringify({ ...good, kind: "other" }),
        JSON.stringify({ ...good, from: "A" }),
        JSON.stringify({ ...good, to: undefined }),
        JSON.stringify({ ...good, version: 3 }),
        JSON.stringify({
          ...good,
          delegation: { ...good.delegation, signature: "0x" },
        }),
      ];
      for (const description of bad)
        expect(decodeManagerPublication(description)).toBeNull();
      const link = JSON.parse(
        encodeManagerPublication(
          world.publication("manager-link", a, a, a.link),
        ).description,
      );
      expect(
        decodeManagerPublication(
          JSON.stringify({ ...link, kind: "delegation" }),
        ),
      ).toBeNull();
    });

    it("refuses to encode an unsigned link or a kind its authority contradicts", () => {
      expect(() =>
        encodeManagerPublication(
          world.publication("delegation", a, b, { ...aToB, signature: "0x" }),
        ),
      ).toThrow("Only a signed delegation is published");
      expect(() =>
        encodeManagerPublication(world.publication("manager-link", a, a, aToB)),
      ).toThrow("A manager link does not have this authority");
      expect(() =>
        encodeManagerPublication(world.publication("relay", a, a, a.link)),
      ).toThrow("A relay does not have this authority");
    });
  });

  describe("checkManagerPublication", () => {
    it("accepts a delegation, a relay and a manager link of 224-byte terms that name the delegate’s wallet (ADR 0168)", async () => {
      for (const link of [a.link, aToB, bToC])
        expect(size(link.caveats[0].terms)).toBe(TREE_TERMS_LENGTH);
      expect(await check(world.publication("delegation", a, b, aToB))).toEqual({
        ok: true,
      });
      expect(await check(world.publication("relay", b, c, bToC))).toEqual({
        ok: true,
      });
      expect(
        await check(world.publication("manager-link", a, a, a.link)),
      ).toEqual({ ok: true });
    });

    // the pages and the picker count what this accepts, and the vote refuses all three (ADRs 0162, 0168)
    it.each<[string, (questVote: Caveat) => Caveat[]]>([
      [
        "in the 160-byte layout",
        (questVote) => [
          { ...questVote, terms: sliceHex(questVote.terms, 0, 160) },
        ],
      ],
      [
        "under a snapshot root",
        (questVote) => [
          {
            ...questVote,
            terms: concat([
              sliceHex(questVote.terms, 0, 192),
              `0x${"5a".repeat(32)}`,
            ]),
          },
        ],
      ],
      [
        "with a second caveat the app does not sign",
        (questVote) => [
          questVote,
          { enforcer: world.PUBLISHER, terms: "0x", args: "0x" },
        ],
      ],
    ])(
      "refuses a delegation %s, as the chain checks do",
      async (_label, change) => {
        const honest = await world.delegate(a, b);
        const signed = await signDelegationWithKey(
          a.key,
          { ...honest, caveats: change(honest.caveats[0]) },
          world.CHAIN,
        );
        expect(
          await check(world.publication("delegation", a, b, signed)),
        ).toEqual({ ok: false, fault: { kind: "terms" } });
      },
    );

    it("accepts a delegate named by a DA of a later version (v1..MANAGER_VERSIONS)", async () => {
      const v3 = await deriveDelegationAccount(CHAIN, b.wallet, 3);
      const moved = { ...b, manager: v3 };
      const toV3 = await world.delegate(a, moved);
      expect(await check(world.publication("delegation", a, b, toV3))).toEqual({
        ok: true,
      });
      const v6 = await deriveDelegationAccount(
        CHAIN,
        b.wallet,
        MANAGER_VERSIONS + 1,
      );
      const tooFar = await world.delegate(a, { ...b, manager: v6 });
      expect(
        await check(world.publication("delegation", a, b, tooFar)),
      ).toEqual({
        ok: false,
        fault: {
          kind: "delegate-not-a-manager",
          delegate: v6.address,
          wallet: b.wallet,
        },
      });
    });

    it("refuses a delegate that is not a DA of the wallet the triple names", async () => {
      expect(await check(world.publication("delegation", a, c, aToB))).toEqual({
        ok: false,
        fault: {
          kind: "delegate-not-a-manager",
          delegate: b.manager.address,
          wallet: c.wallet,
        },
      });
    });

    it("refuses a delegator that is not a DA of the signing wallet, or a delegation whose terms name another owner", async () => {
      expect(await check(world.publication("relay", c, c, bToC))).toEqual({
        ok: false,
        fault: {
          kind: "delegator-not-a-manager",
          delegator: b.manager.address,
          wallet: c.wallet,
        },
      });
      expect(
        await check({
          ...world.publication("delegation", a, b, aToB),
          from: b.wallet,
        }),
      ).toMatchObject({
        ok: false,
        fault: { kind: "not-the-owner" },
      });
    });

    it("refuses a bad signature: not by a signer of the delegator DA", async () => {
      const forged = await signDelegationWithKey(c.key, aToB, CHAIN);
      expect(
        await check(world.publication("delegation", a, b, forged)),
      ).toEqual({ ok: false, fault: { kind: "bad-signature" } });
      // an undeployed delegator DA answers nothing: a refusal
      expect(
        await check(world.publication("delegation", a, b, aToB), [b, c]),
      ).toEqual({ ok: false, fault: { kind: "bad-signature" } });
    });

    it("refuses a manager link that is not the wallet’s own, or that names another wallet as object", async () => {
      expect(
        await check(world.publication("manager-link", a, b, a.link)),
      ).toMatchObject({ ok: false, fault: { kind: "not-the-owner" } });
      expect(
        await check({ ...world.publication("manager-link", b, b, a.link) }),
      ).toEqual({
        ok: false,
        fault: { kind: "manager-link", reason: "wrong-wallet" },
      });
    });

    it("refuses a publication for another chain", async () => {
      expect(
        await check({
          ...world.publication("delegation", a, b, aToB),
          chainId: 1155,
        }),
      ).toEqual({
        ok: false,
        fault: { kind: "other-chain", chainId: 1155 },
      });
    });
  });

  describe("signsForDelegator: what the publisher asks of the account that asks to publish", () => {
    it("is true for a signer of the delegator DA (the wallet or its browser key), false for anyone else", async () => {
      const { client } = world.chainReads([a, b, c]);
      const p = world.publication("delegation", a, b, aToB);
      expect(await signsForDelegator(client, p, a.key.address)).toBe(true);
      expect(await signsForDelegator(client, p, a.wallet)).toBe(true);
      expect(await signsForDelegator(client, p, b.key.address)).toBe(false);
    });

    it("is the wallet itself for a manager link, and false where the DA does not exist", async () => {
      const { client } = world.chainReads([b, c]);
      const link = world.publication("manager-link", a, a, a.link);
      expect(await signsForDelegator(client, link, a.wallet)).toBe(true);
      expect(await signsForDelegator(client, link, a.key.address)).toBe(false);
      expect(
        await signsForDelegator(
          client,
          world.publication("delegation", a, b, aToB),
          a.key.address,
        ),
      ).toBe(false);
    });
  });

  describe("prepareManagerPublication", () => {
    it("names the delegate’s wallet as the triple’s object, not its DA (ADR 0041)", async () => {
      const { client } = vaultReads();
      const p = world.publication("delegation", a, b, aToB);
      const plan = await prepareManagerPublication({
        client,
        pin: async () => URI,
        multivault: CONFIG.multivault,
        predicateId: PREDICATE,
        publication: p,
      });
      if (plan.kind !== "ready") throw new Error("expected a plan");
      const walletAtom = atomIdOf(stringToHex(getAddress(b.wallet)));
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: plan.calls[0].data! })
          .args[0],
      ).toEqual([stringToHex(URI), stringToHex(getAddress(b.wallet))]);
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: plan.calls[1].data! })
          .args,
      ).toEqual([
        [atomIdOf(stringToHex(URI))],
        [PREDICATE],
        [walletAtom],
        [TRIPLE_COST],
      ]);
    });

    it("refuses a manager link: it goes under has delegation account (ADR 0053)", async () => {
      const { client } = vaultReads();
      const link = world.publication("manager-link", a, a, a.link);
      expect(() =>
        prepareManagerPublication({
          client,
          pin: async () => URI,
          multivault: CONFIG.multivault,
          predicateId: PREDICATE,
          publication: link,
        }),
      ).toThrow(/has delegation account/);
    });

    it("is pin-failed when pinning fails or returns no ipfs:// URI, and sends no chain read (ADR 0014)", async () => {
      const client = {
        readContract: async () => {
          throw new Error("no read after a failed pin");
        },
      } as unknown as PublicClient; // never reached when the pin fails
      const p = world.publication("delegation", a, b, aToB);
      const args = {
        client,
        multivault: CONFIG.multivault,
        predicateId: PREDICATE,
        publication: p,
      };
      expect(
        await prepareManagerPublication({
          ...args,
          pin: async () => {
            throw new Error("Could not save: HTTP 401");
          },
        }),
      ).toEqual({ kind: "pin-failed", reason: "Could not save: HTTP 401" });
      expect(
        await prepareManagerPublication({
          ...args,
          pin: async () => "https://example.com/x",
        }),
      ).toEqual({
        kind: "pin-failed",
        reason: "The pin returned no ipfs:// URI",
      });
    });

    it("sends only the triple when both atoms exist, nothing when the triple exists too (ADR 0014)", async () => {
      const p = world.publication("delegation", a, b, aToB);
      const prepare = (existing: Hex[]) =>
        prepareManagerPublication({
          client: vaultReads(existing).client,
          pin: async () => URI,
          multivault: CONFIG.multivault,
          predicateId: PREDICATE,
          publication: p,
        });
      const thing = atomIdOf(stringToHex(URI));
      const wallet = atomIdOf(stringToHex(getAddress(b.wallet)));
      const onlyTriple = await prepare([thing, wallet]);
      if (onlyTriple.kind !== "ready") throw new Error("expected a plan");
      expect(
        onlyTriple.calls.map(
          (c) =>
            decodeFunctionData({ abi: multivaultV2Abi, data: c.data! })
              .functionName,
        ),
      ).toEqual(["createTriples"]);
      const triple = keccak256(concat([thing, PREDICATE, wallet]));
      expect(await prepare([thing, wallet, triple])).toMatchObject({
        kind: "ready",
        calls: [],
      });
    });
  });

  describe("prepareManagerLinkPublication: (wallet, has delegation account, L) (ADR 0053)", () => {
    const HAS_DM: Hex = `0x${"a2".repeat(32)}`;

    it("pins the v2 payload and writes the wallet as subject, the payload atom as object", async () => {
      const { client, previews } = vaultReads();
      const pinned: string[] = [];
      const link = world.publication("manager-link", a, a, a.link);
      const plan = await prepareManagerLinkPublication({
        client,
        pin: async (thing) => {
          pinned.push(thing.description);
          return URI;
        },
        multivault: CONFIG.multivault,
        predicateId: HAS_DM,
        publication: link,
        stake: 7n,
      });
      if (plan.kind !== "ready") throw new Error("expected a plan");
      expect(pinned).toEqual([encodeManagerPublication(link).description]);
      const walletAtom = atomIdOf(stringToHex(getAddress(a.wallet)));
      const linkAtom = atomIdOf(stringToHex(URI));
      expect(plan.parts).toEqual([
        { kind: "atoms", atoms: ["delegation", "account"] },
        { kind: "triple" },
      ]);
      expect(plan.tripleId).toBe(
        keccak256(concat([walletAtom, HAS_DM, linkAtom])),
      );
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: plan.calls[1].data! })
          .args,
      ).toEqual([[walletAtom], [HAS_DM], [linkAtom], [TRIPLE_COST + 7n]]);
      expect(plan.calls[1].value).toBe(TRIPLE_COST + 7n);
      expect(previews.map((p) => p.functionName)).toEqual([
        "previewAtomCreate",
        "previewAtomCreate",
        "previewTripleCreate",
      ]);
      expect(previews[2].args).toEqual([
        walletAtom,
        HAS_DM,
        linkAtom,
        TRIPLE_COST + 7n,
      ]);
    });

    it("refuses a delegation or relay: they go under delegates to", async () => {
      const { client } = vaultReads();
      const p = world.publication("delegation", a, b, aToB);
      expect(() =>
        prepareManagerLinkPublication({
          client,
          pin: async () => URI,
          multivault: CONFIG.multivault,
          predicateId: HAS_DM,
          publication: p,
        }),
      ).toThrow(/Only a manager link/);
    });
  });

  describe("account links: (wallet, has voting account, VA); the DA is named by the manager link (ADR 0053)", () => {
    const HAS_VA: Hex = `0x${"a1".repeat(32)}`;
    const HAS_DM: Hex = `0x${"a2".repeat(32)}`;

    it("builds the voting-account triple when the manifest names its predicate, never a DA triple", () => {
      expect(
        accountLinkTriples({
          predicates: {
            hasVotingAccountId: HAS_VA,
            hasDelegationManagerId: HAS_DM,
          },
          wallet: a.wallet,
          votingAccount: a.votingAccount,
        }),
      ).toEqual([
        {
          kind: "voting-account",
          subject: a.wallet,
          predicateId: HAS_VA,
          object: a.votingAccount,
        },
      ]);
    });

    it("builds nothing when the manifest does not name has voting account", () => {
      const args = { wallet: a.wallet, votingAccount: a.votingAccount };
      expect(
        accountLinkTriples({
          ...args,
          predicates: {
            hasVotingAccountId: null,
            hasDelegationManagerId: null,
          },
        }),
      ).toEqual([]);
      expect(
        accountLinkTriples({
          ...args,
          predicates: {
            hasVotingAccountId: null,
            hasDelegationManagerId: HAS_DM,
          },
        }),
      ).toEqual([]);
    });

    it("creates the missing account atoms, then the missing triple, previewed at the costs read on chain", async () => {
      const triples = accountLinkTriples({
        predicates: {
          hasVotingAccountId: HAS_VA,
          hasDelegationManagerId: HAS_DM,
        },
        wallet: a.wallet,
        votingAccount: a.votingAccount,
      });
      const data = (x: Address) => stringToHex(getAddress(x));
      const walletAtom = atomIdOf(data(a.wallet));
      const vaAtom = atomIdOf(data(a.votingAccount));
      const { client, previews } = vaultReads([walletAtom]);
      const calls = await prepareAccountLinks({
        client,
        multivault: CONFIG.multivault,
        triples,
        stake: 3n,
      });
      expect(calls).toHaveLength(2);
      expect(calls[0]).toMatchObject({
        to: CONFIG.multivault,
        value: ATOM_COST,
      });
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: calls[0].data! }),
      ).toEqual({
        functionName: "createAtoms",
        args: [[data(a.votingAccount)], [ATOM_COST]],
      });
      expect(calls[1].value).toBe(TRIPLE_COST + 3n);
      expect(
        decodeFunctionData({ abi: multivaultV2Abi, data: calls[1].data! }),
      ).toEqual({
        functionName: "createTriples",
        args: [[walletAtom], [HAS_VA], [vaAtom], [TRIPLE_COST + 3n]],
      });
      expect(previews.map((p) => p.functionName)).toEqual([
        "previewAtomCreate",
        "previewTripleCreate",
      ]);
      expect(previews[1].args).toEqual([
        walletAtom,
        HAS_VA,
        vaAtom,
        TRIPLE_COST + 3n,
      ]);
      const vaTriple = keccak256(concat([walletAtom, HAS_VA, vaAtom]));
      expect(
        await prepareAccountLinks({
          client: vaultReads([walletAtom, vaAtom, vaTriple]).client,
          multivault: CONFIG.multivault,
          triples,
        }),
      ).toEqual([]);
      expect(
        await prepareAccountLinks({
          client,
          multivault: CONFIG.multivault,
          triples: [],
        }),
      ).toEqual([]);
    });
  });
});

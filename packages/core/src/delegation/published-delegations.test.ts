// @vitest-environment node
import { verifyTypedData, type Address, type Hex } from "viem";
import { beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import * as world from "../test/manager-world";
import { activeManager, liveLinksOf } from "./active-manager";
import {
  delegationEdgesThroughManager,
  delegationLinksThroughManager,
  everyManagerLinkReader,
  findCarriedThroughManager,
  listPublishedThroughManager,
  managerLinkReader,
  type PublishedContext,
} from "./published-delegations";
import type { SignedDelegation } from "./signing";

const T1 = "2026-12-01T10:00:00+00:00";
const T2 = "2026-12-01T11:00:00+00:00";
const T3 = "2026-12-01T12:00:00+00:00";

describe("readers of chains through the delegation account (ADRs 0041, 0047)", () => {
  let a: world.Member;
  let b: world.Member;
  let c: world.Member;
  let d: world.Member;
  let aToB: SignedDelegation;
  let bToC: SignedDelegation;
  let cToD: SignedDelegation;

  beforeAll(async () => {
    [a, b, c, d] = await Promise.all([
      world.member(0),
      world.member(1),
      world.member(2),
      world.member(3),
    ]);
    aToB = await world.delegate(a, b);
    bToC = await world.relay(b, aToB, c);
    cToD = await world.delegate(c, d);
  });

  const links = () => [
    world.row(world.publication("manager-link", a, a, a.link), { at: T1 }),
    world.row(world.publication("manager-link", c, c, c.link), { at: T1 }),
  ];
  const managerCtx = (
    rows: world.Row[],
    { disabled = [] as Hex[], publisher = null as Address | null } = {},
  ): PublishedContext => ({
    // typed defaults for the options
    gql: world.indexer(rows),
    client: world.chainReads([a, b, c, d], { disabled }).client,
    config: world.CONFIG,
    predicateId: world.PREDICATE,
    managerPredicateId: world.MANAGER_PREDICATE,
    publisher,
  });

  describe("findCarriedThroughManager", () => {
    it("finds a delegation to the wallet, its chain rooted in the owner’s published manager link, keyed by wallet", async () => {
      const r = world.row(world.publication("delegation", a, b, aToB), {
        at: T2,
      });
      expect(
        await findCarriedThroughManager(managerCtx([...links(), r]), b.wallet),
      ).toEqual([
        {
          usable: true,
          kind: "delegation",
          tripleId: r.tripleId,
          publishedAt: T2,
          from: a.wallet,
          delegate: b.wallet,
          delegateManager: b.manager.address,
          owner: a.wallet,
          chain: [aToB, a.link],
          wallets: [a.wallet, b.wallet],
        },
      ]);
    });

    it("rebuilds a relay’s chain through its parent and maps each delegate DA back to its wallet", async () => {
      const parent = world.row(world.publication("delegation", a, b, aToB), {
        at: T2,
      });
      const r = world.row(world.publication("relay", b, c, bToC), {
        creator: world.PUBLISHER,
        holders: [world.PUBLISHER],
        at: T3,
      });
      const [found] = await findCarriedThroughManager(
        managerCtx([...links(), parent, r], { publisher: world.PUBLISHER }),
        c.wallet,
      );
      expect(found).toMatchObject({
        usable: true,
        kind: "relay",
        from: b.wallet,
        delegate: c.wallet,
        owner: a.wallet,
      });
      if (!found.usable) throw new Error("expected a usable relay");
      expect(found.chain).toEqual([bToC, aToB, a.link]);
      expect(found.wallets).toEqual([a.wallet, b.wallet, c.wallet]);
    });

    it("reads past 250 newer junk publications, and past 250 junk manager links: open publishing cannot push a real voice out (PR #21 review, finding 3)", async () => {
      const r = world.row(world.publication("delegation", a, b, aToB), {
        at: T1,
      });
      const junk = Array.from({ length: 300 }, () => ({
        ...world.row(world.publication("delegation", a, b, aToB), {
          creator: c.wallet,
          at: T2,
        }),
        description: null,
      }));
      // `(a, has delegation account, junk)`: anyone can create it, newer than a's real manager link
      const junkLinks = Array.from({ length: 300 }, () => ({
        ...world.row(world.publication("manager-link", a, a, a.link), {
          creator: c.wallet,
          at: T3,
        }),
        description: null,
      }));
      const found = await findCarriedThroughManager(
        managerCtx([...links(), ...junkLinks, r, ...junk]),
        b.wallet,
      );
      expect(found).toHaveLength(301);
      expect(found.filter((p) => p.usable)).toMatchObject([
        { tripleId: r.tripleId, owner: a.wallet, chain: [aToB, a.link] },
      ]);
    });

    it("leaves the wallet’s own manager links out of its carried voices", async () => {
      expect(
        await findCarriedThroughManager(managerCtx(links()), a.wallet),
      ).toEqual([]);
    });

    it("returns each unusable publication with its fault", async () => {
      const v1 = {
        ...world.row(world.publication("delegation", a, b, aToB)),
        description: JSON.stringify({
          type: "quest-delegation",
          version: 1,
          chainId: world.CHAIN,
          delegation: aToB,
        }),
      };
      const rows = [
        ...links(),
        v1,
        world.row(world.publication("delegation", a, b, aToB), {
          account: b.wallet,
          creator: c.wallet,
        }),
        world.row(
          world.publication("delegation", a, b, await world.delegate(a, c)),
        ),
        world.row(
          world.publication("delegation", a, b, {
            ...aToB,
            signature: (await world.delegate(c, b)).signature,
          }),
        ),
        world.row(world.publication("relay", a, b, await world.delegate(c, b))),
        world.row(
          world.publication("delegation", c, b, await world.delegate(c, b)),
        ),
      ];
      // the last: C's manager link is published but disabled
      const ctx = managerCtx(rows, { disabled: [c.link.hash] });
      const faults = (await findCarriedThroughManager(ctx, b.wallet)).map(
        (p) => (p.usable ? null : p.fault),
      );
      expect(faults).toEqual([
        { kind: "unreadable" },
        {
          kind: "not-published-by-signer",
          publisher: c.wallet,
          signer: a.wallet,
        },
        {
          kind: "publication",
          fault: {
            kind: "delegate-not-a-manager",
            delegate: c.manager.address,
            wallet: b.wallet,
          },
        },
        { kind: "publication", fault: { kind: "bad-signature" } },
        {
          kind: "publication",
          fault: {
            kind: "delegator-not-a-manager",
            delegator: c.manager.address,
            wallet: a.wallet,
          },
        },
        {
          kind: "chain",
          fault: { kind: "disabled", index: 1, hash: c.link.hash },
        },
      ]);
    });

    it("is parent-missing when the owner’s manager link is published under delegates to (ADR 0053)", async () => {
      const old = world.row(world.publication("manager-link", a, a, a.link), {
        predicate: world.PREDICATE,
      });
      const r = world.row(world.publication("delegation", a, b, aToB));
      expect(
        await findCarriedThroughManager(managerCtx([old, r]), b.wallet),
      ).toMatchObject([{ usable: false, fault: { kind: "parent-missing" } }]);
    });

    it("is parent-missing without the owner’s published manager link", async () => {
      const r = world.row(world.publication("delegation", a, b, aToB));
      expect(
        await findCarriedThroughManager(managerCtx([r]), b.wallet),
      ).toMatchObject([{ usable: false, fault: { kind: "parent-missing" } }]);
    });

    it("stops counting it once the publisher withdrew its position (ADR 0027)", async () => {
      const held = world.row(world.publication("delegation", a, b, aToB), {
        creator: world.PUBLISHER,
        holders: [world.PUBLISHER],
        at: T2,
      });
      const withdrawn = world.row(world.publication("delegation", a, b, aToB), {
        creator: world.PUBLISHER,
        holders: [],
        at: T1,
      });
      const ctx = managerCtx([...links(), held, withdrawn], {
        publisher: world.PUBLISHER,
      });
      expect(await findCarriedThroughManager(ctx, b.wallet)).toMatchObject([
        { tripleId: held.tripleId, usable: true, owner: a.wallet },
        {
          tripleId: withdrawn.tripleId,
          usable: false,
          fault: { kind: "withdrawn" },
        },
      ]);
    });

    it("rejects an indexer response that is not the triples list", async () => {
      const bad = {
        ...managerCtx([]),
        gql: async () => ({ triples: [{ term_id: "x" }] }),
      };
      await expect(findCarriedThroughManager(bad, b.wallet)).rejects.toThrow(
        ZodError,
      );
    });
  });

  describe("listPublishedThroughManager", () => {
    it("lists the delegations and relays a wallet signed, by wallet, not its manager link nor another’s", async () => {
      const mine = world.row(world.publication("delegation", a, b, aToB), {
        creator: world.PUBLISHER,
        holders: [world.PUBLISHER],
        at: T2,
      });
      const relayed = world.row(world.publication("relay", b, c, bToC), {
        creator: world.PUBLISHER,
        holders: [world.PUBLISHER],
        at: T3,
      });
      const ctx = managerCtx([...links(), mine, relayed], {
        publisher: world.PUBLISHER,
      });
      expect(
        (await listPublishedThroughManager(ctx, a.wallet)).map(
          (p) => p.tripleId,
        ),
      ).toEqual([mine.tripleId]);
      expect(await listPublishedThroughManager(ctx, b.wallet)).toMatchObject([
        {
          usable: true,
          tripleId: relayed.tripleId,
          kind: "relay",
          from: b.wallet,
          delegate: c.wallet,
        },
      ]);
    });
  });

  describe("delegationLinksThroughManager / delegationEdgesThroughManager", () => {
    it("draws live edges wallet to wallet, never to a DA; a revoked link or a bad signature draws none", async () => {
      const rows = [
        ...links(),
        world.row(world.publication("delegation", a, b, aToB), { at: T1 }),
        world.row(world.publication("relay", b, c, bToC), { at: T2 }),
        world.row(world.publication("delegation", c, d, cToD), { at: T3 }), // revoked
        world.row(
          world.publication("delegation", a, d, {
            ...(await world.delegate(a, d)),
            signature: cToD.signature,
          }),
        ),
      ];
      const ctx = managerCtx(rows, { disabled: [cToD.hash] });
      expect(await delegationLinksThroughManager(ctx)).toEqual([
        {
          id: bToC.hash,
          from: b.wallet,
          to: c.wallet,
          kind: "relay",
          owner: a.wallet,
          domainId: world.CONFIG.collectionId,
          capPerQuest: 10n ** 18n,
          expiresAt: null,
          publishedAt: T2,
        },
        {
          id: aToB.hash,
          from: a.wallet,
          to: b.wallet,
          kind: "delegation",
          owner: a.wallet,
          domainId: world.CONFIG.collectionId,
          capPerQuest: 10n ** 18n,
          expiresAt: null,
          publishedAt: T1,
        },
      ]);
      expect(await delegationEdgesThroughManager(ctx)).toEqual([
        { from: b.wallet, to: c.wallet },
        { from: a.wallet, to: b.wallet },
      ]);
    });
  });

  describe("managerLinkReader: the ManagerLinkReader active-manager.ts takes", () => {
    it("returns the manager links published for the wallet by itself or the publisher, nothing else", async () => {
      const own = world.row(world.publication("manager-link", a, a, a.link));
      const byPublisher = world.row(
        world.publication("manager-link", c, c, c.link),
        { creator: world.PUBLISHER, holders: [world.PUBLISHER] },
      );
      const delegationToA = world.row(
        world.publication("delegation", c, a, await world.delegate(c, a)),
      );
      const strangers = world.row(
        world.publication("manager-link", a, a, a.link),
        { creator: b.wallet },
      );
      const reader = managerLinkReader(
        managerCtx([own, byPublisher, delegationToA, strangers], {
          publisher: world.PUBLISHER,
        }),
      );
      expect(await reader.managerLinksOf(a.wallet)).toEqual([a.link]);
      expect(await reader.managerLinksOf(c.wallet)).toEqual([c.link]);
      expect(await reader.managerLinksOf(b.wallet)).toEqual([]);
    });

    it("reads only (wallet, has delegation account, L) of the wallet itself: not delegates to, not another subject (ADR 0053)", async () => {
      const underDelegatesTo = world.row(
        world.publication("manager-link", a, a, a.link),
        { predicate: world.PREDICATE },
      );
      const onAnotherWallet = world.row(
        world.publication("manager-link", a, a, a.link),
        { account: b.wallet },
      );
      const reader = managerLinkReader(
        managerCtx([underDelegatesTo, onAnotherWallet]),
      );
      expect(await reader.managerLinksOf(a.wallet)).toEqual([]);
      expect(await reader.managerLinksOf(b.wallet)).toEqual([]);
    });

    it("reads no manager link where the manifest names no has delegation account predicate", async () => {
      const ctx = { ...managerCtx(links()), managerPredicateId: null };
      expect(await managerLinkReader(ctx).managerLinksOf(a.wallet)).toEqual([]);
      const r = world.row(world.publication("delegation", a, b, aToB));
      expect(
        await findCarriedThroughManager(
          { ...managerCtx([...links(), r]), managerPredicateId: null },
          b.wallet,
        ),
      ).toMatchObject([{ usable: false, fault: { kind: "parent-missing" } }]);
    });

    it("feeds activeManager, which picks the wallet’s linked DA", async () => {
      const ctx = managerCtx([
        world.row(world.publication("manager-link", a, a, a.link)),
      ]);
      const client = { ...ctx.client, verifyTypedData };
      const active = await activeManager(
        { config: world.CONFIG, client, links: managerLinkReader(ctx) },
        a.wallet,
      );
      expect(active).toMatchObject({
        kind: "linked",
        manager: { address: a.manager.address },
        link: a.link,
      });
    });
  });

  describe("everyManagerLinkReader: what “revoke everything” looks through (ADR 0197)", () => {
    let earlier: SignedDelegation;
    beforeAll(async () => {
      earlier = await world.earlierLink(0);
    });
    const earlierOfA = () => world.publication("manager-link", a, a, earlier);

    it("returns a link of an earlier setup, which managerLinkReader leaves out", async () => {
      const ctx = managerCtx([
        world.row(world.publication("manager-link", a, a, a.link), { at: T2 }),
        world.row(earlierOfA(), { at: T1 }),
      ]);
      expect(await managerLinkReader(ctx).managerLinksOf(a.wallet)).toEqual([
        a.link,
      ]);
      expect(
        await everyManagerLinkReader(ctx).managerLinksOf(a.wallet),
      ).toEqual([a.link, earlier]);
    });

    it("returns it when the publisher shared it and still holds a position", async () => {
      const reader = everyManagerLinkReader(
        managerCtx(
          [
            world.row(earlierOfA(), {
              creator: world.PUBLISHER,
              holders: [world.PUBLISHER],
            }),
          ],
          { publisher: world.PUBLISHER },
        ),
      );
      expect(await reader.managerLinksOf(a.wallet)).toEqual([earlier]);
    });

    it("returns nothing a stranger published, nothing for another chain, another wallet or another kind", async () => {
      const byStranger = world.row(earlierOfA(), { creator: b.wallet });
      const publisherLeft = world.row(earlierOfA(), {
        creator: world.PUBLISHER,
      });
      const otherChain = world.row({ ...earlierOfA(), chainId: 1155 });
      const underDelegatesTo = world.row(earlierOfA(), {
        predicate: world.PREDICATE,
      });
      // a's link under b's account, published by a and by b, and a delegation under the manager links' predicate
      const onAnotherWallet = world.row(earlierOfA(), { account: b.wallet });
      const anothersLink = world.row(earlierOfA(), {
        account: b.wallet,
        creator: b.wallet,
      });
      const aDelegation = world.row(
        world.publication("delegation", a, b, aToB),
        { predicate: world.MANAGER_PREDICATE, account: a.wallet },
      );
      const reader = everyManagerLinkReader(
        managerCtx(
          [
            byStranger,
            publisherLeft,
            otherChain,
            underDelegatesTo,
            onAnotherWallet,
            anothersLink,
            aDelegation,
          ],
          { publisher: world.PUBLISHER },
        ),
      );
      expect(await reader.managerLinksOf(a.wallet)).toEqual([]);
      expect(await reader.managerLinksOf(b.wallet)).toEqual([]);
    });

    it("reads none where the manifest names no has delegation account predicate", async () => {
      const ctx = {
        ...managerCtx([world.row(earlierOfA())]),
        managerPredicateId: null,
      };
      expect(
        await everyManagerLinkReader(ctx).managerLinksOf(a.wallet),
      ).toEqual([]);
    });

    it("feeds liveLinksOf, which finds the earlier link live where activeManager reads none", async () => {
      const ctx = managerCtx([world.row(earlierOfA())]);
      const client = { ...ctx.client, verifyTypedData };
      expect(
        await activeManager(
          { config: world.CONFIG, client, links: managerLinkReader(ctx) },
          a.wallet,
        ),
      ).toMatchObject({ kind: "default" });
      expect(
        await liveLinksOf(
          { config: world.CONFIG, client, links: everyManagerLinkReader(ctx) },
          a.wallet,
        ),
      ).toEqual([earlier]);
    });
  });
});

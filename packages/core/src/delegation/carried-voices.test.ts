import { parseEther, type Hex } from "viem";
import { beforeAll, describe, expect, it } from "vitest";

import * as world from "../test/manager-world";
import {
  liveRelaysThroughManager,
  readCarriedVoicesThroughManager,
} from "./carried-voices";
import {
  listPublishedThroughManager,
  type PublishedContext,
} from "./published-delegations";

const QUEST: Hex = `0x${"0a".repeat(32)}`;
const NOW = 1_800_000_000n;

describe("voices carried through the delegation account, keyed by wallet (ADRs 0041, 0047)", () => {
  let a: world.Member;
  let b: world.Member;
  let c: world.Member;

  beforeAll(async () => {
    [a, b, c] = await Promise.all([
      world.member(0),
      world.member(1),
      world.member(2),
    ]);
  });

  const managerCtx = (rows: world.Row[], disabled: Hex[] = []) => {
    const { client } = world.chainReads([a, b, c], {
      disabled,
      balances: { [a.votingAccount]: parseEther("7") },
    });
    const ctx: PublishedContext = {
      gql: world.indexer(rows),
      client,
      config: world.CONFIG,
      predicateId: world.PREDICATE,
      managerPredicateId: world.MANAGER_PREDICATE,
    };
    return { ctx, client };
  };
  const linkRow = (m: world.Member) =>
    world.row(world.publication("manager-link", m, m, m.link), {
      at: "2026-12-01T00:00:00+00:00",
    });

  it("gives a delegated voice its owner, the chain’s wallets (not DAs), the lowest cap and the owner’s budget", async () => {
    const aToB = await world.delegate(a, b, {
      capPerQuest: parseEther("2"),
      domainId: QUEST,
    });
    const { ctx, client } = managerCtx([
      linkRow(a),
      world.row(world.publication("delegation", a, b, aToB)),
    ]);
    const [voice] = await readCarriedVoicesThroughManager(
      ctx,
      client,
      b.wallet,
      NOW,
    );
    expect(voice).toMatchObject({
      hash: aToB.hash,
      owner: a.wallet,
      domainId: QUEST,
      cap: parseEther("2"),
      budget: parseEther("7"),
      chain: [a.wallet, b.wallet],
    });
    expect(voice.leaf.hash).toBe(aToB.hash);
  });

  it("maps a relayed voice’s carriers to their wallets, and the manager link’s cap bounds the chain", async () => {
    const aToB = await world.delegate(a, b, { capPerQuest: parseEther("9") });
    const bToC = await world.relay(b, aToB, c);
    const rows = [
      linkRow(a),
      world.row(world.publication("delegation", a, b, aToB)),
      world.row(world.publication("relay", b, c, bToC)),
    ];
    const { ctx, client } = managerCtx(rows);
    const [voice] = await readCarriedVoicesThroughManager(
      ctx,
      client,
      c.wallet,
      NOW,
    );
    // the manager link's cap is 5 TRUST, below the delegation's 9
    expect(voice).toMatchObject({
      owner: a.wallet,
      cap: parseEther("5"),
      chain: [a.wallet, b.wallet, c.wallet],
    });
  });

  it("leaves out a revoked or an expired voice", async () => {
    const revoked = await world.delegate(a, b);
    const expired = await world.delegate(c, b, { expiresAt: 1n });
    const rows = [
      linkRow(a),
      linkRow(c),
      world.row(world.publication("delegation", a, b, revoked)),
      world.row(world.publication("delegation", c, b, expired)),
    ];
    const { ctx, client } = managerCtx(rows, [revoked.hash]);
    expect(
      await readCarriedVoicesThroughManager(ctx, client, b.wallet, NOW),
    ).toEqual([]);
  });

  it("liveRelaysThroughManager lists the relays a wallet signed, delegate as a wallet, not its delegations", async () => {
    const aToB = await world.delegate(a, b, { capPerQuest: parseEther("4") });
    const bToC = await world.relay(b, aToB, c, {
      capPerQuest: parseEther("1"),
      domainId: QUEST,
    });
    const bToC2 = await world.delegate(b, c);
    const rows = [
      linkRow(a),
      linkRow(b),
      world.row(world.publication("delegation", a, b, aToB)),
      world.row(world.publication("relay", b, c, bToC)),
      world.row(world.publication("delegation", b, c, bToC2)),
    ];
    const { ctx } = managerCtx(rows);
    const relays = liveRelaysThroughManager(
      await listPublishedThroughManager(ctx, b.wallet),
      b.wallet,
      world.CONFIG,
    );
    expect(relays).toEqual([
      {
        hash: bToC.hash,
        parent: aToB.hash,
        delegate: c.wallet,
        domainId: QUEST,
        cap: parseEther("1"),
        relay: expect.objectContaining({ hash: bToC.hash }),
        tripleId: expect.any(String),
      },
    ]);
  });
});

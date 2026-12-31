// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import type { GraphqlRequest } from "../quests/schedule";
import { DAO_APP_ID, readBuiltApps } from "./built-apps";
import { PULSE_DAYS, readPulse } from "./pulse";
import {
  latestByAccount,
  readActiveAccounts,
  readLatestStakes,
  readStakesOf,
  type NetworkStake,
} from "./stakes-of";
import { readWorth } from "./worth";

const NOW = new Date("2026-12-26T18:30:00Z");
/** An indexer that gives one answer, and keeps what it was asked. */
const indexer = (answer: object) => {
  const asked: { query: string; variables: Record<string, unknown> }[] = [];
  const gql: GraphqlRequest = async (query, variables) => {
    asked.push({ query, variables });
    // the reads check what comes back themselves
    return answer as never;
  };
  return { gql, asked };
};
const count = (n: number) => ({ aggregate: { count: n } });

describe("readPulse", () => {
  const answer = {
    stats: [
      {
        total_accounts: 497_422,
        total_atoms: 271_005,
        total_triples: 288_084,
        contract_balance: "15515737987648089483732015",
      },
    ],
    active: count(41),
    season2_trust_price_snapshots: [
      { snapshot_at: "2026-12-26T12:00:00+00:00", price_usd: "0.0817170000" },
      { snapshot_at: "2026-12-26T00:00:00+00:00", price_usd: "0.0844830000" },
    ],
    ...Object.fromEntries(
      Array.from({ length: PULSE_DAYS }, (_, i) => [`day${i}`, count(i)]),
    ),
  };

  it("reads the network in one request, days and prices the oldest first", async () => {
    const { gql, asked } = indexer(answer);
    const pulse = await readPulse(gql, NOW);
    expect(asked).toHaveLength(1);
    expect(pulse).toMatchObject({
      accounts: 497_422,
      claims: 288_084,
      active: 41,
      staked: 15515737987648089483732015n,
    });
    expect(pulse.days).toHaveLength(PULSE_DAYS);
    expect(pulse.days[0]).toEqual({ day: "2026-12-13", stakes: 0 });
    expect(pulse.days.at(-1)).toEqual({ day: "2026-12-26", stakes: 13 });
    expect(pulse.prices.map(({ usd }) => usd)).toEqual([0.084483, 0.081717]);
    // whole days in UTC, and the last 24 hours for who is active
    expect(asked[0].query).toContain(
      '_gte: "2026-12-26T00:00:00.000Z", _lt: "2026-12-27T00:00:00.000Z"',
    );
    expect(asked[0].query).toContain('_gte: "2026-12-25T18:30:00.000Z"');
  });

  it("refuses an answer that isn’t the network’s", async () => {
    await expect(readPulse(indexer({ stats: [] }).gql, NOW)).rejects.toThrow(
      ZodError,
    );
  });
});

describe("readBuiltApps", () => {
  const app = (label: string | null, over: object = {}, term: object = {}) => ({
    subject: {
      term_id: `id-${label}`,
      label,
      cached_image: { safe: true, url: "ipfs://QmPicture" },
      value: {
        thing: { url: "https://sofia.example/", description: " An app " },
      },
      ...over,
    },
    term: {
      total_market_cap: "5000000000000000000",
      positions_aggregate: count(228),
      ...term,
    },
  });
  const read = (...triples: object[]) =>
    readBuiltApps(indexer({ triples }).gql, 3);

  it("reads each app with what backs it", async () => {
    expect(await read(app("Sofia"))).toEqual([
      {
        id: "id-Sofia",
        name: "Sofia",
        description: "An app",
        url: "https://sofia.example/",
        image: "ipfs://QmPicture",
        staked: 5n * 10n ** 18n,
        backers: 228,
        isDao: false,
      },
    ]);
  });

  it("counts whoever backs an app once, whichever curve they stake on, as its stake does", async () => {
    const { gql, asked } = indexer({ triples: [] });
    await readBuiltApps(gql, 3);
    expect(asked[0].query).toMatch(
      /positions_aggregate\([^{]*\{[^}]*\}[^}]*\}\s*\)\s*\{\s*aggregate\s*\{\s*count\(columns: account_id, distinct: true\)/,
    );
    expect(asked[0].query).not.toContain("curve");
  });

  it("knows the DAO by its ID, and shows nobody else under its name", async () => {
    const dao = app("Intuition Box", {
      term_id: DAO_APP_ID,
      value: {
        thing: null,
        organization: { url: "https://intuition.box/", description: null },
      },
    });
    const apps = await read(
      // more backed than the DAO is
      app("intuition.box"),
      app("Intuition-Box "),
      dao,
      app("Intuition Boxing"),
    );
    expect(apps.map(({ name, isDao }) => [name, isDao])).toEqual([
      ["Intuition Box", true],
      ["Intuition Boxing", false],
    ]);
    // an organization's address is written elsewhere than a thing's
    expect(apps[0].url).toBe("https://intuition.box/");
  });

  it("keeps the most backed of two that share a name, and no more than asked", async () => {
    const apps = await read(
      app("Nexura "),
      app("NEXURA"),
      app("a"),
      app("b"),
      app("c"),
    );
    expect(apps.map(({ name }) => name)).toEqual(["Nexura", "a", "b"]);
  });

  it("shows no picture nobody looked at, and opens nothing but the web", async () => {
    const [unseen, unsafe, elsewhere] = await read(
      app("a", {
        cached_image: null,
        value: { thing: { url: "null", description: null } },
      }),
      app("b", {
        cached_image: { safe: false, url: "ipfs://QmPicture" },
        value: { thing: { url: "javascript:alert(1)", description: "" } },
      }),
      // its own site would learn who looks, and could change it since
      app("c", {
        cached_image: { safe: true, url: "https://a.example/b" },
        value: null,
      }),
    );
    for (const one of [unseen, unsafe, elsewhere]) {
      expect(one).not.toHaveProperty("image");
      expect(one).not.toHaveProperty("url");
    }
  });
});

describe("what people staked on", () => {
  const signal = (over: object = {}) => ({
    id: "1",
    created_at: "2026-12-26T10:00:00Z",
    delta: "1000",
    account: {
      id: "0xA",
      label: "zet.trust",
      image: null,
      cached_image: null,
    },
    term: { type: "Atom", atom: { label: "Built on Intuition" }, triple: null },
    ...over,
  });
  const claim = (type: string) => ({
    type,
    atom: null,
    triple: {
      subject: { label: "wolf.trust" },
      predicate: { label: "is member of" },
      object: null,
    },
  });

  it("reads an atom, a claim and a stake against one", async () => {
    const image = "https://cdn.example/zet.png";
    const { gql, asked } = indexer({
      signals: [
        signal({
          account: {
            id: "0xA",
            label: "zet.trust",
            image,
            cached_image: { safe: true },
          },
        }),
        signal({ id: "2", term: claim("Triple"), delta: "-5" }),
        signal({ id: "3", term: claim("CounterTriple") }),
        signal({ id: "4", account: null }),
      ],
    });
    const stakes = await readStakesOf(gql, ["0xA"], { now: NOW, limit: 10 });
    expect(stakes[0].image).toBe(image);
    expect(asked).toHaveLength(1);
    expect(asked[0].query).toContain("cached_image");
    expect(
      stakes.map(({ what, isAgainst, amount }) => [what, isAgainst, amount]),
    ).toEqual([
      [{ atom: "Built on Intuition" }, false, 1000n],
      [
        { claim: ["wolf.trust", "is member of", "something unnamed"] },
        false,
        -5n,
      ],
      [
        { claim: ["wolf.trust", "is member of", "something unnamed"] },
        true,
        1000n,
      ],
    ]);
  });

  it("leaves out a picture the indexer flagged unsafe", async () => {
    const image = "https://metadata.ens.domains/mainnet/avatar/zet.trust";
    const { gql } = indexer({
      signals: [
        signal({
          account: {
            id: "0xA",
            label: "zet.trust",
            image,
            cached_image: { safe: false },
          },
        }),
      ],
    });
    const [stake] = await readStakesOf(gql, ["0xA"], { now: NOW, limit: 10 });
    expect(stake.image).toBeNull();
  });

  it("asks for what is recent: the indexer takes long over all there ever was, or gives up", async () => {
    const { gql, asked } = indexer({ signals: [] });
    await readStakesOf(gql, ["0xA"], { now: NOW, limit: 10 });
    await readLatestStakes(gql, { now: NOW, limit: 5 });
    const since = "2026-09-27T18:30:00.000Z";
    expect(asked.map(({ variables }) => variables)).toEqual([
      { accounts: ["0xA"], since, limit: 10 },
      { since, limit: 5 },
    ]);
    for (const { query } of asked) {
      expect(query).toContain("created_at: { _gte: $since }");
      // a vote on several entries is several stakes of one moment
      expect(query).toContain("order_by: [{ created_at: desc }, { id: desc }]");
    }
  });

  it("asks nothing for nobody", async () => {
    const { gql, asked } = indexer({});
    expect(await readStakesOf(gql, [], { now: NOW, limit: 10 })).toEqual([]);
    expect(asked).toHaveLength(0);
  });

  it("asks who staked in the last seven days, the newest first", async () => {
    const { gql, asked } = indexer({
      signals: [
        signal({ id: "1", created_at: "2026-12-26T11:00:00Z" }),
        signal({ id: "2", created_at: "2026-12-26T11:00:00Z" }),
      ],
    });
    const active = await readActiveAccounts(gql, NOW);
    expect(active.map(({ id }) => id)).toEqual(["2", "1"]);
    expect(asked[0].query).toContain(
      "order_by: [{ account_id: asc }, { created_at: desc }, { id: desc }]",
    );
    expect(asked[0].variables).toMatchObject({
      since: "2026-12-19T18:30:00.000Z",
    });
  });

  it("keeps one line for each person, and counts the rest", () => {
    const stake = (id: string, account: string, at: string) =>
      ({ id, account, at }) as NetworkStake;
    expect(
      latestByAccount([
        stake("1", "a", "2026-12-26T08:00:00Z"),
        stake("2", "b", "2026-12-26T09:00:00Z"),
        stake("3", "a", "2026-12-26T10:00:00Z"),
        stake("4", "a", "2026-12-26T10:00:00Z"),
      ]).map(({ id, account, count: all }) => [id, account, all]),
    ).toEqual([
      ["4", "a", 3],
      ["2", "b", 1],
    ]);
  });
});

describe("readWorth", () => {
  it("adds up what someone’s stakes would give back", async () => {
    const { gql, asked } = indexer({
      positions_with_value_aggregate: {
        aggregate: {
          count: 210,
          sum: { redeemable_assets: "508273404990867199970" },
        },
      },
    });
    expect(
      await readWorth(gql, "0xf3c0ce43a91648bcb17465a325031ddf90294109"),
    ).toEqual({ assets: 508273404990867199970n, stakes: 210 });
    // as the indexer writes an address
    expect(asked[0].variables).toEqual({
      account: "0xF3c0ce43A91648bcb17465a325031Ddf90294109",
    });
  });

  it("is nothing for someone who backs nothing", async () => {
    const { gql } = indexer({
      positions_with_value_aggregate: {
        aggregate: { count: 0, sum: { redeemable_assets: null } },
      },
    });
    expect(
      await readWorth(gql, "0xF3c0ce43A91648bcb17465a325031Ddf90294109"),
    ).toEqual({ assets: 0n, stakes: 0 });
  });
});

import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { daoClaim } from "@/test/dao-claims";

import type { HeldShares } from "./plan-vote";
import { untilShown } from "./until-shown";

const [A, A_NO, B] = ["0xac", "0xacc", "0xbc"] as const;

/** A list of claims as the indexer gives it, with `held` on A. */
const claims = (held?: bigint, side: "for" | "against" = "for") => ({
  total: { aggregate: { count: 1 } },
  triples: [
    daoClaim({
      id: "0xa",
      name: "A",
      for: 1n,
      held: held === undefined ? undefined : { side, wei: held },
    }),
  ],
});

let queries: QueryClient;
let stops: Array<() => void>;
beforeEach(() => {
  vi.useFakeTimers();
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  stops = [];
});
afterEach(() => {
  stops.forEach((stop) => stop());
  queries.clear();
  vi.useRealTimers();
});

/** A list on the page, read once, and in vain while it is down. */
const list = async (
  name: string,
  { says = claims() as object, isDown = false, isOwn = true } = {},
) => {
  const queryKey = ["intuition", name];
  const it = { says, isDown, times: 0, leave: () => {}, queryKey };
  it.leave = new QueryObserver(queries, {
    queryKey,
    queryFn: () => {
      it.times++;
      if (it.isDown) throw new Error("Intuition GraphQL HTTP 503");
      return it.says;
    },
    meta: { isOwn },
  }).subscribe(() => {});
  stops.push(it.leave);
  await pass(0);
  return it;
};
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
/** An answer that comes when it is given, or never. */
const later = () => {
  let give: (says: object) => void = () => {};
  const says = new Promise<object>((resolve) => (give = resolve));
  return { says, give };
};
/** Waits for the page to show a transaction that changed A, which nobody held. */
const show = async (before: HeldShares[] = [{ termId: A, shares: 0n }]) => {
  const wait = { isOver: false };
  void untilShown(queries, before).then(() => (wait.isOver = true));
  await pass(1);
  return wait;
};

it("is over once the whole page was read again, though it says the same", async () => {
  // staked, then taken back in another tab
  const [held, others] = [
    await list("held"),
    await list("others", { isOwn: false }),
  ];
  expect((await show()).isOver).toBe(true);
  expect([held.times, others.times]).toEqual([2, 2]);
});

it("reads a list that failed again until it works, now and then", async () => {
  const held = await list("held");
  held.isDown = true;
  const wait = await show();
  await pass(300);
  expect(wait.isOver).toBe(false);
  expect(held.times).toBe(2 + 300 / 15);
  held.isDown = false;
  held.says = claims(5n);
  await pass(16);
  expect(wait.isOver).toBe(true);
});

it("waits as long as a list is being read again", async () => {
  const held = await list("held");
  const { says, give } = later();
  held.says = says;
  const wait = await show();
  await pass(10);
  expect(wait.isOver).toBe(false);
  give(claims(5n));
  await pass(1);
  expect(wait.isOver).toBe(true);
});

it("waits for a first read, and never takes what one says from before", async () => {
  const [first, second] = [later(), later()];
  const held = await list("held", { says: first.says });
  held.says = second.says;
  const wait = await show();
  // asked for before the transaction, and answered only now
  first.give(claims());
  await pass(2);
  expect(wait.isOver).toBe(false);
  second.give(claims(5n));
  await pass(1);
  expect(wait.isOver).toBe(true);
  expect(queries.getQueryData(held.queryKey)).toEqual(claims(5n));
});

it("takes a stake a live update brings, before the read that failed or after", async () => {
  const held = await list("held");
  held.isDown = true;
  const wait = await show();
  // how many claims there are comes alone, and says nothing of what is held
  const more = { total: { aggregate: { count: 2 } } };
  queries.setQueryData(held.queryKey, { ...claims(), ...more });
  await pass(5);
  expect(wait.isOver).toBe(false);
  queries.setQueryData(held.queryKey, claims(5n));
  await pass(1);
  expect(wait.isOver).toBe(true);

  // it shows already, and is read again in vain
  expect((await show()).isOver).toBe(true);
});

it("takes it from a live update too when the read never answers", async () => {
  const held = await list("held");
  held.says = later().says;
  const wait = await show();
  await pass(10);
  expect(wait.isOver).toBe(false);
  queries.setQueryData(held.queryKey, claims(5n));
  await pass(1);
  expect(wait.isOver).toBe(true);
});

it("tells the two sides of a claim apart", async () => {
  const held = await list("held", { says: claims(2n, "against") });
  held.isDown = true;
  expect((await show([{ termId: A_NO, shares: 2n }])).isOver).toBe(false);
  expect((await show([{ termId: A_NO, shares: 0n }])).isOver).toBe(true);
  expect((await show([{ termId: A, shares: 0n }])).isOver).toBe(false);
  expect((await show([{ termId: A, shares: 2n }])).isOver).toBe(true);
});

it("waits for every term it changed", async () => {
  const held = await list("held", { says: claims(5n) });
  held.isDown = true;
  const both = [
    { termId: A, shares: 0n },
    { termId: A_NO, shares: 0n },
  ];
  expect((await show(both)).isOver).toBe(false);
});

it("doesn’t wait for a list without it, nor for one of anyone’s", async () => {
  const [other, public_] = [
    await list("other"),
    await list("public", { isOwn: false }),
  ];
  // nor for one that never worked, and shows nothing
  await list("missing", { isDown: true });
  other.isDown = public_.isDown = true;
  expect((await show([{ termId: B, shares: 0n }])).isOver).toBe(true);
  queries.removeQueries({ queryKey: other.queryKey });
  expect((await show()).isOver).toBe(true);
});

it("has a page one left read anew, and keeps what is right", async () => {
  const [old, right, public_] = [
    await list("old"),
    await list("right", { says: claims(5n) }),
    await list("public", { isOwn: false }),
  ];
  for (const { leave } of [old, right, public_]) leave();
  expect((await show()).isOver).toBe(true);
  expect(
    [old, right, public_].map(
      ({ queryKey }) => queries.getQueryData(queryKey) !== undefined,
    ),
  ).toEqual([false, true, true]);
});

it("doesn’t wait for a page one left while it couldn’t be read", async () => {
  const held = await list("held");
  held.isDown = true;
  const wait = await show();
  await pass(5);
  expect(wait.isOver).toBe(false);
  held.leave();
  await pass(1);
  expect(wait.isOver).toBe(true);
  expect(queries.getQueryData(held.queryKey)).toBeUndefined();
});

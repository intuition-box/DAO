import type { Stage } from "@intuition-box/core/dao/stage";
import type { AtomWithTriples } from "@intuition-box/core/intuition/queries";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { daoClaim, type ClaimFixture } from "@/test/dao-claims";

import { LeftStakes } from "./left-stakes";

const ME = "0x00000000000000000000000000000000000000Aa";
const ETHER = 10n ** 18n;

/** The quests' own claims, and the entries of each quest. */
const claims = vi.hoisted(() => ({
  own: [] as object[],
  entries: [] as object[],
}));
const askedFor = vi.hoisted(() => vi.fn<(questId?: string) => void>());
vi.mock("./use-quest-support", () => ({
  useQuestSupport: () => ({ claims: { triples: claims.own } }),
}));
vi.mock("./use-quest-triples", () => ({
  useQuestTriples: ({ questId }: { questId?: string }) => {
    askedFor(questId);
    return { triplesData: questId && { triples: claims.entries } };
  },
}));
// it is tested where it lives
vi.mock("@/voting/redeem-stake-modal", () => ({
  RedeemStakeModal: ({
    isOpen,
    termId,
    maxStakeWei,
    totalShares,
  }: {
    isOpen: boolean;
    termId: string;
    maxStakeWei: bigint;
    totalShares: string;
  }) =>
    isOpen && (
      <p role="dialog">
        {termId} {`${maxStakeWei}`} {totalShares}
      </p>
    ),
}));

const held = (over: Partial<ClaimFixture>) =>
  daoClaim({ id: "0xq", name: "Ship a video", for: 9n, against: 9n, ...over });
const quest = (hasHadDates = true) =>
  ({
    term_id: "0xq",
    as_subject_triples: hasHadDates
      ? [{ predicate: { label: "starts_on" } }]
      : [{ predicate: { label: "best of" } }],
  }) as unknown as AtomWithTriples; // the fields it reads
const open = (stage: Stage, hasHadDates = true) =>
  render(
    <dl>
      <LeftStakes quest={quest(hasHadDates)} stage={stage} userAddress={ME} />
    </dl>,
  );
const said = () =>
  screen.queryAllByRole("listitem").map((item) => item.textContent);

beforeEach(() => {
  askedFor.mockClear();
  claims.own = [held({ held: { side: "for", wei: 5n * ETHER } })];
  claims.entries = [
    held({ id: "0xe", name: "A film", held: { side: "against", wei: ETHER } }),
    held({ id: "0xf", name: "A song" }),
  ];
});

describe("What one still holds on a quest", () => {
  it.each(["upcoming", "live", "ended"] as const)(
    "is there to take back once the quest is %s, from when it was a proposal",
    (stage) => {
      claims.entries = [];
      open(stage);
      expect(said()).toEqual([
        "5 tTRUST FORRedeem nowFrom when it was a proposal. It counts for nothing now.",
      ]);
      fireEvent.click(
        screen.getByRole("button", {
          name: "Redeem now: the quest, as a proposal",
        }),
      );
      expect(screen.getByRole("dialog").textContent).toBe(
        `0xqc ${5n * ETHER} ${5n * ETHER}`,
      );
    },
  );

  it("is what the shares are worth now, on the side they are", () => {
    const claim = held({
      held: { side: "against", wei: 2n * ETHER },
      price: 1500n,
    });
    // a share of the other side is worth something else
    claims.own = [{ ...claim, term: held({ price: 9000n }).term }];
    open("live");
    expect(said()[0]).toContain("3 tTRUST AGAINST");
    fireEvent.click(screen.getByRole("button", { name: /^Redeem now/ }));
    expect(screen.getByRole("dialog").textContent).toBe(
      `0xqcc ${3n * ETHER} ${2n * ETHER}`,
    );
  });

  it("is on its entries too, when its dates moved or were taken back", () => {
    const { unmount } = open("upcoming");
    expect(said()).toEqual([
      expect.stringContaining("5 tTRUST FOR"),
      "1 tTRUST AGAINSTRedeem nowOn A film.",
    ]);
    unmount();
    // the page asks about the proposal itself then
    open("proposed");
    expect(said()).toEqual(["1 tTRUST AGAINSTRedeem nowOn A film."]);
  });

  it("asks nothing more for a proposal that never had dates, nor for a quest that shows its entries", () => {
    const { unmount } = open("proposed", false);
    expect(said()).toEqual([]);
    unmount();
    open("live");
    expect(new Set(askedFor.mock.calls.map(([id]) => id))).toEqual(
      new Set([undefined]),
    );
  });

  it("is nothing for who holds nothing, or a stake on another quest", () => {
    claims.own = [
      held({}),
      held({ id: "0xother", held: { side: "for", wei: ETHER } }),
    ];
    claims.entries = [];
    open("live");
    expect(screen.queryByText("Your stake")).toBeNull();
  });
});

import type { ReactNode } from "react";

import { scoreStandings } from "@intuition-box/core/quests/score-standings";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { daoClaim } from "@/test/dao-claims";

import { ValuePage } from "./value-page";

const MEMBER = "0x00000000000000000000000000000000000000aA";
const claim = daoClaim({ id: "0xa", name: "Openness" });

vi.mock("./claim-page", () => ({
  ClaimPage: ({ properties }: { properties: ReactNode }) => properties,
}));
vi.mock("./dao-claims", () => ({
  useDaoClaims: () => ({ data: { triples: [claim] }, isLoading: false }),
  // one member staked on the value, then redeemed all of it
  useDaoStandings: () => {
    const { standings, totals } = scoreStandings([
      { ...claim, positions: [{ account_id: MEMBER, shares: "0" }] },
    ] as unknown as Parameters<typeof scoreStandings>[0]);
    return {
      standings,
      members: [MEMBER],
      memberVoters: [...totals.values()].filter((v) => v > 0).length,
      isLoading: false,
      error: null,
    };
  },
}));

it("says nobody voted on a value whose only member stake was redeemed", () => {
  const { container } = render(<ValuePage id="0xa" />);
  expect(container.textContent).not.toContain("NaN");
  expect(screen.getByText(/None yet/)).toBeTruthy();
});

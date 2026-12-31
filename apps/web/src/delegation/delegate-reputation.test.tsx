import { MemoryRouter } from "react-router";

import type { AtlasSignals } from "@intuition-box/core/delegation/atlas-signals";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Address } from "viem";
import { describe, expect, it, vi } from "vitest";

import { DelegateReputation, ReputationChips } from "./delegate-reputation";

vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: (a: string) => a,
    imageOf: (): string | null => null,
    hasName: () => false,
  }),
}));

const A: Address = "0xa0a0000000000000000000000000000000000001";
const B: Address = "0xb0b0000000000000000000000000000000000002";
const C: Address = "0xc0c0000000000000000000000000000000000003";
const NOBODY = { accounts: [], members: [] };
const SILENCE: AtlasSignals = {
  trust: NOBODY,
  collaborates: NOBODY,
  follow: NOBODY,
  interacted: NOBODY,
  skills: [],
  tools: [],
};
const ATLAS: AtlasSignals = {
  ...SILENCE,
  trust: { accounts: [B, C], members: [B] },
  follow: { accounts: [C], members: [] },
  skills: [
    { label: "Governance", for: NOBODY, against: NOBODY, claimed: true },
  ],
};

const show = (atlas: AtlasSignals, carried = { voices: 1, members: 0 }) =>
  render(
    <MemoryRouter>
      <DelegateReputation
        address={A}
        name="alice.box"
        isMember={false}
        reputation={{ carried, atlas, names: {} }}
        memberCount={4}
      />
    </MemoryRouter>,
  ).container;

describe("What is known of a delegate, in My delegates", () => {
  it("counts in the words of their page, and opens the same view (ADR 0143)", () => {
    const line = show(ATLAS);
    expect(line.textContent).toBe(
      "1voice carriedTrusted by2Followed by11skillSee who says what of alice.box",
    );
    fireEvent.click(screen.getByRole("button", { name: /See who/ }));
    expect(
      screen.getByRole("dialog", { name: "What others say of alice.box" }),
    ).toBeTruthy();
  });

  it("says when Atlas has nothing on them, with nothing to open", () => {
    show(SILENCE, { voices: 0, members: 0 });
    expect(screen.getByText("Carries no voice yet")).toBeTruthy();
    expect(screen.getByText("No attestation on Atlas yet")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("warns of someone who carries many members already, and advises others too (ADR 0086)", () => {
    show(ATLAS, { voices: 3, members: 2 });
    expect(screen.getByRole("note").textContent).toBe(
      "Already carries the voices of 2 of the 4 members. Choosing someone else too keeps more people deciding.",
    );
  });

  it("fits on a line in the picker, in the same words", () => {
    const { container } = render(
      <ReputationChips
        reputation={{
          carried: { voices: 2, members: 0 },
          atlas: ATLAS,
          names: {},
        }}
      />,
    );
    expect(container.textContent).toBe(
      "carries 2 voices · trusted by 2 · followed by 1 · 1 skill",
    );
  });
});

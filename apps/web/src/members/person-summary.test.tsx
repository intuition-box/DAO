import type {
  AtlasSignals,
  Attribute,
} from "@intuition-box/core/delegation/atlas-signals";
import { render } from "@testing-library/react";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import { PersonSummary } from "./person-summary";

const who = (count: number) => ({
  accounts: Array.from(
    { length: count },
    (_, i): Address => `0x${(i + 1).toString(16).padStart(40, "0")}`,
  ),
  members: [],
});
const named = (...labels: string[]): Attribute[] =>
  labels.map((label) => ({
    label,
    for: who(1),
    against: who(0),
    claimed: false,
  }));
const NOTHING: AtlasSignals = {
  trust: who(0),
  collaborates: who(0),
  follow: who(0),
  interacted: who(0),
  skills: [],
  tools: [],
};
const summary = (atlas: AtlasSignals | undefined, isLoading = false) =>
  render(
    <PersonSummary
      reputation={{ carried: undefined, atlas, names: {} }}
      isLoading={isLoading}
    />,
  ).container;
const said = (atlas: Partial<AtlasSignals>) =>
  [...summary({ ...NOTHING, ...atlas }).querySelectorAll("p")].map(
    (line) => line.textContent,
  );

describe("What others say of someone, on a card", () => {
  it("leads with who trusts them, then the rest in a line", () => {
    expect(
      said({ trust: who(37), follow: who(52), interacted: who(30) }),
    ).toEqual(["Trusted by 37", "Followed by 52, interacted with 30"]);
  });

  it("leads with what there is when nobody trusts them", () => {
    expect(said({ follow: who(2) })).toEqual(["Followed by 2"]);
  });

  it("shows a few faces, not everyone's", () => {
    const { length } = summary({ ...NOTHING, trust: who(9) }).querySelectorAll(
      "[style]",
    );
    expect(length).toBe(4);
  });

  it("names the first skills and tools, and counts the rest", () => {
    expect(
      said({
        skills: named("Design", "Writing", "Rust", "Law"),
        tools: named("Figma", "Vim", "Git"),
      }),
    ).toEqual(["Skills and tools: DesignWritingRustFigmaVim+2"]);
    expect(said({ skills: named("Design") })).toEqual([
      "Skills and tools: Design",
    ]);
  });

  it("says a skill that is a tool of theirs once, and counts it once", () => {
    expect(
      said({ skills: named("Figma", "Rust"), tools: named("figma", "Vim") }),
    ).toEqual(["Skills and tools: FigmaRustVim"]);
  });

  it("says how many oppose a skill, for who can't see its color too", () => {
    const [design] = named("Design");
    expect(said({ skills: [{ ...design, against: who(2) }] })).toEqual([
      "Skills and tools: Design−2, opposed by 2",
    ]);
  });

  it("holds its place while it is read, and takes none when there is nothing", () => {
    expect(
      summary(undefined, true).querySelector("[data-slot=skeleton]"),
    ).toBeTruthy();
    expect(summary(undefined).childElementCount).toBe(0);
    expect(summary(NOTHING).childElementCount).toBe(0);
  });
});

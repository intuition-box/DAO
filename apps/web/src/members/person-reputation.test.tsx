import { MemoryRouter } from "react-router";

import type { AtlasSignals } from "@intuition-box/core/delegation/atlas-signals";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Address } from "viem";
import { describe, expect, it, vi } from "vitest";

import { PersonReputation } from "./person-reputation";

const A: Address = "0xa0a0000000000000000000000000000000000001";
const B: Address = "0xb0b0000000000000000000000000000000000002";
const C: Address = "0xc0c0000000000000000000000000000000000003";
const NAMES: Record<string, string> = { [B]: "two.box", [C]: "three.box" };

vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: (a: string) => NAMES[a] ?? `${a.slice(0, 6)}…${a.slice(-4)}`,
    imageOf: (): string | null => null,
    hasName: (a: string) => a in NAMES,
  }),
}));

const NOBODY = { accounts: [], members: [] };
const skill = (
  label: string,
  pro: AtlasSignals["trust"] = NOBODY,
  against: AtlasSignals["trust"] = NOBODY,
) => ({ label, for: pro, against, claimed: true });
const SILENCE: AtlasSignals = {
  trust: NOBODY,
  collaborates: NOBODY,
  follow: NOBODY,
  interacted: NOBODY,
  skills: [],
  tools: [],
};

const show = (atlas?: AtlasSignals, isLoading = false, isInDialog = false) =>
  render(
    <MemoryRouter>
      <PersonReputation
        reputation={{ carried: undefined, atlas, names: {} }}
        isLoading={isLoading}
        isInDialog={isInDialog}
      />
    </MemoryRouter>,
  );
const line = (name: RegExp) => screen.getByRole("button", { name });
const people = () => screen.getAllByRole("link").map((a) => a.textContent);

describe("What others say of someone", () => {
  it("opens a line onto the people behind it, who lead to their pages", () => {
    show({
      ...SILENCE,
      trust: { accounts: [A, B, C], members: [B] },
      follow: { accounts: [C], members: [] },
    });
    // nobody collaborated or interacted with them: nothing is said of it
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Trusted by1 member3",
      "Followed by1",
    ]);
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.click(line(/Trusted by/));
    // the ones with a name first
    expect(people()).toEqual(["two.box", "three.box", "0xa0a0…0001"]);
    expect(
      screen.getByRole("link", { name: "two.box" }).getAttribute("href"),
    ).toBe(`/members/${B}`);
  });

  it("loses nothing in a dialog: names open a new tab, and it opens on who trusts them", () => {
    show(
      {
        ...SILENCE,
        trust: { accounts: [B], members: [] },
        follow: { accounts: [C], members: [] },
      },
      false,
      true,
    );
    // the first line alone is open
    expect(people()).toEqual(["two.box"]);
    fireEvent.click(line(/Followed by/));
    for (const link of screen.getAllByRole("link"))
      expect(link.getAttribute("target")).toBe("_blank");
    expect(
      screen.getByText(/A name opens their page in a new tab/),
    ).toBeTruthy();
  });

  it("stays in the same tab on their page", () => {
    show({ ...SILENCE, trust: { accounts: [B], members: [] } });
    fireEvent.click(line(/Trusted by/));
    expect(screen.getByRole("link").getAttribute("target")).toBeNull();
    expect(screen.queryByText(/new tab/)).toBeNull();
  });

  it("says who endorses a skill, and who opposes it", () => {
    show({
      ...SILENCE,
      skills: [
        skill(
          "Governance",
          { accounts: [B], members: [B] },
          { accounts: [C], members: [] },
        ),
      ],
    });
    fireEvent.click(line(/Governance.*Endorsed by.*1.*Opposed by.*1/));
    const against = screen.getByText("Against").parentElement!;
    expect(within(against).getByRole("link").textContent).toBe("three.box");
    expect(people()).toEqual(["two.box", "three.box"]);
  });

  it("has nobody to open onto for a skill one only claims", () => {
    show({ ...SILENCE, skills: [skill("Governance")] });
    expect(screen.getByText("Not endorsed yet")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lists the first five tools, then all of them", () => {
    const tools = ["a", "b", "c", "d", "e", "f", "g"].map((t) => skill(t));
    show({ ...SILENCE, tools });
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("tells silence from an answer that didn't come", () => {
    show(SILENCE);
    expect(
      screen.getByText("Nobody has said anything of them on Atlas yet."),
    ).toBeTruthy();
    show(undefined);
    expect(screen.getByText(/It couldn’t be read/)).toBeTruthy();
  });

  it("says neither while it is still being read", () => {
    show(undefined, true);
    expect(screen.queryByText(/couldn’t|Nobody/)).toBeNull();
  });
});

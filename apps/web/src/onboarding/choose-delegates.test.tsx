import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChooseDelegates } from "./choose-delegates";

const account = (n: number) =>
  `0x${n.toString(16).padStart(40, "0")}` as Address;
/** The first people listed, three of them members. */
const people = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    account: account(i + 1),
    label: `p${i + 1}.box`,
    quests: (count - i) as number | undefined,
    member: i < 3,
  }));

const candidates = vi.hoisted(() => ({
  now: [] as unknown[],
  isLoading: false,
  membersError: null as Error | null,
  votesError: null as Error | null,
}));
/** What Atlas says of someone, by the last digit of their address. */
const atlas = vi.hoisted(() => ({ now: {} as Record<string, object> }));
beforeEach(() => {
  candidates.now = people(12);
  candidates.isLoading = false;
  candidates.membersError = null;
  candidates.votesError = null;
  atlas.now = {};
});
afterEach(() => vi.unstubAllGlobals());
vi.mock("@/delegation/use-delegate-candidates", () => ({
  useDelegateCandidates: () => ({
    candidates: candidates.now,
    memberCount: 3,
    hasVotes: !candidates.votesError,
    isLoading: candidates.isLoading,
    membersError: candidates.membersError,
    votesError: candidates.votesError,
  }),
}));
vi.mock("@/delegation/use-delegate-reputation", () => ({
  useDelegateReputation: () => ({
    of: (a: string) => ({
      // the first one carries two of the three members' voices
      carried: a.endsWith("1") ? { voices: 2, members: 2 } : undefined,
      atlas: atlas.now[a.slice(-1)],
      names: {},
    }),
    isLoading: false,
  }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: (a: string) => a,
    imageOf: (): string | null => null,
    hasName: () => false,
  }),
}));
// it is tested where it lives
vi.mock("@/members/person-page", () => ({
  PersonPage: ({ address }: { address: string }) => (
    <p>the page of {address}</p>
  ),
}));
vi.mock("@/components/account-picker", () => ({
  AccountPicker: ({
    id,
    value,
    onChange,
  }: {
    id: string;
    value: string;
    onChange: (v: string) => void;
  }) => (
    <input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

function Harness({
  onContinue = () => {},
  wallet,
  first = [],
}: {
  onContinue?: () => void;
  wallet?: Address;
  /** Whom one chose on an earlier visit. */
  first?: Address[];
}) {
  const [chosen, setChosen] = useState(first);
  return (
    <ChooseDelegates
      chosen={chosen}
      onChange={setChosen}
      wallet={wallet}
      onContinue={onContinue}
      onBack={() => {}}
    />
  );
}

const open = (props: Parameters<typeof Harness>[0] = {}, at = "/") => {
  const router = createMemoryRouter(
    [
      { path: "/", element: <Harness {...props} /> },
      { path: "/members/:address", element: <h1>Their page</h1> },
    ],
    { initialEntries: [at] },
  );
  render(<RouterProvider router={router} />);
  return router;
};
const card = (name: string) => screen.getByRole("checkbox", { name });
const search = (value: string) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "Search people" }), {
    target: { value },
  });
const listed = () => screen.queryAllByRole("checkbox").length;
const isChosen = (name: string) =>
  card(name).getAttribute("aria-checked") === "true";
const pointAt = (name: string) => {
  const item = card(name).closest("li");
  if (!item) throw new Error("a card is a list item");
  fireEvent.mouseOver(item);
  fireEvent.pointerMove(item);
};
const pointAway = () => fireEvent.mouseOut(document.body);
/** Presses someone's card with the pointer, which leaves the focus on their box. */
const click = (name: string) => {
  pointAt(name);
  fireEvent.pointerDown(card(name));
  card(name).focus();
  fireEvent.click(card(name));
};
/** Presses a key and lets it go, each where the focus is by then. */
const press = (key: string) => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
  fireEvent.keyUp(document.activeElement ?? document.body, { key });
};
const peekedAt = () =>
  screen.queryByRole("complementary", { name: /box$/ })?.ariaLabel;
const who = (...addresses: Address[]) => ({
  accounts: addresses,
  members: [] as Address[],
});
/** What Atlas says of someone's skills and tools, and how many trust them. */
const said = ({
  trust = 0,
  skills = [],
  tools = [],
}: {
  trust?: number;
  /** Each with who endorses it and who opposes it. */
  skills?: { label: string; for?: number; against?: number }[];
  tools?: string[];
}) => {
  const some = (n: number) =>
    who(...Array.from({ length: n }, (_, i) => account(900 + i)));
  return {
    trust: some(trust),
    collaborates: who(),
    follow: who(),
    interacted: who(),
    skills: skills.map((skill) => ({
      label: skill.label,
      for: some(skill.for ?? 0),
      against: some(skill.against ?? 0),
      claimed: true,
    })),
    tools: tools.map((label) => ({
      label,
      for: who(),
      against: who(),
      claimed: true,
    })),
  };
};
/** What a screen reader is told of the list as it changes. */
const heard = () =>
  [...document.querySelectorAll("p[aria-live=polite]")]
    .map((part) => part.textContent)
    .join("");
/** A list whose end never comes near the screen. */
const stubFarEnd = () =>
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );

describe("ChooseDelegates", () => {
  it("lists the candidates, members marked, and cannot continue with nobody", () => {
    open();
    expect(screen.getAllByText("Member")).toHaveLength(3);
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Choose at least one",
      }).disabled,
    ).toBe(true);
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("Pick 5 to 10 people");
  });

  it("counts the chosen against the recommended 5 to 10 and shows the equal share", () => {
    open();
    for (const n of [1, 2, 3]) fireEvent.click(card(`p${n}.box`));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("3 chosen. 2 more to reach the recommended 5");
    for (const n of [4, 5]) fireEvent.click(card(`p${n}.box`));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("5 chosen. Each starts with 20 % of your voice");
    expect(card("p1.box").getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByText("20 % of your voice")).toHaveLength(5);
    for (const n of [6, 7, 8, 9, 10, 11]) fireEvent.click(card(`p${n}.box`));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("11 chosen. More than 10");
  });

  it("takes a delegate out when clicked again, and continues with the set", () => {
    const onContinue = vi.fn<() => void>();
    open({ onContinue });
    fireEvent.click(card("p1.box"));
    fireEvent.click(card("p2.box"));
    fireEvent.click(card("p1.box"));
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with 1 delegate" }),
    );
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("searches the list as the name or the address is typed", () => {
    open();
    search("P1");
    // p1, p10, p11, p12
    expect(listed()).toBe(4);
    expect(heard()).toBe("4 of 12");
    expect(
      screen.getByRole("heading", { level: 3, name: "People 4" }),
    ).toBeTruthy();
    search(account(7));
    expect(listed()).toBe(1);
    // as the card writes it
    search("0x0000…0007");
    expect(listed()).toBe(1);
    search("nobody");
    expect(screen.getByText("Nobody here matches")).toBeTruthy();
    expect(heard()).toBe("0 of 12");
    fireEvent.click(screen.getByRole("button", { name: "Clear the filters" }));
    expect(listed()).toBe(12);
  });

  it("shows them on cards, or in a list", () => {
    open();
    const shape = () =>
      card("p1.box").closest("ul")?.className.includes("grid");
    expect(shape()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(shape()).toBe(false);
    expect(listed()).toBe(12);
  });

  it("peeks at someone without choosing them, and says first that they carry a lot", async () => {
    open();
    expect(
      screen.getByTitle("Already carries the voices of 2 of the 3 members")
        .textContent,
    ).toBe("Carries 2 voices, 2 from members");
    fireEvent.click(screen.getByRole("button", { name: "Peek at p1.box" }));
    expect(await screen.findByText(`the page of ${account(1)}`)).toBeTruthy();
    expect(
      within(screen.getByRole("complementary", { name: "p1.box" })).getByRole(
        "note",
      ).textContent,
    ).toContain("Choosing someone else too keeps more people deciding.");
    expect(card("p1.box").getAttribute("aria-checked")).toBe("false");
  });

  it("shows whom one chose however far they are", () => {
    candidates.now = people(60);
    stubFarEnd();
    open({ first: [account(50)] });
    expect(listed()).toBe(25);
  });

  it("lists as far as whom the panel opens on, for its arrows to go on from there", async () => {
    candidates.now = people(100);
    stubFarEnd();
    open({}, `/?peek=${account(48)}`);
    const panel = await screen.findByRole("complementary", { name: "p48.box" });
    expect(within(panel).getByText("48 of 100")).toBeTruthy();
    // a whole page more, since the next one is on it
    expect(listed()).toBe(72);
    press("j");
    expect(
      await screen.findByRole("complementary", { name: "p49.box" }),
    ).toBeTruthy();
    press("k");
    press("k");
    expect(
      await screen.findByRole("complementary", { name: "p47.box" }),
    ).toBeTruthy();
  });

  it("looks at someone with Space, and closes with it, without choosing them", () => {
    open();
    pointAt("p1.box");
    press(" ");
    expect(peekedAt()).toBe("p1.box");
    press(" ");
    expect(peekedAt()).toBeUndefined();
    expect(isChosen("p1.box")).toBe(false);
  });

  it.each([
    ["Space", () => press(" ")],
    ["Escape", () => press("Escape")],
    [
      "its button",
      () => {
        const close = screen.getByRole("button", { name: "Close" });
        fireEvent.pointerDown(close);
        fireEvent.click(close);
      },
    ],
  ])(
    "looks at them again with Space after closing with %s, and chooses nobody",
    (_, close) => {
      open();
      pointAt("p1.box");
      press(" ");
      // over the panel, then over nobody
      pointAway();
      close();
      expect(peekedAt()).toBeUndefined();
      press(" ");
      expect(isChosen("p1.box")).toBe(false);
      expect(peekedAt()).toBe("p1.box");
    },
  );

  it("chooses with Space after a look from the keyboard alone", () => {
    open();
    press("j");
    // Enter on the button beside the box, which the browser clicks
    press("Tab");
    fireEvent.click(screen.getByRole("button", { name: "Peek at p1.box" }));
    press("Escape");
    expect(document.activeElement).toBe(card("p1.box"));
    press(" ");
    expect(isChosen("p1.box")).toBe(true);
  });

  it("peeks with ⌥ and a click, and chooses nobody", () => {
    open();
    fireEvent.click(card("p2.box"), { altKey: true });
    expect(peekedAt()).toBe("p2.box");
    const label = card("p3.box").closest("label");
    if (!label) throw new Error("a card is a label");
    fireEvent.click(label, { altKey: true });
    expect(peekedAt()).toBe("p3.box");
    expect(["p2.box", "p3.box"].map(isChosen)).toEqual([false, false]);
  });

  it("looks at whom one points at, and leaves whom one chose chosen", () => {
    open();
    click("p1.box");
    pointAt("p2.box");
    press(" ");
    expect(peekedAt()).toBe("p2.box");
    // another choice beside the panel, then Space closes it
    click("p3.box");
    press(" ");
    expect(peekedAt()).toBeUndefined();
    expect(["p1.box", "p2.box", "p3.box"].map(isChosen)).toEqual([
      true,
      false,
      true,
    ]);
  });

  it("chooses with Space on the box the keys went to", () => {
    open();
    press("j");
    press("j");
    pointAt("p5.box");
    press(" ");
    expect(isChosen("p2.box")).toBe(true);
    expect(peekedAt()).toBeUndefined();
  });

  it("leaves Space to the box one pressed while one points at nobody", () => {
    open();
    click("p1.box");
    pointAway();
    press(" ");
    expect(isChosen("p1.box")).toBe(false);
    expect(peekedAt()).toBeUndefined();
  });

  it("leaves Space to the box of the card one pressed, wherever on it", () => {
    open();
    // on the name, which the browser takes for a press on the box
    fireEvent.pointerDown(screen.getByText("p1.box"));
    card("p1.box").focus();
    fireEvent.click(card("p1.box"));
    pointAway();
    press(" ");
    expect(isChosen("p1.box")).toBe(false);
    expect(peekedAt()).toBeUndefined();
  });

  it("adds an address that is not listed, and refuses the wallet itself", () => {
    open({ wallet: account(99) });
    search(account(50));
    fireEvent.click(screen.getByRole("button", { name: "Add as a delegate" }));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("1 chosen");
    expect(listed()).toBe(13);
    search(account(99));
    expect(screen.getByText("That is your own wallet")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Add as a delegate" }),
    ).toBeNull();
  });

  it("leaves out the wallet itself, chosen before it was connected", () => {
    open({ wallet: account(99), first: [account(99), account(2)] });
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("1 chosen");
    expect(listed()).toBe(12);
  });

  it("takes an address while the list is being read", () => {
    candidates.now = [];
    candidates.isLoading = true;
    open();
    expect(screen.getByRole("status", { name: "Reading people" })).toBeTruthy();
    search(account(50));
    fireEvent.click(screen.getByRole("button", { name: "Add as a delegate" }));
    expect(
      screen.getByRole("status", { name: "Your choice" }).textContent,
    ).toContain("1 chosen");
  });

  it("says what couldn't be read of the people it lists, and nothing of who voted", () => {
    const alert = () => screen.queryByRole("alert")?.textContent;
    candidates.votesError = new Error("refused");
    candidates.now = people(3).map((p) => ({ ...p, quests: undefined }));
    open({ first: [account(50)] });
    expect(alert()).toBe(
      "Who voted couldn’t be read. Refresh the page to try again.",
    );
    expect(screen.queryByText(/No vote yet|Voted on/)).toBeNull();
    expect(listed()).toBe(4);
  });

  it("says so too with nobody but whom one chose, or nobody at all", () => {
    candidates.votesError = new Error("refused");
    candidates.membersError = new Error("refused");
    candidates.now = [];
    const alert = () => screen.getByRole("alert").textContent;
    open({ first: [account(50)] });
    expect(alert()).toBe(
      "Who is a member and who voted couldn’t be read. Refresh the page to try again.",
    );
    fireEvent.click(screen.getByRole("checkbox"));
    expect(alert()).toContain("The suggestions couldn’t be read");
  });

  it("tells a skill people oppose from the others, on cards and in a list, and says a tool that is a skill once", () => {
    atlas.now = {
      "2": said({
        skills: [
          { label: "Governance", against: 3 },
          { label: "Figma", for: 4 },
        ],
        tools: ["figma", "Rust"],
      }),
    };
    open();
    const badges = () =>
      [
        ...(card("p2.box")
          .closest("li")
          ?.querySelectorAll("[data-slot=badge]") ?? []),
      ]
        .map((badge) => badge.textContent)
        .filter((text) => text !== "Member");
    expect(badges()).toEqual(["Governance−3, opposed by 3", "Figma", "Rust"]);
    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(badges()).toEqual(["Governance−3, opposed by 3", "Figma"]);
  });
});

describe("The filters of the picker", () => {
  const filters = () =>
    within(screen.getByRole("complementary", { name: "Filters" }));
  const tick = (name: RegExp) =>
    fireEvent.click(filters().getByRole("checkbox", { name }));
  const people = () =>
    [...document.querySelectorAll("[data-view-item] [role=checkbox]")].map(
      (box) => box.ariaLabel,
    );
  // jsdom lays nothing out, so the thumb a slider is in stays hidden
  const sliders = () =>
    filters().getAllByRole<HTMLInputElement>("slider", { hidden: true });
  const slider = () => sliders().find((s) => s.ariaLabel === "Trusted by")!;
  beforeEach(() => {
    atlas.now = {
      "2": said({ trust: 3, skills: [{ label: "Rust" }] }),
      "3": said({ trust: 1, skills: [{ label: "C & C++, embedded" }] }),
    };
  });

  it("are in the address, and Back from someone's page finds them", async () => {
    const router = open();
    tick(/Rust/);
    tick(/embedded/);
    // p2, p12 and p3 end with the same digits
    expect(people()).toEqual(["p2.box", "p3.box"]);
    expect(
      new URLSearchParams(router.state.location.search).getAll("skill"),
    ).toEqual(["Rust", "C & C++, embedded"]);
    await act(() => router.navigate(`/members/${account(2)}`));
    expect(screen.getByText("Their page")).toBeTruthy();
    await act(() => router.navigate(-1));
    expect(people()).toEqual(["p2.box", "p3.box"]);
    expect(
      filters()
        .getByRole("checkbox", { name: /Rust/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(filters().getByRole("button", { name: "Clear 2" }));
    expect(people()).toHaveLength(12);
    expect(router.state.location.search).toBe("");
  });

  it("answer as a slider moves, by one thumb each", () => {
    const router = open();
    expect(sliders()).toHaveLength(4);
    fireEvent.change(slider(), { target: { value: 2 } });
    expect(people()).toEqual(["p2.box"]);
    expect(router.state.location.search).toBe("?trust=2");
  });

  it("read what a link asks for, and nothing of what isn't a number", () => {
    open({}, "/?trust=1&follow=many&skill=Rust");
    expect(people()).toEqual(["p2.box"]);
    expect(filters().getByRole("button", { name: "Clear 2" })).toBeTruthy();
  });

  it("leave the keys to the list after a slider was moved", () => {
    open();
    fireEvent.pointerDown(slider());
    slider().focus();
    pointAt("p5.box");
    press(" ");
    expect(peekedAt()).toBe("p5.box");
    slider().focus();
    press("Escape");
    expect(peekedAt()).toBeUndefined();
  });
});

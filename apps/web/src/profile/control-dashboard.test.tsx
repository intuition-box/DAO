import { MemoryRouter } from "react-router";

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  cleanup,
} from "@testing-library/react";
import { parseEther, type Address, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import { ControlDashboard } from "./control-dashboard";

vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: true, login: () => {} }),
}));
vi.mock("@/components/account", () => ({
  shortAddress: (a: string) => a,
}));

const WALLET: Address = "0x00000000000000000000000000000000000000e0";
const VA: Address = "0x00000000000000000000000000000000000000a1";
const DA: Address = "0x00000000000000000000000000000000000000d1";
const KEY: Address = "0x00000000000000000000000000000000000000c1";
const OTHER: Address = "0x00000000000000000000000000000000000000c2";
const AGENT_KEY: Address = "0x00000000000000000000000000000000000000f1";
const h = (n: string): Hex => `0x${n.repeat(64)}`;

type Props = Parameters<typeof ControlDashboard>[0];

const setDepositApproval = vi.fn<(allowed: boolean) => Promise<void>>(
  async () => {},
);

const setupHook = (ready: boolean, approved = true, deployed = true) =>
  ({
    status: {
      kind: "read",
      setup: {
        ready,
        state: {
          votingAccount: VA,
          votingAccountDeployed: deployed,
          depositApproved: approved,
          budget: parseEther("35"),
          key: KEY,
          keyFloat: parseEther("0.5"),
        },
      },
    },
    fundBudget: vi.fn<() => Promise<void>>(async () => {}),
    withdraw: vi.fn<() => void>(),
    topUpKey: vi.fn<() => void>(),
    setDepositApproval,
  }) as unknown as Props["setup"]; // the fields the cards read

const addAgent = vi.fn<(agent: Address) => Promise<void>>(async () => {});
const revokeEverything = vi.fn<() => Promise<void>>(async () => {});
const declareLost = vi.fn<(remove: Address[]) => Promise<void>>(async () => {});

const securityHook = (
  kind: string,
  agentSigns = false,
  revocable = kind !== "not-set-up",
  hasEarlierLink = false,
) =>
  ({
    data: {
      recovery:
        kind === "ambiguous-manager-link"
          ? { kind }
          : kind === "not-set-up"
            ? { kind, manager: { address: DA } }
            : { kind, manager: { address: DA, wallet: WALLET }, key: KEY },
      keys:
        kind === "not-set-up" || kind === "ambiguous-manager-link"
          ? []
          : [
              {
                address: KEY,
                thisDevice: kind === "healthy",
                addedAt: 1n,
                gas: 10n ** 18n,
              },
              { address: OTHER, thisDevice: false, addedAt: 2n, gas: 0n },
              ...(agentSigns
                ? [
                    {
                      address: AGENT_KEY,
                      thisDevice: false,
                      addedAt: 3n,
                      gas: 0n,
                    },
                  ]
                : []),
            ],
      revocable,
      hasEarlierLink,
    },
    isLoading: false,
    error: null,
    revokeEverything,
    resignCandidates: async () => [],
    recover: vi.fn<() => void>(),
    declareLost,
    addAgent,
    resign: vi.fn<() => void>(),
  }) as unknown as Props["security"]; // the fields the cards read

const AGENT_ACCOUNT: Address = "0x00000000000000000000000000000000000000f2";
const NOW = 1_800_000_000n;
const DAY = 86_400n;

type AgentHook = Props["agent"];
type AgentRead = NonNullable<AgentHook["read"]>;

const addSetup = vi.fn<AgentHook["addSetup"]>(async () => {});
const setLimits = vi.fn<AgentHook["setLimits"]>(async () => {});
const stopAgent = vi.fn<AgentHook["stop"]>(async () => {});
const removeAgent = vi.fn<AgentHook["remove"]>(async () => {});

/** The agent hook: `none` before any setup, `set-up` with a ceiling and no limits, `active` with an agent link in force. */
const agentHook = (kind: "none" | "set-up" | "active"): AgentHook => {
  // the cards read the limits, not the signed payloads
  const delegation = {
    hash: h("a"),
  } as AgentRead["links"][number]["delegation"];
  const setup: AgentRead["setup"] = {
    chainId: 13579,
    wallet: WALLET,
    agent: AGENT_KEY,
    account: AGENT_ACCOUNT,
    ceilings: [
      {
        scope: "positions",
        delegation,
        cap: parseEther("5"),
        expiresAt: NOW + 365n * DAY,
      },
    ],
  };
  const read: AgentRead = {
    account: { wallet: WALLET, address: AGENT_ACCOUNT, factoryData: "0x" },
    state: { deployed: kind === "active", isWalletOnly: true },
    isUpgraded: true,
    now: NOW,
    setup: kind === "none" ? null : setup,
    ceilings:
      kind === "none"
        ? []
        : [{ ...setup.ceilings[0], isDisabled: false, spent: parseEther("1") }],
    links:
      kind === "active"
        ? [
            {
              scope: "positions",
              delegation,
              cap: parseEther("2"),
              expiresAt: NOW + 20n * DAY,
              canWithdraw: false,
              isDisabled: false,
              spent: parseEther("0.5"),
            },
          ]
        : [],
    linkCode: kind === "active" ? "quest-agent-link.v1.abc" : null,
    setupCode: kind === "none" ? null : "quest-agent-setup.v1.abc",
    key:
      kind === "none" ? null : { balance: parseEther("0.25"), transactions: 7 },
  };
  return {
    read,
    isLoading: false,
    error: null,
    addSetup,
    setLimits,
    stop: stopAgent,
    remove: removeAgent,
  };
};

// the casts give a default its whole type
const tree = ({
  ready = true,
  recovery = "healthy",
  loading = false,
  failed = false,
  approved = true,
  deployed = true,
  agent = "none" as "none" | "set-up" | "active",
  agentSigns = false,
  revocable = undefined as boolean | undefined,
  hasEarlierLink = false,
} = {}) => (
  <MemoryRouter initialEntries={["/profile"]}>
    <ControlDashboard
      wallet={WALLET}
      walletName="zet.box"
      setup={
        loading || failed
          ? ({
              status: { kind: loading ? "loading" : "failed" },
            } as unknown as Props["setup"])
          : setupHook(ready, approved, deployed)
      }
      budget={{
        balance: parseEther("35"),
        casts: 70n,
        totalPerQuest: parseEther("0.5"),
        low: false,
      }}
      security={
        loading || failed
          ? ({
              data: undefined,
              isLoading: loading,
            } as unknown as Props["security"])
          : securityHook(recovery, agentSigns, revocable, hasEarlierLink)
      }
      agent={
        failed
          ? {
              ...agentHook(agent),
              read: null,
              error: new Error("HTTP request failed."),
            }
          : agentHook(agent)
      }
      given={{
        delegations: 6,
        voices: [{ hash: h("a") }, { hash: h("b") }, { hash: h("c") }],
        relays: [{ parent: h("a") }, { parent: h("b") }],
      }}
    />
  </MemoryRouter>
);

const render_ = (options: Parameters<typeof tree>[0] = {}) =>
  render(tree(options));

const card = (title: string) => screen.getByRole("region", { name: title });

/** A figure of a card, by its label, unit included. */
const figure = (title: string, label: string) =>
  within(card(title)).getByText(label, { selector: "dt" }).nextElementSibling
    ?.textContent;

/** Opens a card's modal: the dialog, to query. */
const manage = (title: string) => {
  fireEvent.click(
    within(card(title)).getByRole("button", { name: `Manage ${title}` }),
  );
  return within(screen.getByRole("dialog"));
};

/** A modal's section, by its heading. */
const section = (dialog: ReturnType<typeof manage>, name: string) =>
  within(dialog.getByRole("region", { name }));

/** The value next to a label of a modal's Details. */
const detail = (dialog: ReturnType<typeof manage>, label: string) =>
  section(dialog, "Details").getByText(label, { selector: "dt" })
    .nextElementSibling?.textContent;

describe("ControlDashboard: who controls what, one card per account (ADR 0080)", () => {
  it("shows the five accounts and the control between them", () => {
    render_();
    for (const title of [
      "zet.box",
      "Browser account",
      "Agent",
      "Voting account",
      "Delegation account",
    ])
      expect(card(title)).toBeTruthy();
    expect(
      screen.getByText(
        /Your wallet owns the voting account and signs for the delegation account/,
      ),
    ).toBeTruthy();
    expect(figure("Voting account", "budget")).toMatch(/^35 t?TRUST$/);
    expect(
      within(card("Delegation account")).getByText(
        (_, el) =>
          el?.tagName === "P" &&
          el.textContent === "2 passed on · 1 you cast yourself",
      ),
    ).toBeTruthy();
  });

  it("adds an agent: the prompt for the terminal, then the setup code (ADR 0103)", async () => {
    render_();
    fireEvent.click(
      within(card("Agent")).getByRole("button", {
        name: "Add an agent",
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    // the prompt carries what the skill cannot know: the wallet and its agent account
    const prompt = dialog.getByLabelText<HTMLTextAreaElement>("Prompt").value;
    expect(prompt).toContain(
      "https://github.com/intuition-box/dao-agent-skill",
    );
    expect(prompt).toContain(`My wallet: ${WALLET}`);
    expect(prompt).toContain(`My agent delegation account: ${AGENT_ACCOUNT}`);
    expect(prompt).toContain("Never ask me for my private key");
    // the agent opens this page itself when it is done (ADR 0104)
    expect(prompt).toContain(`Quest: ${window.location.origin}`);

    // pasting the code is the way out when the agent cannot open the page
    fireEvent.click(
      dialog.getByRole("button", { name: "My agent could not open this page" }),
    );
    const check = dialog.getByRole("button", { name: "Check the code" });
    expect(check).toHaveProperty("disabled", true);
    fireEvent.change(dialog.getByLabelText("Setup code"), {
      target: { value: "quest-agent-setup.v1.abc" },
    });
    fireEvent.click(check);
    await waitFor(() =>
      expect(addSetup).toHaveBeenCalledWith("quest-agent-setup.v1.abc"),
    );
  });

  it("says why a setup code is refused", async () => {
    addSetup.mockRejectedValueOnce(
      new Error(
        "This setup code is for another wallet than the one connected.",
      ),
    );
    render_();
    fireEvent.click(
      within(card("Agent")).getByRole("button", {
        name: "Add an agent",
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(
      dialog.getByRole("button", { name: "My agent could not open this page" }),
    );
    fireEvent.change(dialog.getByLabelText("Setup code"), {
      target: { value: "quest-agent-setup.v1.other" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Check the code" }));
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "This setup code is for another wallet than the one connected.",
    );
  });

  it("opens the agent delegation account once a setup is accepted: the limits come next", () => {
    const { rerender } = render_();
    fireEvent.click(
      within(card("Agent")).getByRole("button", { name: "Add an agent" }),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    // the setup is accepted while the agent's card is open
    rerender(tree({ agent: "set-up" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(
      dialog.getByRole("heading", { name: "Agent delegation account" }),
    ).toBeTruthy();
    expect(
      dialog.getByRole("button", { name: "Sign the limits" }),
    ).toBeTruthy();
  });

  it("asks for limits once set up: the wallet signs them under the ceiling", async () => {
    render_({ agent: "set-up" });
    // set up, and unable to act until limits are signed
    expect(within(card("Agent")).getByText(/no limits in force/)).toBeTruthy();
    // the limits are set in the agent delegation account, not in the agent's card
    const dialog = manage("Agent delegation account");
    expect(
      section(dialog, "Limits in force").getByText("Deposit and withdraw", {
        selector: "dt",
      }).nextElementSibling?.textContent,
    ).toBe("No limits set: the agent cannot use it");
    // 1 of the ceiling's 5 is spent: 4 are left to hand out
    fireEvent.change(dialog.getByLabelText(/^Cap/), { target: { value: "9" } });
    expect(dialog.getByText(/At most 4 t?TRUST/)).toBeTruthy();
    expect(
      dialog.getByRole("button", { name: "Sign the limits" }),
    ).toHaveProperty("disabled", true);

    fireEvent.change(dialog.getByLabelText(/^Cap/), { target: { value: "2" } });
    fireEvent.change(dialog.getByLabelText("Days"), { target: { value: "7" } });
    fireEvent.click(dialog.getByRole("button", { name: "Sign the limits" }));
    await waitFor(() =>
      expect(setLimits).toHaveBeenCalledWith({
        positions: {
          cap: parseEther("2"),
          expiresAt: NOW + 7n * DAY,
          // withdrawals are left out unless the member ticks them
          canWithdraw: false,
        },
      }),
    );
  });

  it("shows an active agent: what its key holds, what it sent, and how to stop it", async () => {
    render_({ agent: "active" });
    const closed = within(card("Agent"));
    expect(figure("Agent", "for its gas")).toMatch(/^0\.25 t?TRUST$/);
    expect(figure("Agent", "transactions")).toBe("7");
    // no limits here: they are in the agent delegation account
    expect(closed.queryByText("days left")).toBeNull();
    const dialog = manage("Agent");
    expect(detail(dialog, "Agent key")).toBe(AGENT_KEY);
    expect(detail(dialog, "Transactions sent")).toBe("7");
    expect(dialog.queryByText("Give the limits to your agent")).toBeNull();
    expect(
      dialog.queryByRole("button", { name: "Sign the limits" }),
    ).toBeNull();

    // stopping is asked twice
    fireEvent.click(dialog.getByRole("button", { name: "Stop the agent" }));
    expect(stopAgent).not.toHaveBeenCalled();
    fireEvent.click(
      dialog.getByRole("button", { name: "Yes, stop the agent" }),
    );
    await waitFor(() => expect(stopAgent).toHaveBeenCalledOnce());
  });

  it("shows the agent delegation account between the wallet and the agent (ADR 0106)", () => {
    render_({ agent: "active" });
    const closed = within(card("Agent delegation account"));
    expect(closed.getByText(/Only your wallet owns it/)).toBeTruthy();
    expect(figure("Agent delegation account", "limit in force")).toBe("1");
    expect(figure("Agent delegation account", "days left")).toBe("20");
    const dialog = manage("Agent delegation account");
    // the limits in force, and the code to hand the agent
    expect(
      section(dialog, "Limits in force").getByText("Deposit and withdraw", {
        selector: "dt",
      }).nextElementSibling?.textContent,
    ).toMatch(/^0\.5 of 2 t?TRUST spent · until .* · deposits only$/);
    expect(
      section(
        dialog,
        "Give the limits to your agent",
      ).getByLabelText<HTMLTextAreaElement>("Prompt").value,
    ).toContain("quest-agent-link.v1.abc");
    expect(
      dialog.getByRole("button", { name: "Sign the new limits" }),
    ).toBeTruthy();
    expect(detail(dialog, "Address")).toContain(AGENT_ACCOUNT);
    expect(detail(dialog, "Owner")).toBe("Your wallet, alone");
    expect(detail(dialog, "On chain")).toBe("Created");
    // the ceiling, not the limits in force
    expect(
      section(dialog, "Ceilings").getByText("Deposit and withdraw", {
        selector: "dt",
      }).nextElementSibling?.textContent,
    ).toMatch(/^1 of 5 t?TRUST spent · until /);
  });

  it("adds the agent as a signer of the delegation account, asked twice (ADR 0105)", async () => {
    render_({ agent: "active" });
    const dialog = manage("Delegation account");
    const mine = section(dialog, "Your agent");
    // what a signer can do is said before the wallet is asked
    expect(
      mine.getByText(/spend your whole voting budget as votes/),
    ).toBeTruthy();
    fireEvent.click(
      mine.getByRole("button", { name: "Add my agent as a signer" }),
    );
    expect(addAgent).not.toHaveBeenCalled();
    fireEvent.click(mine.getByRole("button", { name: "Yes, add my agent" }));
    await waitFor(() => expect(addAgent).toHaveBeenCalledWith(AGENT_KEY));
  });

  it("counts an agent that signs apart from the browser keys, and removes it", async () => {
    render_({ agent: "active", agentSigns: true });
    // two browser keys, the agent and the wallet
    expect(
      within(card("Delegation account")).getByText("Multisig 1 of 4"),
    ).toBeTruthy();
    expect(
      within(card("Browser account")).getByText("keys", { selector: "dt" })
        .nextElementSibling?.textContent,
    ).toBe("2");
    const dialog = manage("Delegation account");
    expect(detail(dialog, "Signers")).toBe(
      "your wallet · 2 browser keys · your agent",
    );
    const mine = section(dialog, "Your agent");
    fireEvent.click(
      mine.getByRole("button", { name: "Remove my agent as a signer" }),
    );
    fireEvent.click(mine.getByRole("button", { name: "Yes, remove my agent" }));
    await waitFor(() => expect(declareLost).toHaveBeenCalledWith([AGENT_KEY]));
  });

  it("offers no signer step without an agent", () => {
    render_();
    const dialog = manage("Delegation account");
    expect(dialog.queryByText("Your agent")).toBeNull();
  });

  it("says the agent delegation account comes with the first limits", () => {
    render_({ agent: "set-up" });
    expect(
      within(card("Agent delegation account")).getByText(
        /signing your agent’s first limits creates it/,
      ),
    ).toBeTruthy();
    cleanup();
    render_();
    // without an agent the account is not shown at all
    expect(
      screen.queryByRole("region", { name: "Agent delegation account" }),
    ).toBeNull();
  });

  it("opens each card’s settings in a modal, one at a time (ADR 0082)", async () => {
    render_();
    expect(screen.queryByRole("dialog")).toBeNull();
    // a modal hides the page behind it: each one is closed before the next card is reached
    const closeDialog = async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Close",
        }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    fireEvent.click(
      within(card("Voting account")).getByRole("button", {
        name: "Manage Voting account",
      }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Top up",
      }),
    ).toBeTruthy();
    await closeDialog();
    fireEvent.click(
      within(card("Browser account")).getByRole("button", {
        name: "Manage Browser account",
      }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: `Declare lost: key ${OTHER}`,
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await closeDialog();
    fireEvent.click(
      within(card("Delegation account")).getByRole("button", {
        name: "Manage Delegation account",
      }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Revoke everything",
      }),
    ).toBeTruthy();
  });

  it("draws the accounts not created yet as not set up", () => {
    render_({ ready: false, recovery: "not-set-up", deployed: false });
    expect(
      within(card("Delegation account")).getAllByText("Not set up").length,
    ).toBeGreaterThan(0);
    expect(
      within(card("Voting account")).getByText(/Not set up yet/),
    ).toBeTruthy();
  });

  it("shows what the voting account holds from a browser with no key, and lets the wallet use it", () => {
    render_({ ready: false, recovery: "no-key" });
    expect(figure("Voting account", "budget")).toMatch(/^35 t?TRUST$/);
    expect(screen.queryByText(/Not set up yet/)).toBeNull();
    const dialog = manage("Voting account");
    expect(section(dialog, "Top up").getByRole("button")).toBeTruthy();
    expect(section(dialog, "Withdraw").getByRole("button")).toBeTruthy();
  });

  it("says an account couldn’t be read, never that it is not set up", () => {
    render_({ failed: true });
    for (const title of [
      "Browser account",
      "Agent",
      "Voting account",
      "Delegation account",
    ]) {
      const shown = within(card(title));
      expect(shown.getByText("Couldn’t be read")).toBeTruthy();
      expect(shown.getByText("Refresh the page to retry.")).toBeTruthy();
      expect(shown.queryByText(/Not set up/)).toBeNull();
      expect(shown.queryByRole("button")).toBeNull();
    }
  });

  it("flags a browser with no working key, its card opening on the recovery", () => {
    render_({ recovery: "no-key" });
    expect(
      within(card("Browser account")).getByText(
        /No working key in this browser/,
      ),
    ).toBeTruthy();
    expect(
      within(card("Browser account")).getByText("No key in this browser"),
    ).toBeTruthy();
    // the card says “add”, as the modal does (ADR 0088)
    expect(within(card("Browser account")).queryByText(/recover/i)).toBeNull();
    fireEvent.click(
      within(card("Browser account")).getByRole("button", {
        name: "Manage Browser account",
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(
      dialog.getByRole("button", { name: "Add this browser" }),
    ).toBeTruthy();
    // the recovery says it once: the card's note stays on the card
    expect(dialog.queryByText(/No working key in this browser/)).toBeNull();
  });

  it("says when a top-up landed", async () => {
    render_();
    fireEvent.click(
      within(card("Voting account")).getByRole("button", {
        name: "Manage Voting account",
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/^Add /), {
      target: { value: "2" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Top up" }));
    expect((await dialog.findByRole("status")).textContent).toBe(
      "Voting account topped up.",
    );
  });

  it("flags a delegation account the wallet no longer signs for", () => {
    render_({ recovery: "taken-over" });
    expect(
      within(card("Delegation account")).getByText(
        /Your wallet no longer signs for this delegation account/,
      ),
    ).toBeTruthy();
  });
});

describe("ControlDashboard: every modal reads the same way (ADR 0087)", () => {
  it("lists the delegation account’s address, signers and threshold under Details", () => {
    render_();
    const dialog = manage("Delegation account");
    expect(
      section(dialog, "Details")
        .getByRole("link", { name: new RegExp(DA) })
        .getAttribute("href"),
    ).toMatch(new RegExp(`/address/${DA}$`));
    expect(detail(dialog, "Signers")).toBe("your wallet · 2 browser keys");
    expect(detail(dialog, "Policy")).toBe(
      "Multisig, 1 of 3: one signature is enough, from any signer.",
    );
  });

  it("puts “Revoke everything” in the delegation account’s danger zone", () => {
    render_();
    const dialog = manage("Delegation account");
    expect(
      section(dialog, "Danger zone").getByRole("button", {
        name: "Revoke everything",
      }),
    ).toBeTruthy();
  });

  it("offers “Revoke everything” while a manager link is live, though the app reads no delegation account (ADR 0197)", () => {
    render_({ ready: false, recovery: "not-set-up", revocable: true });
    const note = within(card("Delegation account")).getByText(
      "A manager link of your wallet is still live. Revoke everything, then set up again.",
    );
    // the card asks for attention
    expect(note.className).toContain("warning");
    // an account may stand behind the link: "Not set up" would say there is none
    expect(
      within(card("Delegation account")).queryByText("Not set up"),
    ).toBeNull();
    expect(
      within(card("Delegation account")).getByText("None the app reads"),
    ).toBeTruthy();
    const dialog = manage("Delegation account");
    expect(
      section(dialog, "Danger zone").getByRole("button", {
        name: "Revoke everything",
      }),
    ).toBeTruthy();
    // no delegation account to detail, and none to go to
    expect(dialog.queryByRole("region", { name: "Details" })).toBeNull();
    expect(dialog.queryByRole("region", { name: "Go to" })).toBeNull();
  });

  it("opens a modal that holds only its danger zone on its close button, never on “Revoke everything” (ADR 0209)", async () => {
    render_({ ready: false, recovery: "not-set-up", revocable: true });
    const dialog = manage("Delegation account");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        dialog.getByRole("button", { name: "Close" }),
      ),
    );
  });

  it("opens an active agent’s modal on its close button, never on “Stop the agent” (ADR 0209)", async () => {
    render_({ agent: "active" });
    const dialog = manage("Agent");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        dialog.getByRole("button", { name: "Close" }),
      ),
    );
  });

  it("opens a modal on its first control when one stands before its danger zone", async () => {
    render_();
    const dialog = manage("Delegation account");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        section(dialog, "Details").getByRole("link", { name: new RegExp(DA) }),
      ),
    );
  });

  it("asks for attention when a link signed for an earlier version is live beside the one the app accepts, and says why (ADR 0210)", () => {
    render_({ hasEarlierLink: true });
    const note = within(card("Delegation account")).getByText(
      "A manager link you signed for an earlier version of the app is still live, and its delegates can still vote with your budget. Revoke everything, then set up again.",
    );
    expect(note.className).toContain("warning");
    // the account the app reads is still shown
    expect(
      within(card("Delegation account")).getByText(DA, { exact: false }),
    ).toBeTruthy();
  });

  it("keeps the taken-over account’s note first, an earlier live link beside it or not (ADR 0210)", () => {
    render_({ recovery: "taken-over", hasEarlierLink: true });
    expect(
      within(card("Delegation account")).getByText(
        "Your wallet no longer signs for this delegation account: a browser key removed it. Revoke everything, then set up again.",
      ),
    ).toBeTruthy();
    expect(
      within(card("Delegation account")).queryByText(
        /signed for an earlier version of the app/,
      ),
    ).toBeNull();
  });

  it("is the place the setup links to (ADR 0208)", () => {
    render_({ ready: false, recovery: "not-set-up", revocable: true });
    expect(document.getElementById("delegation-account")).toBe(
      card("Delegation account"),
    );
  });

  it("rings the card a link leads to once the keyboard brings the focus there, the cards the addresses name taking it from a script (ADR 0214)", () => {
    render_();
    for (const [title, id] of [
      ["Voting account", "voting-account"],
      ["Delegation account", "delegation-account"],
    ]) {
      const named = card(title);
      expect(named.id).toBe(id);
      expect(named.tabIndex).toBe(-1);
      expect(named.className).toContain("focus-visible:ring-3");
    }
  });

  it("offers “Revoke everything” when two live manager links name the wallet, as the setup asks", () => {
    render_({ ready: false, recovery: "ambiguous-manager-link" });
    expect(
      section(manage("Delegation account"), "Danger zone").getByRole("button", {
        name: "Revoke everything",
      }),
    ).toBeTruthy();
  });

  describe("“Revoke everything” keeps its place while the modal is open (ADR 0197)", () => {
    const REVOKED =
      "Revoked: your delegations and the voices entrusted to you no longer count. To delegate again, set up again.";

    /** “Revoke everything” held until the test settles it, as the hook is between its sends. */
    const held = () => {
      const settle: { done: () => void; fail: (error: Error) => void } = {
        done: () => {},
        fail: () => {},
      };
      revokeEverything.mockClear();
      revokeEverything.mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            settle.done = resolve;
            settle.fail = reject;
          }),
      );
      return settle;
    };

    /** Asks for “Revoke everything” in the delegation account’s modal, and confirms: the dialog, to query. */
    const revokeInTheModal = async () => {
      const dialog = manage("Delegation account");
      fireEvent.click(
        section(dialog, "Danger zone").getByRole("button", {
          name: "Revoke everything",
        }),
      );
      fireEvent.click(
        dialog.getByRole("button", { name: "Yes, revoke everything" }),
      );
      await waitFor(() => expect(revokeEverything).toHaveBeenCalled());
      return dialog;
    };

    it("says it revoked, in the modal, once the wallet’s only link is revoked", async () => {
      const revocation = held();
      const { rerender } = render_();
      const dialog = await revokeInTheModal();
      // the view is read again: no link is left, and the app reads no delegation account
      rerender(
        tree({ ready: false, recovery: "not-set-up", revocable: false }),
      );
      await act(async () => revocation.done());
      const said = await dialog.findByText(REVOKED);
      expect(document.activeElement).toBe(said);
    });

    it("keeps the failure in view when the view, read again while revoking, holds only a link of an earlier version", async () => {
      vi.spyOn(console, "error").mockImplementationOnce(() => {});
      const revocation = held();
      const { rerender } = render_();
      const dialog = await revokeInTheModal();
      // the view read again holds only a link of an earlier version: the app
      // reads no delegation account
      rerender(tree({ ready: false, recovery: "not-set-up", revocable: true }));
      await act(async () =>
        revocation.fail(new Error("Revoking failed: the node did not answer")),
      );
      expect((await dialog.findByRole("alert")).textContent).toBe(
        "Revoking failed: the node did not answer",
      );
      expect(
        dialog.getByRole("button", { name: "Yes, revoke everything" }),
      ).toBeTruthy();
    });

    it("keeps the failure in view when the view, read again while revoking, holds one of the two accepted links", async () => {
      vi.spyOn(console, "error").mockImplementationOnce(() => {});
      const revocation = held();
      const { rerender } = render_({
        ready: false,
        recovery: "ambiguous-manager-link",
      });
      const dialog = await revokeInTheModal();
      // the view read again holds one accepted link: the app reads its
      // delegation account
      rerender(tree());
      await act(async () =>
        revocation.fail(new Error("Revoking failed: the node did not answer")),
      );
      expect((await dialog.findByRole("alert")).textContent).toBe(
        "Revoking failed: the node did not answer",
      );
      expect(section(dialog, "Details")).toBeTruthy();
    });

    it("gives focus to the card when the modal closes with nothing left to manage", async () => {
      const revocation = held();
      const { rerender } = render_({
        ready: false,
        recovery: "not-set-up",
        revocable: true,
      });
      const dialog = await revokeInTheModal();
      rerender(
        tree({ ready: false, recovery: "not-set-up", revocable: false }),
      );
      await act(async () => revocation.done());
      await dialog.findByText(REVOKED);
      fireEvent.click(dialog.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // the button that opened the modal went with the last link
      expect(
        within(card("Delegation account")).queryByRole("button", {
          name: "Manage Delegation account",
        }),
      ).toBeNull();
      await waitFor(() =>
        expect(document.activeElement).toBe(card("Delegation account")),
      );
      // and stays there: nothing takes it back once the dialog is gone
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(document.activeElement).toBe(card("Delegation account"));
    });
  });

  it("offers no settings on a delegation account not set up, with no live link", () => {
    render_({ ready: false, recovery: "not-set-up" });
    expect(
      within(card("Delegation account")).queryByRole("button", {
        name: "Manage Delegation account",
      }),
    ).toBeNull();
  });

  it("links to “My delegates” and “Voices I carry” under Go to, closing the modal", () => {
    render_();
    let dialog = manage("Delegation account");
    const delegates = section(dialog, "Go to").getByRole("link", {
      name: "My delegates",
    });
    expect(delegates.getAttribute("href")).toBe(
      "/profile?tab=delegates#my-delegates-title",
    );
    fireEvent.click(delegates);
    expect(screen.queryByRole("dialog")).toBeNull();
    dialog = manage("Delegation account");
    const voices = section(dialog, "Go to").getByRole("link", {
      name: "Voices I carry",
    });
    expect(voices.getAttribute("href")).toBe(
      "/profile?tab=voices#voices-title",
    );
    fireEvent.click(voices);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("puts “Remove this browser’s key” in the browser account’s danger zone, “Declare lost” on the key it acts on", () => {
    render_();
    const dialog = manage("Browser account");
    expect(
      section(dialog, "Danger zone").getByRole("button", {
        name: "Remove this browser’s key",
      }),
    ).toBeTruthy();
    expect(
      section(dialog, "Browser keys").getByRole("button", {
        name: `Declare lost: key ${OTHER}`,
      }),
    ).toBeTruthy();
    expect(
      section(dialog, "Danger zone").queryByRole("button", {
        name: /^Declare lost/,
      }),
    ).toBeNull();
    expect(detail(dialog, "This browser’s key")).toBe(KEY);
    expect(
      section(dialog, "Top up").getByRole("button", { name: "Top up key" }),
    ).toBeTruthy();
  });

  it("opens a browser with no working key on the recovery, with no danger zone", () => {
    render_({ recovery: "no-key" });
    const dialog = manage("Browser account");
    expect(
      section(dialog, "Add this browser").getByRole("button", {
        name: "Add this browser",
      }),
    ).toBeTruthy();
    expect(dialog.getAllByRole("region")[0].textContent).toMatch(
      /^Add this browser/,
    );
    expect(dialog.queryByRole("region", { name: "Danger zone" })).toBeNull();
  });

  it("lists the voting account’s facts under Details, top-up and withdrawal in their sections, no danger zone", () => {
    render_();
    const dialog = manage("Voting account");
    expect(detail(dialog, "Address")).toMatch(new RegExp(VA));
    expect(detail(dialog, "Budget")).toMatch(/^35 t?TRUST$/);
    expect(detail(dialog, "Casts left")).toBe("70");
    expect(
      section(dialog, "Top up").getByRole("button", { name: "Top up" }),
    ).toBeTruthy();
    expect(
      section(dialog, "Withdraw").getByRole("button", { name: "Withdraw" }),
    ).toBeTruthy();
    expect(dialog.queryByRole("region", { name: "Danger zone" })).toBeNull();
  });

  it("lists the wallet’s name and address under Details", () => {
    render_();
    const dialog = manage("zet.box");
    expect(detail(dialog, "Name")).toBe("zet.box");
    expect(detail(dialog, "Address")).toMatch(new RegExp(WALLET));
  });
});

describe("ControlDashboard: while the accounts are read", () => {
  it("holds each card's place instead of saying it is not set up", () => {
    render_({ loading: true });
    for (const title of [
      "Browser account",
      "Voting account",
      "Delegation account",
    ]) {
      const region = card(title);
      expect(region.getAttribute("aria-busy")).toBe("true");
      expect(within(region).queryByText(/not set up/i)).toBeNull();
      expect(
        within(region).queryByRole("button", { name: `Manage ${title}` }),
      ).toBeNull();
    }
    // the wallet is known from the start: its card is not waiting
    expect(card("zet.box").getAttribute("aria-busy")).toBeNull();
  });

  it("shows the cards' state once read", () => {
    render_();
    expect(card("Voting account").getAttribute("aria-busy")).toBeNull();
    expect(
      within(card("Voting account")).getByRole("button", {
        name: "Manage Voting account",
      }),
    ).toBeTruthy();
  });
});

describe("ControlDashboard: the control band follows the pointer (ADR 0097)", () => {
  const emphasis = (title: string) => card(title).getAttribute("data-emphasis");
  /** The keyboard reaches the voting account card's button. */
  const focusVoting = () =>
    fireEvent.focusIn(
      within(card("Voting account")).getByRole("button", {
        name: "Manage Voting account",
      }),
    );
  /** The pointer comes onto a card and moves on it, or leaves it. */
  const point = (el: HTMLElement, on: boolean) =>
    act(() => {
      if (!on) {
        el.dispatchEvent(new Event("pointerleave"));
        return;
      }
      el.dispatchEvent(new Event("pointerenter"));
      el.dispatchEvent(new Event("pointermove", { bubbles: true }));
    });

  it("lights only the wallet for the voting account", () => {
    render_();
    point(card("Voting account"), true);
    expect(emphasis("Voting account")).toBe("focus");
    expect(emphasis("zet.box")).toBe("related");
    expect(emphasis("Browser account")).toBe("dim");
    expect(emphasis("Delegation account")).toBe("dim");
    expect(screen.getByText(/Only your wallet controls it/)).toBeTruthy();
  });

  it("lights every account that signs for the delegation account, and says what they can do", () => {
    render_();
    point(card("Delegation account"), true);
    expect(emphasis("zet.box")).toBe("related");
    expect(emphasis("Browser account")).toBe("related");
    expect(emphasis("Agent")).toBe("dim");
    expect(emphasis("Voting account")).toBe("dim");
    expect(screen.getByText("2 browser keys")).toBeTruthy();
    // a multisig of the wallet and the two keys, where one signature is enough
    expect(screen.getByText("Multisig 1 of 3")).toBeTruthy();
    expect(
      screen.getByText(/needs 1 signature out of its 3 signers/),
    ).toBeTruthy();
    expect(screen.getByText(/it cannot withdraw/)).toBeTruthy();
  });

  it("says of a delegation account the app does not read that a manager link is still live (ADR 0197)", () => {
    render_({ ready: false, recovery: "not-set-up", revocable: true });
    point(card("Delegation account"), true);
    expect(
      screen.getByText(
        "The app reads no delegation account for your wallet, and a manager link your wallet signed is still live. Your wallet can cut it by revoking everything.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Not created yet/)).toBeNull();
  });

  it("goes back to the general line when the pointer leaves, and follows the keyboard too", async () => {
    render_();
    point(card("Voting account"), true);
    point(card("Voting account"), false);
    // leaving waits a moment: the time to cross from a card to the band
    expect(emphasis("zet.box")).toBe("related");
    await waitFor(() => expect(emphasis("zet.box")).toBeNull());
    expect(screen.getByText(/Point at an account/)).toBeTruthy();
    fireEvent.focusIn(
      within(card("Browser account")).getByRole("button", {
        name: "Manage Browser account",
      }),
    );
    expect(emphasis("Delegation account")).toBe("related");
  });

  it("lights no card that only comes under a resting pointer, as the page scrolls (ADR 0214)", () => {
    render_();
    act(() => {
      card("Voting account").dispatchEvent(new Event("pointerenter"));
    });
    expect(emphasis("Voting account")).toBeNull();
    expect(emphasis("zet.box")).toBeNull();
    expect(screen.getByText(/Point at an account/)).toBeTruthy();
  });

  it("keeps the card the focus reached when it goes out from under a resting pointer (ADR 0214)", async () => {
    render_();
    focusVoting();
    act(() => {
      card("Voting account").dispatchEvent(new Event("pointerenter"));
      card("Voting account").dispatchEvent(new Event("pointerleave"));
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(emphasis("Voting account")).toBe("focus");
  });

  it("keeps the card the focus reached when the band goes out from under a resting pointer (ADR 0214)", async () => {
    render_();
    focusVoting();
    const band = screen.getByRole("region", {
      name: "MultiVault permission",
    }).parentElement;
    act(() => {
      band?.dispatchEvent(new Event("pointerenter"));
      band?.dispatchEvent(new Event("pointerleave"));
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(emphasis("Voting account")).toBe("focus");
  });

  it("does not light the wallet for a delegation account it was removed from", () => {
    render_({ recovery: "taken-over" });
    point(card("Delegation account"), true);
    expect(emphasis("zet.box")).toBe("dim");
    expect(emphasis("Browser account")).toBe("related");
  });
});

describe("ControlDashboard: the MultiVault permission (ADR 0100)", () => {
  /** The pointer comes onto a card and moves on it. */
  const point = (el: HTMLElement) =>
    act(() => {
      el.dispatchEvent(new Event("pointerenter"));
      el.dispatchEvent(new Event("pointermove", { bubbles: true }));
    });
  const vault = () =>
    screen.queryByRole("region", { name: "MultiVault permission" });
  const manageVault = () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Manage the MultiVault permission" }),
    );
    return within(screen.getByRole("dialog"));
  };

  it("shows the MultiVault card for the voting account only", () => {
    render_();
    expect(vault()).toBeNull();
    point(card("Voting account"));
    expect(screen.getByText("Deposit only")).toBeTruthy();
    point(card("Delegation account"));
    expect(vault()).toBeNull();
  });

  it("keeps the card while the pointer crosses to the band", async () => {
    render_();
    point(card("Voting account"));
    const band = vault()?.parentElement;
    act(() => {
      card("Voting account").dispatchEvent(new Event("pointerleave"));
      band?.dispatchEvent(new Event("pointerenter"));
      band?.dispatchEvent(new Event("pointermove", { bubbles: true }));
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(vault()).not.toBeNull();
  });

  it("removes the permission from its settings, with the wallet, and offers no rotation", async () => {
    render_();
    point(card("Voting account"));
    const dialog = manageVault();
    expect(dialog.queryByText(/rotate/i)).toBeNull();
    setDepositApproval.mockClear();
    await act(async () => {
      fireEvent.click(
        dialog.getByRole("button", { name: "Remove permission" }),
      );
    });
    expect(setDepositApproval).toHaveBeenCalledWith(false);
  });

  it("says deposits are refused once removed, and gives the permission back", async () => {
    render_({ ready: false, approved: false });
    expect(
      within(card("Voting account")).getByText(/no longer lets it deposit/),
    ).toBeTruthy();
    point(card("Voting account"));
    expect(screen.getByText("No permission")).toBeTruthy();
    const dialog = manageVault();
    expect(
      dialog.queryByRole("button", { name: "Remove permission" }),
    ).toBeNull();
    setDepositApproval.mockClear();
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Allow deposits" }));
    });
    expect(setDepositApproval).toHaveBeenCalledWith(true);
  });

  it("leads to the permission from the account’s own settings, without a pointer", async () => {
    render_({ ready: false, approved: false });
    fireEvent.click(
      section(manage("Voting account"), "MultiVault permission").getByRole(
        "button",
        { name: "Manage the permission" },
      ),
    );
    expect(
      await screen.findByRole("button", { name: "Allow deposits" }),
    ).toBeTruthy();
  });
});

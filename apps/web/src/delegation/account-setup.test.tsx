import { MemoryRouter } from "react-router";

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AccountSetup } from "./account-setup";

vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ authenticated: true, login: () => {} }),
}));

type Props = Parameters<typeof AccountSetup>[0];

// a browser with one step left, its key's, for a wallet with no manager link the app accepts
const hook = (status: object = {}, state: object = {}) =>
  ({
    status: {
      kind: "read",
      setup: {
        ready: false,
        blocked: null,
        popups: 2,
        state: { budget: 1n, managerLink: "missing", ...state },
        steps: [{ id: "create-key", by: "key" }],
      },
      ...status,
    },
    run: vi.fn<() => Promise<void>>(async () => {}),
  }) as unknown as Props["hook"]; // the fields the panel reads

const security = (read: object) =>
  ({
    data: undefined,
    isLoading: false,
    error: null,
    ...read,
  }) as unknown as Props["security"]; // the fields the panel reads

const NEW = security({ data: { recovery: { kind: "not-set-up" }, keys: [] } });
const setUp = () => screen.queryByRole("button", { name: "Set up" });

describe("AccountSetup", () => {
  it("offers the steps left to a wallet not set up", () => {
    render(<AccountSetup hook={hook()} security={NEW} />);
    expect(setUp()).toBeTruthy();
  });

  it("leaves a browser that only lacks its key to that browser’s card", () => {
    const { container } = render(
      <AccountSetup
        hook={hook()}
        security={security({ data: { recovery: { kind: "no-key" } } })}
      />,
    );
    expect(container.textContent).toBe("");
  });

  it("offers no setup when the delegation account couldn’t be read", () => {
    render(
      <AccountSetup
        hook={hook()}
        security={security({
          error: new Error("HTTP request failed.\n\nURL: https://rpc.example"),
        })}
      />,
    );
    expect(setUp()).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(
      "Your delegation account couldn’t be read: HTTP request failed. Refresh the page to retry.",
    );
  });

  it("waits while the wallet’s live manager link is one of an earlier version, and leads to the card that revokes it (ADRs 0207, 0208)", () => {
    render(
      <MemoryRouter>
        <AccountSetup
          hook={hook()}
          security={security({
            data: {
              recovery: { kind: "not-set-up" },
              keys: [],
              hasEarlierLink: true,
            },
          })}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Your manager link was signed for an earlier version of the app and no longer counts here. It stays live until you revoke everything on your profile’s delegation account card: do that first, then set up again.",
    );
    const link = screen.getByRole("link", {
      name: "your profile’s delegation account card",
    });
    expect(link.getAttribute("href")).toBe("/profile#delegation-account");
    // the keyboard sees the ring most of the app's links use
    expect(link.className).toContain("focus-visible:ring-2");
    expect(setUp()).toBeNull();
  });

  it("does not say so to a wallet whose own manager link counts, though an earlier one is live too", () => {
    render(
      <AccountSetup
        hook={hook({}, { managerLink: "live" })}
        security={security({
          data: {
            recovery: { kind: "healthy" },
            keys: [],
            hasEarlierLink: true,
          },
        })}
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(setUp()).toBeTruthy();
  });

  it("says nothing of an earlier link to a wallet that has none", () => {
    render(<AccountSetup hook={hook()} security={NEW} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says why the voting account couldn’t be read", () => {
    render(
      <AccountSetup
        hook={hook({ kind: "failed", message: "HTTP request failed." })}
        security={NEW}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Your voting account couldn’t be read: HTTP request failed. Refresh the page to retry.",
    );
  });
});

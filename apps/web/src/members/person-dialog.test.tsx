import { MemoryRouter } from "react-router";

import type { AtlasSignals } from "@intuition-box/core/delegation/atlas-signals";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Address } from "viem";
import { expect, it, vi } from "vitest";

import { PersonDialog } from "./person-dialog";

const readNames = vi.fn<(accounts: readonly string[]) => void>();
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: (accounts: readonly string[]) => {
    readNames(accounts);
    return {
      nameOf: (a: string) => a,
      imageOf: (): string | null => null,
      hasName: () => false,
    };
  },
}));

const A: Address = "0xa0a0000000000000000000000000000000000001";
const B: Address = "0xb0b0000000000000000000000000000000000002";
const NOBODY = { accounts: [], members: [] };
const atlas: AtlasSignals = {
  trust: { accounts: [B], members: [] },
  collaborates: NOBODY,
  follow: NOBODY,
  interacted: NOBODY,
  skills: [],
  tools: [],
};

it("shows what others say of someone over the page, and gives the focus back", async () => {
  render(
    <MemoryRouter>
      <PersonDialog
        address={A}
        name="alice.box"
        isMember={false}
        reputation={{ carried: undefined, atlas, names: {} }}
      >
        <p>To know first</p>
      </PersonDialog>
    </MemoryRouter>,
  );
  const button = screen.getByRole("button", {
    name: "See who says what of alice.box",
  });
  // closed, it asks for no name: a list holds many of them
  expect(readNames).not.toHaveBeenCalled();
  button.focus();
  fireEvent.click(button);
  const dialog = screen.getByRole("dialog", {
    name: "What others say of alice.box",
  });
  expect(dialog.textContent).toMatch(/To know first.*From Atlas.*Trusted by/);
  const page = screen.getByRole("link", { name: "Open their page" });
  expect(page.getAttribute("href")).toBe(`/members/${A}`);
  expect(page.getAttribute("target")).toBe("_blank");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(button));
});

import { MemoryRouter } from "react-router";

import { fireEvent, render, screen } from "@testing-library/react";
import { SidebarProvider } from "@waveso/ui/sidebar";
import { describe, expect, it, vi } from "vitest";

import { SidebarProfile } from "./sidebar-profile";

const ACCOUNT = "0x064824d96a04319551B2F5D3768426A6D788DF39";
const IMAGE = "https://cdn.example/zed.png";

vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ address: ACCOUNT }),
}));
vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({
    nameOf: () => "zed.trust",
    imageOf: () => IMAGE,
  }),
}));

const show = () =>
  render(
    <MemoryRouter>
      <SidebarProvider>
        <SidebarProfile current={false} onNavigate={() => {}} />
      </SidebarProvider>
    </MemoryRouter>,
  );

describe("SidebarProfile", () => {
  it("shows the profile image the wallet configured for its name", () => {
    const { container } = show();
    expect(screen.getByText("zed.trust")).toBeTruthy();
    const image = container.querySelector("img");
    expect(image?.getAttribute("src")).toBe(IMAGE);
  });

  it("falls back to the address gradient when the image cannot load", () => {
    const { container } = show();
    const image = container.querySelector("img");
    expect(image).not.toBeNull();
    fireEvent.error(image!);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("zed.trust")).toBeTruthy();
  });
});

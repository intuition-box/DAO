import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const ACCOUNT = "0x064824d96a04319551B2F5D3768426A6D788DF39";

describe("AccountAvatar", () => {
  it("shows an http or https profile image over the address gradient", () => {
    const { container } = render(
      <AccountAvatar address={ACCOUNT} image="https://cdn.example/zed.png" />,
    );
    const image = container.querySelector("img");
    expect(image?.getAttribute("src")).toBe("https://cdn.example/zed.png");
    expect(image?.getAttribute("loading")).toBe("lazy");
  });

  it("keeps the address gradient for a non-web image link", () => {
    const { container } = render(
      <AccountAvatar address={ACCOUNT} image="javascript:alert(1)" />,
    );
    expect(container.querySelector("img")).toBeNull();
    const face = container.firstElementChild;
    expect(face?.getAttribute("style")).toContain("linear-gradient");
  });

  it("falls back to the address gradient when the image fails to load", () => {
    const { container } = render(
      <AccountAvatar address={ACCOUNT} image="https://cdn.example/zed.png" />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.firstElementChild?.getAttribute("style")).toContain(
      "linear-gradient",
    );
  });
});

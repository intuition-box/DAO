import { useState } from "react";

import { rebalanceShares } from "@intuition-box/core/delegation/delegate-split";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ShareSlider } from "./share-slider";

/** Two delegates, who share the whole total as in the editor. */
function Editor() {
  const [shares, setShares] = useState<Record<string, number>>({
    Zet: 60,
    Max: 40,
  });
  return Object.entries(shares).map(([name, value]) => (
    <ShareSlider
      key={name}
      label={name}
      value={value}
      onChange={(next) => setShares((all) => rebalanceShares(all, name, next))}
      amountAt={() => null}
    />
  ));
}
const field = (name: string) =>
  screen.getByRole<HTMLInputElement>("spinbutton", { name: `${name} (%)` });
const type = (name: string, ...texts: string[]) => {
  for (const value of texts)
    fireEvent.change(field(name), { target: { value } });
};
/** What a browser that writes 12,5 makes of "12.": no value, and bad input. */
const typeUnfinished = (name: string) => {
  const validity = { value: { badInput: true }, configurable: true };
  Object.defineProperty(field(name), "validity", validity);
  type(name, "");
  Reflect.deleteProperty(field(name), "validity");
};
const shares = () => ["Zet", "Max"].map((name) => Number(field(name).value));

describe("The field of a delegate's share", () => {
  it("waits for the digits after a decimal point", () => {
    render(<Editor />);
    type("Zet", "1", "12");
    typeUnfinished("Zet");
    expect(field("Zet").value).toBe("");
    // the others don't move until the number is finished
    expect(field("Max").value).toBe("88");
    type("Zet", "12.5");
    fireEvent.blur(field("Zet"));
    expect(shares()).toEqual([12.5, 87.5]);
  });

  it("keeps the last share when a number is left unfinished", () => {
    render(<Editor />);
    type("Zet", "12");
    typeUnfinished("Zet");
    fireEvent.blur(field("Zet"));
    expect(shares()).toEqual([12, 88]);
  });

  it("shows the share picked on a mark instead of the text", () => {
    render(<Editor />);
    typeUnfinished("Zet");
    fireEvent.click(screen.getByRole("button", { name: "Set Zet to 25 %" }));
    expect(shares()).toEqual([25, 75]);
  });

  it("shows the share, and not the text, when there is no room for it", () => {
    render(<Editor />);
    type("Zet", "150");
    expect(shares()).toEqual([100, 0]);
  });

  it("shows 0 once it is left empty", () => {
    render(<Editor />);
    type("Zet", "");
    fireEvent.blur(field("Zet"));
    expect(field("Zet").value).toBe("0");
    expect(shares()).toEqual([0, 100]);
  });
});

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PersonFacts } from "./person-facts";

const said = (quests: number | undefined, isReading = false) =>
  render(
    <PersonFacts
      person={{
        quests,
        reputation: { carried: undefined, atlas: undefined, names: {} },
      }}
      isReading={isReading}
    />,
  ).container.textContent;

describe("What a row says of someone's votes", () => {
  it.each([
    [0, "No vote yet"],
    [1, "Voted on 1 quest"],
    [7, "Voted on 7 quests"],
    // nobody knows: it isn't said that they never voted
    [undefined, ""],
  ])("for %s is %j", (quests, words) => {
    expect(said(quests)).toBe(words);
  });

  it("waits for them to be read", () => {
    expect(said(0, true)).toBe("");
  });
});

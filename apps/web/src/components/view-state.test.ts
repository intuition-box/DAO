import { describe, expect, it } from "vitest";

import { STAGE_VIEW, type StageViewState } from "./view-state";

const read = (query: string) => STAGE_VIEW.read(new URLSearchParams(query));
const write = (query: string, change: Partial<StageViewState>) =>
  STAGE_VIEW.write(new URLSearchParams(query), change).toString();

describe("the view in the address", () => {
  it("shows everything, as a list, what comes next first, when the address says nothing", () => {
    expect(read("")).toEqual({
      stage: null,
      mine: null,
      layout: "list",
      order: "next",
    });
  });

  it("reads a shared view", () => {
    expect(
      read("stage=proposed&mine=backed&layout=board&order=support"),
    ).toEqual({
      stage: "proposed",
      mine: "backed",
      layout: "board",
      order: "support",
    });
  });

  it("reads the order of the members' vote", () => {
    expect(read("order=members").order).toBe("members");
  });

  it("reads a value no view knows as the default", () => {
    expect(read("stage=ongoing&layout=table&order=&mine=theirs")).toEqual(
      read(""),
    );
  });

  it("leaves the defaults out of the address", () => {
    expect(write("layout=board", { layout: "list", stage: "live" })).toBe(
      "stage=live",
    );
    expect(write("stage=live", { stage: null })).toBe("");
  });

  it("leaves the rest of the address alone, the search and the composer's included", () => {
    expect(write("new=quest&stage=live&q=video", { stage: "ended" })).toBe(
      "new=quest&stage=ended&q=video",
    );
  });
});

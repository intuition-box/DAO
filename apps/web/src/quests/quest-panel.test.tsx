import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";

import type { Stage } from "@intuition-box/core/dao/stage";
import type { AtomWithTriples } from "@intuition-box/core/intuition/queries";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RenderedAt } from "@/lib/use-now";

import { QuestPanel } from "./quest-panel";

vi.mock("@/members/use-account-names", () => ({
  useAccountNames: () => ({ nameOf: () => "zet.box" }),
}));

/** Quest 1, whose end second is 1798415999 on the graph, on the afternoon of its last day. */
const START = new Date("2026-12-21T00:00:00Z");
const END = new Date(1_798_415_999_999);
const LAST_DAY = new Date("2026-12-27T13:00:00Z");

const TZ = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "UTC";
  vi.useFakeTimers({ now: LAST_DAY });
});
afterEach(() => {
  process.env.TZ = TZ;
  vi.useRealTimers();
});

const panel = (stage: Stage, timeZone?: "UTC") => (
  <MemoryRouter>
    <RenderedAt value={LAST_DAY.getTime()}>
      <dl>
        <QuestPanel
          quest={
            {
              term_id: `0x${"1c".repeat(32)}`,
              creator_id: "0x00000000000000000000000000000000000000Aa",
              created_at: "2026-12-01T00:00:00Z",
              as_subject_triples: [],
              // only the fields the panel reads
            } as unknown as AtomWithTriples
          }
          stage={stage}
          start={START}
          end={END}
          timeZone={timeZone}
          reward={null}
        />
      </dl>
    </RenderedAt>
  </MemoryRouter>
);
/** One property of the panel, as it reads. */
const property = (label: string) =>
  screen.getByText(label).nextElementSibling?.textContent;

describe("The panel of a live quest", () => {
  it("says on its last day how many hours are left, and when it closes on both clocks", () => {
    process.env.TZ = "Asia/Dubai";
    render(panel("live", "UTC"));
    expect(property("Dates")).toContain("11 hours left");
    expect(property("Dates")).toMatch(
      /Entries and votes close on Dec 27, 23:59 UTC \(Dec 28, 03:59 your time\)$/,
    );
  });

  it("gives the time once to a reader whose clock is UTC's", () => {
    // London's is, in winter
    for (const zone of ["UTC", "Europe/London"]) {
      process.env.TZ = zone;
      const { unmount } = render(panel("live", "UTC"));
      expect(property("Dates"), zone).toMatch(/close on Dec 27, 23:59 UTC$/);
      unmount();
    }
  });

  it("goes on counting on a page left open, down to the minutes", () => {
    render(panel("live", "UTC"));
    vi.setSystemTime(new Date("2026-12-27T23:30:00Z"));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(property("Dates")).toContain("30 minutes left");
  });

  it("says on its last day that entries are still open, and who votes", () => {
    render(panel("live", "UTC"));
    expect(property("Stage")).toContain(
      "Last day: entries are still open, and only owners vote.",
    );
  });

  it("gives the delegates' window on the same clock as the close", () => {
    vi.setSystemTime(new Date("2026-12-22T13:00:00Z"));
    const { unmount } = render(panel("live", "UTC"));
    expect(property("Stage")).toContain(
      "Delegates vote from Dec 24, 00:00 UTC.",
    );
    unmount();
    vi.setSystemTime(new Date("2026-12-25T13:00:00Z"));
    render(panel("live", "UTC"));
    expect(property("Stage")).toContain(
      "Delegates vote until Dec 26, 23:59 UTC.",
    );
  });

  it("leaves the reader's clock out on the server, which doesn't know it, and adds it in the browser", () => {
    process.env.TZ = "Asia/Dubai";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(panel("live", "UTC"));
    expect(container.textContent).toContain("23:59 UTC");
    expect(container.textContent).not.toContain("your time");
    render(panel("live", "UTC"), { container, hydrate: true });
    expect(container.textContent).toContain("(Dec 28, 03:59 your time)");
    // React reports a first render that differs from the server's here
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("counts days, with no hour, when its dates are days and no instant", () => {
    render(panel("live"));
    expect(property("Dates")).toMatch(/1 day left$/);
  });
});

describe("The panel of a quest that isn't live", () => {
  it.each([
    ["upcoming", "2026-12-18T13:00:00Z", /Opens in 3 days \(UTC\)$/],
    ["ended", "2026-12-30T13:00:00Z", /Ended 3 days ago \(UTC\)$/],
  ] as const)(
    "still says when an %s one opens or ended",
    (stage, now, words) => {
      vi.setSystemTime(new Date(now));
      render(panel(stage, "UTC"));
      expect(property("Dates")).toMatch(words);
    },
  );
});

import type { SubjectTriple } from "@intuition-box/core/intuition/queries";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ON_TESTNET = "0x00000000000000000000000000000000000000aA";
const ON_MAINNET = "0x00000000000000000000000000000000000000bB";

const setNetwork = (value: string, maxAge = 60) => {
  document.cookie = `intuition-network=${value}; path=/; max-age=${maxAge}`;
};

/** The modules as a page loads them, with `network` in the visitor's cookie. */
async function pageOn(network: "testnet" | "mainnet") {
  setNetwork(network);
  vi.resetModules();
  const { questLaterDates, questSchedule } = await import("./use-quests");
  const { isAdmin } = await import("./admins");
  const { adminMetaValue } = await import("./ontology");
  return { questLaterDates, questSchedule, isAdmin, adminMetaValue };
}

const atom = (label: string, data: string) => ({
  term_id: `0x${"1".repeat(64)}`,
  label,
  image: null,
  data,
  type: "Thing",
  created_at: "2026-12-01T00:00:00Z",
  creator_id: ON_TESTNET,
});
/** What a testnet admin claimed of a quest, and still holds. */
const claim = (predicate: string, label: string, data = ""): SubjectTriple => ({
  term_id: `0x${"2".repeat(64)}`,
  creator_id: ON_TESTNET,
  created_at: "2026-12-01T00:00:00Z",
  predicate: atom(predicate, ""),
  object: atom(label, data),
  positions: [{ account_id: ON_TESTNET, shares: "1", curve_id: "1" }],
});
const seconds = (iso: string) => String(Date.parse(iso) / 1000);
const META = [
  claim("starts_on", "json object", seconds("2026-12-21T00:00:00Z")),
  claim("ends_on", "json object", seconds("2026-12-27T23:59:59Z")),
  claim("total cash prize", "250 USDC"),
];
const DURING = new Date("2026-12-24T12:00:00Z");

beforeEach(() => {
  vi.stubEnv("VITE_QUEST_ADMINS_TESTNET", ON_TESTNET);
  vi.stubEnv("VITE_QUEST_ADMINS_MAINNET", ON_MAINNET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  setNetwork("", 0);
});

// each page loads its modules again, which is slow on a busy machine
const LOADING = { timeout: 30_000 };

describe(
  "the quest admins in the browser: the ones of the page's network",
  LOADING,
  () => {
    it("takes a testnet admin's schedule and reward on testnet", async () => {
      const page = await pageOn("testnet");
      expect(page.isAdmin(ON_TESTNET)).toBe(true);
      expect(page.questSchedule(META, DURING).stage).toBe("live");
      expect(page.adminMetaValue(META, "total cash prize")).toBe("250 USDC");
    });

    it("takes neither on mainnet, where the quest stays a proposal", async () => {
      const page = await pageOn("mainnet");
      expect(page.isAdmin(ON_TESTNET)).toBe(false);
      expect(page.isAdmin(ON_MAINNET)).toBe(true);
      expect(page.questSchedule(META, DURING).stage).toBe("proposed");
      expect(page.adminMetaValue(META, "total cash prize")).toBeUndefined();
      // no date an admin of mainnet holds, so nothing outlasts their own
      expect(page.questLaterDates(META, ON_MAINNET)).toEqual([]);
    });

    it("has no admin where the list is unset, whatever the old variable holds", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.stubEnv("VITE_QUEST_ADMINS", ON_TESTNET);
      vi.stubEnv("VITE_QUEST_ADMINS_MAINNET", undefined);
      const page = await pageOn("mainnet");
      expect(page.isAdmin(ON_TESTNET)).toBe(false);
      warn.mockRestore();
    });

    it("names the variable that is empty, and only for the page's network", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.stubEnv("VITE_QUEST_ADMINS_MAINNET", "");
      await pageOn("testnet");
      expect(warn).not.toHaveBeenCalled();
      await pageOn("mainnet");
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("VITE_QUEST_ADMINS_MAINNET is empty"),
      );
      warn.mockRestore();
    });
  },
);

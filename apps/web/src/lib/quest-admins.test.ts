// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const ON_TESTNET = "0x00000000000000000000000000000000000000aA";
const ON_MAINNET = "0x00000000000000000000000000000000000000bB";
const ON_BOTH = "0x00000000000000000000000000000000000000cC";

let isAdmin: typeof import("@/quests/admins").isAdmin;
let questAdmins: typeof import("./constants").questAdmins;
let withRequestNetwork: typeof import("./network.server").withRequestNetwork;

beforeAll(async () => {
  // the lists are read from the build env when their module loads
  vi.stubEnv("VITE_QUEST_ADMINS_TESTNET", `${ON_TESTNET}, ${ON_BOTH}`);
  vi.stubEnv("VITE_QUEST_ADMINS_MAINNET", `${ON_MAINNET},${ON_BOTH},0x12`);
  // the list both networks shared: nothing reads it any more
  vi.stubEnv("VITE_QUEST_ADMINS", `0x${"d".repeat(40)}`);
  vi.resetModules();
  ({ questAdmins } = await import("./constants"));
  ({ isAdmin } = await import("@/quests/admins"));
  ({ withRequestNetwork } = await import("./network.server"));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

const on = (network: string) =>
  new Request("https://dao.intuition.box/", {
    headers: { Cookie: `intuition-network=${network}` },
  });
const admins = () => [ON_TESTNET, ON_MAINNET, ON_BOTH].filter(isAdmin);

describe("the quest admins on the server: the ones of the request's network", () => {
  it("does not take a testnet admin for one on mainnet, nor the other way", () => {
    expect(withRequestNetwork(on("mainnet"), admins)).toEqual([
      ON_MAINNET,
      ON_BOTH,
    ]);
    expect(withRequestNetwork(on("testnet"), admins)).toEqual([
      ON_TESTNET,
      ON_BOTH,
    ]);
  });

  it("keeps two requests at once apart", async () => {
    const [mainnet, testnet] = await Promise.all([
      withRequestNetwork(on("mainnet"), async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return admins();
      }),
      withRequestNetwork(on("testnet"), async () => admins()),
    ]);
    expect(mainnet).toEqual([ON_MAINNET, ON_BOTH]);
    expect(testnet).toEqual([ON_TESTNET, ON_BOTH]);
  });

  it("leaves out what is no address", () => {
    expect(withRequestNetwork(on("mainnet"), questAdmins)).toEqual([
      ON_MAINNET.toLowerCase(),
      ON_BOTH.toLowerCase(),
    ]);
  });
});

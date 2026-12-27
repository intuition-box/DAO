// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const projectId = "0123456789abcdef0123456789abcdef";

// The server checks its environment once, when this module loads.
function startWith(id: string | undefined) {
  vi.resetModules();
  vi.stubEnv("WALLETCONNECT_PROJECT_ID", id);
  return import("./env.server");
}

describe("WalletConnect project ID at startup", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    ["a project ID", projectId],
    ["an empty value", ""],
    ["no value", undefined],
  ])("starts with %s and passes it to the browser", async (_, id) => {
    const { getEnv } = await startWith(id);
    expect(getEnv()).toEqual({ WALLETCONNECT_PROJECT_ID: id });
  });

  it.each([
    ["a placeholder", "none"],
    ["a short ID", projectId.slice(1)],
    ["a non-hex digit", projectId.slice(1) + "g"],
    ["a trailing space", projectId + " "],
    ["a trailing newline", projectId + "\n"],
  ])("rejects %s and explains how to fix it", async (_, id) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(startWith(id)).rejects.toThrow(
      "Invalid environment variables",
    );
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      "Invalid environment variables:",
      {
        WALLETCONNECT_PROJECT_ID: [
          "Expected 32 lowercase hexadecimal characters or an empty value",
        ],
      },
    );
  });
});

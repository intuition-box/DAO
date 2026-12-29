import {
  activeNetworkKey,
  type NetworkKey,
} from "@intuition-box/core/intuition/network";

export const DEFAULT_VERIFIER = function (): void {
  throw new Error("verify function must be implemented");
};

// The network's values (currency, explorer, MultiVault) are read from
// `INTUITION` when used: the visitor chooses the network (spec/plan/network-switch.md).
// NOTE: atom/triple costs, the bonding curve id and the minimum deposit are
// read on-chain at runtime (see `useProtocolConfig()` in `@/intuition/multivault`).

export const IPFS_GATEWAY_URL = "https://ipfs.io/ipfs";
export const GET_VAULT_DETAILS_RESOURCE_ROUTE = "/resources/get-vault-details";

/** The addresses of a comma-separated list, lowercased. */
const addressList = (list: string | undefined): string[] =>
  (list ?? "")
    .split(",")
    .map((a) => a.trim().toLowerCase())
    .filter((a) => /^0x[0-9a-f]{40}$/.test(a));

// Vite replaces each name where it is written, so neither can be computed
const QUEST_ADMINS: Record<NetworkKey, string[]> = {
  testnet: addressList(
    import.meta.env?.VITE_QUEST_ADMINS_TESTNET as string | undefined,
  ),
  mainnet: addressList(
    import.meta.env?.VITE_QUEST_ADMINS_MAINNET as string | undefined,
  ),
};

/**
 * The wallets that schedule quests, set rewards and approve members on the
 * network in use, lowercased. The lists are read at build time, one per
 * network, and the visitor chooses the network: call it where the list is
 * used, never when a module loads (ADR 0178).
 */
export const questAdmins = (): string[] => QUEST_ADMINS[activeNetworkKey()];

/** Community links (same as intuition.box/src/lib/shared.ts). */
export const DISCORD_URL = "https://discord.gg/0xintuition";
export const INTUITION_BOX_URL = "https://intuition.box";
export const DAO_X_URL = "https://x.com/intuition_box";
export const INTUITION_X_URL = "https://x.com/0xIntuition";
export const CALENDAR_URL =
  "https://calendar.google.com/calendar/embed?src=c_4ce8c52fab8e3c45604a34b6d61a3c85299a73806bdeb1f261b1deefa20e27b2%40group.calendar.google.com";
export const GITHUB_ORG_URL = "https://github.com/intuition-box";
export const BLOG_URL = "https://medium.com/0xintuition";

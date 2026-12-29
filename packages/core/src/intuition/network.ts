import { defineChain, type Address } from "viem";

/**
 * Intuition V2 network configuration (Intuition L3).
 * Source of truth: intuition skill `reference/network-config.md`.
 *
 * The visitor chooses the network (spec/plan/network-switch.md): testnet
 * by default, mainnet on their word.
 */

export const intuitionMainnet = defineChain({
  id: 1155,
  name: "Intuition",
  nativeCurrency: { decimals: 18, name: "Intuition", symbol: "TRUST" },
  rpcUrls: { default: { http: ["https://rpc.intuition.systems/http"] } },
  blockExplorers: {
    default: {
      name: "Intuition Explorer",
      url: "https://explorer.intuition.systems",
    },
  },
});

export const intuitionTestnet = defineChain({
  id: 13579,
  name: "Intuition Testnet",
  nativeCurrency: { decimals: 18, name: "Test Trust", symbol: "tTRUST" },
  rpcUrls: {
    default: { http: ["https://testnet.rpc.intuition.systems/http"] },
  },
  blockExplorers: {
    default: {
      name: "Intuition Testnet Explorer",
      url: "https://testnet.explorer.intuition.systems",
    },
  },
  testnet: true,
});

export type IntuitionNetwork = {
  key: "testnet" | "mainnet";
  chain: typeof intuitionMainnet | typeof intuitionTestnet;
  graphqlUrl: string;
  graphqlWsUrl: string;
  multivault: Address;
  explorerUrl: string;
  currencySymbol: string;
};

export const INTUITION_NETWORKS: Record<
  "testnet" | "mainnet",
  IntuitionNetwork
> = {
  testnet: {
    key: "testnet",
    chain: intuitionTestnet,
    graphqlUrl: "https://testnet.intuition.sh/v1/graphql",
    graphqlWsUrl: "wss://testnet.intuition.sh/v1/graphql",
    multivault: "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91",
    explorerUrl: "https://testnet.explorer.intuition.systems",
    currencySymbol: "tTRUST",
  },
  mainnet: {
    key: "mainnet",
    chain: intuitionMainnet,
    graphqlUrl: "https://mainnet.intuition.sh/v1/graphql",
    graphqlWsUrl: "wss://mainnet.intuition.sh/v1/graphql",
    multivault: "0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e",
    explorerUrl: "https://explorer.intuition.systems",
    currencySymbol: "TRUST",
  },
};

export type NetworkKey = IntuitionNetwork["key"];

/** The network a visitor lands on: testnet, until they choose mainnet. */
export const DEFAULT_NETWORK: NetworkKey = "testnet";

/** The cookie that keeps the visitor's choice. The page reads it, so it is not HttpOnly. */
export const NETWORK_COOKIE = "intuition-network";

/** A network key from anything: the default for anything but "testnet" or "mainnet". */
export const toNetworkKey = (value: unknown): NetworkKey =>
  value === "mainnet" || value === "testnet" ? value : DEFAULT_NETWORK;

/** The network a `Cookie` header (or `document.cookie`) names. */
export function networkFromCookies(
  cookies: string | null | undefined,
): NetworkKey {
  for (const part of (cookies ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === NETWORK_COOKIE) return toNetworkKey(rest.join("="));
  }
  return DEFAULT_NETWORK;
}

/**
 * Where the active network comes from on the server: the request being
 * handled. The server sets it once (`network.server.ts`); without it, the
 * browser's cookie, then the default.
 */
let serverResolver: (() => NetworkKey | undefined) | null = null;

export function setNetworkResolver(resolve: () => NetworkKey | undefined) {
  serverResolver = resolve;
}

// the browser keeps the network the page loaded with: changing it reloads the page
let browserNetwork: NetworkKey | null = null;

/** The network this request, or this page, talks to. */
export function activeNetworkKey(): NetworkKey {
  const fromRequest = serverResolver?.();
  if (fromRequest) return fromRequest;
  if (typeof document !== "undefined") {
    browserNetwork ??= networkFromCookies(document.cookie);
    return browserNetwork;
  }
  return DEFAULT_NETWORK;
}

const active = () => INTUITION_NETWORKS[activeNetworkKey()];

/** The network the visitor can switch to. */
export const otherNetwork = (): IntuitionNetwork =>
  INTUITION_NETWORKS[activeNetworkKey() === "mainnet" ? "testnet" : "mainnet"];

/**
 * The Intuition network in use, read each time a field is read: on the
 * server, the one the request's visitor chose; in the browser, the page's.
 * Keep the fields, not the object: a copy would freeze one network.
 */
export const INTUITION: IntuitionNetwork = {
  get key() {
    return active().key;
  },
  get chain() {
    return active().chain;
  },
  get graphqlUrl() {
    return active().graphqlUrl;
  },
  get graphqlWsUrl() {
    return active().graphqlWsUrl;
  },
  get multivault() {
    return active().multivault;
  },
  get explorerUrl() {
    return active().explorerUrl;
  },
  get currencySymbol() {
    return active().currencySymbol;
  },
};

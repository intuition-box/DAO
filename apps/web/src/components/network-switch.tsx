import {
  INTUITION,
  NETWORK_COOKIE,
  toNetworkKey,
  type NetworkKey,
} from "@intuition-box/core/intuition/network";
import { Alert, AlertDescription, AlertTitle } from "@waveso/ui/alert";
import { ToggleGroup, ToggleGroupItem } from "@waveso/ui/toggle-group";

const NETWORKS: { value: NetworkKey; label: string }[] = [
  { value: "testnet", label: "Testnet" },
  { value: "mainnet", label: "Mainnet" },
];

/** A year: the choice lasts until the visitor changes it. */
const ONE_YEAR_S = 365 * 24 * 60 * 60;

/**
 * Keeps the visitor's network and reloads the page on it: every cache and
 * client in the page starts again there, so nothing mixes the two networks.
 */
function chooseNetwork(next: NetworkKey) {
  document.cookie = `${NETWORK_COOKIE}=${next}; path=/; max-age=${ONE_YEAR_S}; samesite=lax`;
  window.location.reload();
}

/**
 * Testnet or mainnet, in the top bar. Testnet is the default: mainnet takes
 * real TRUST, and the page warns about it (`MainnetWarning`).
 */
export function NetworkSwitch() {
  return (
    <ToggleGroup
      aria-label="Intuition network"
      size="sm"
      value={[INTUITION.key]}
      // pressing the current network again would leave none: it stays on
      onValueChange={([next]) => {
        if (next && next !== INTUITION.key) chooseNetwork(toNetworkKey(next));
      }}
    >
      {NETWORKS.map((network) => (
        <ToggleGroupItem
          key={network.value}
          value={network.value}
          className={
            network.value === "mainnet"
              ? "data-[pressed]:bg-warning/15 data-[pressed]:text-warning"
              : undefined
          }
        >
          {network.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** On mainnet, every page says the app is not ready for a main wallet. */
export function MainnetWarning() {
  if (INTUITION.key !== "mainnet") return null;
  return (
    <Alert variant="warning" className="mt-4 border-warning/40 bg-warning/10">
      <AlertTitle className="text-warning">
        You are on Intuition mainnet
      </AlertTitle>
      <AlertDescription>
        This is still a work in progress and under review. Don’t use it on
        mainnet for your main wallet yet. Only do that if you fully understand
        how Intuition Box DAO delegation works under the hood.
      </AlertDescription>
    </Alert>
  );
}

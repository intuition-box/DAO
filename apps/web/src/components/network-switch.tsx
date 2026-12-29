import {
  INTUITION,
  NETWORK_COOKIE,
  otherNetwork,
  toNetworkKey,
  type NetworkKey,
} from "@intuition-box/core/intuition/network";
import { Alert, AlertDescription, AlertTitle } from "@waveso/ui/alert";
import { Button } from "@waveso/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@waveso/ui/toggle-group";

const NETWORKS: { value: NetworkKey; label: string }[] = [
  { value: "testnet", label: "Testnet" },
  { value: "mainnet", label: "Mainnet" },
];

/** A year: the choice lasts until the visitor changes it. */
const ONE_YEAR_S = 365 * 24 * 60 * 60;

/**
 * Keeps the visitor's choice and loads the page on that network. Every cache
 * and client starts again there, so nothing mixes the two networks.
 */
function chooseNetwork(next: NetworkKey, href?: string) {
  document.cookie = `${NETWORK_COOKIE}=${next}; path=/; max-age=${ONE_YEAR_S}; samesite=lax`;
  if (href) window.location.assign(href);
  else window.location.reload();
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

/** What the other network has and this one doesn't. */
export interface Elsewhere {
  title: string;
  /** For a quest that runs now, when it closes: "Dec 27, 23:59 UTC". */
  liveUntil?: string;
}

export interface OnOtherNetworkProps extends Elsewhere {
  /** Where to go there, if not the page the visitor is on. */
  href?: string;
}

/** Offers what the other network has. The visitor still chooses (ADR 0185). */
export function OnOtherNetwork({
  title,
  liveUntil,
  href,
}: OnOtherNetworkProps) {
  const { key } = otherNetwork();
  const label = NETWORKS.find(({ value }) => value === key)?.label;
  return (
    <>
      <p className="wrap-anywhere">
        “{title}” is{" "}
        {liveUntil ? `live on ${label} until ${liveUntil}` : `on ${label}`}.
      </p>
      <Button className="mt-4" onClick={() => chooseNetwork(key, href)}>
        Open it on {label}
      </Button>
    </>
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

import { useEffect } from "react";

import type { RelayChanges } from "@intuition-box/core/delegation/relay-plan";
import {
  useMutation,
  useMutationState,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { Hex } from "viem";

import { txErrorMessage } from "@/components/use-tx-action";
import { useAuth } from "@/lib/use-auth";

import { DELEGATION_KEY } from "./use-delegation-env";

const PASS_ON = "pass-on";

/** How often the graph is asked again for the relays it doesn't show yet. */
const LATE_LOOK_MS = 15_000;

/** What a plan signs and revokes, to tell the next one from it. */
const planKey = ({ sign, revoke }: RelayChanges): string =>
  [
    ...sign.map(({ delegate, cap }) => `${delegate}:${cap}`),
    ...revoke.map(({ hash }) => hash),
  ].join(" ");

/**
 * Passing a carried voice on, and how it goes. The query client keeps it, since
 * the voice's line may leave the page while its relays are signed, to a search,
 * a fold or another tab. Offered again there, they would be signed twice. So
 * would they after it worked, for as long as the graph doesn't show them.
 */
export function usePassOn(
  hash: Hex,
  plan: RelayChanges | null,
  passOn: (hash: Hex) => Promise<void>,
) {
  const { authenticated, login } = useAuth();
  const queryClient = useQueryClient();
  const mutationKey = [PASS_ON, hash];
  const { mutate } = useMutation({
    mutationKey,
    // what it was planned for is kept with it
    mutationFn: (_plan: string) => passOn(hash),
    // without a connection it fails at once, and doesn't sign later by itself
    networkMode: "always",
    gcTime: Infinity,
    onError: (error) => console.error(error),
  });
  const last = useMutationState({
    filters: { mutationKey },
    select: ({ state }) => state,
  }).at(-1);
  const asked = plan ? planKey(plan) : "";
  const isPassedOn = last?.status === "success" && last.variables === asked;

  useEffect(() => {
    if (!isPassedOn) return;
    const look = setInterval(
      () => void queryClient.invalidateQueries({ queryKey: DELEGATION_KEY }),
      LATE_LOOK_MS,
    );
    return () => clearInterval(look);
  }, [isPassedOn, queryClient]);

  const start = () => {
    if (!authenticated) return login();
    // read there and not from `last`, which a second press may come before
    if (queryClient.isMutating({ mutationKey }) === 0) mutate(asked);
  };

  return {
    start,
    isBusy: last?.status === "pending",
    /** It worked, and the graph doesn't show it yet. */
    isPassedOn,
    /** Why the last try failed, in a sentence. */
    error: last?.status === "error" ? txErrorMessage(last.error) : null,
  };
}

/** Forgets the tries that failed: one who comes back has put right what stopped them, a key topped up for one. */
export function forgetFailedPassOns(queryClient: QueryClient) {
  const tries = queryClient.getMutationCache();
  for (const failed of tries.findAll({
    mutationKey: [PASS_ON],
    status: "error",
  }))
    tries.remove(failed);
}

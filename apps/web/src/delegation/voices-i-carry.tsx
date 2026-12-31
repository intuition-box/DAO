import { Fragment, useEffect } from "react";

import type { CarriedVoice } from "@intuition-box/core/delegation/carried-voices";
import {
  relayCost,
  skippedLine,
  type RelayChanges,
} from "@intuition-box/core/delegation/relay-plan";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@waveso/ui/button";
import type { Address, Hex } from "viem";
import { z } from "zod";

import { shortAddress } from "@/components/account";
import { fmtTrust } from "@/components/amount";
import { TxError } from "@/components/forms";
import { PersonLink } from "@/components/person-link";
import { useView } from "@/components/use-view";
import { View, ViewNote } from "@/components/view";
import { groupBy, isFoundIn } from "@/components/view-groups";
import { LineLink, ViewLine } from "@/components/view-line";
import { viewAddress } from "@/components/view-state";
import { PageOf } from "@/dao/page-of";
import { useAuth } from "@/lib/use-auth";
import { usePeople } from "@/members/use-people";

import { endDayIfSignedNow } from "./delegation-view";
import type { useCarriedVoices } from "./use-carried-voices";
import { forgetFailedPassOns, usePassOn } from "./use-pass-on";

/** Its search alone is in the address: there is nothing else to pick. */
const VOICES_VIEW = viewAddress(null, z.object({}));

/**
 * "Pass on to my delegates" on a voice not yet passed on to the wallet's
 * current delegates (ADR 0017): this browser's key signs one relay per
 * missing delegate and revokes the outdated ones, no wallet popup to sign. Nothing
 * without a delegate or once every delegate has its relay; a relay that
 * would loop back or whose cap rounds to zero is skipped, and the row says why (ADR 0018).
 */
function PassOn({
  voice: { hash, owner },
  plan,
  publisher,
  passOn,
}: {
  voice: Pick<CarriedVoice, "hash" | "owner">;
  plan: RelayChanges | null;
} & Pick<VoicesICarryProps, "publisher" | "passOn">) {
  const { isBusy, isPassedOn, error, start } = usePassOn(hash, plan, passOn);
  if (!plan) return null;
  if (plan.skipped.length > 0) {
    return (
      <p className="text-xs text-warning">
        {skippedLine(plan.skipped[0], shortAddress)}
      </p>
    );
  }
  if (plan.sign.length === 0) return null;
  if (isPassedOn)
    return (
      <p role="status" className="text-xs text-subtle">
        Passed on. The graph shows it in a moment.
      </p>
    );
  const { transactions } = relayCost(plan, { publisher });
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="outline"
        size="xs"
        disabled={isBusy}
        onClick={start}
        aria-label={
          isBusy ? undefined : `Pass on to my delegates: ${owner}’s voice`
        }
      >
        {isBusy ? "Passing on…" : "Pass on to my delegates"}
      </Button>
      <span className="text-xs text-subtle">
        At your current shares, this browser’s key signs{" "}
        <span className="font-mono tabular-nums">{plan.sign.length}</span>{" "}
        {plan.sign.length === 1 ? "relay" : "relays"}
        {plan.revoke.length > 0 &&
          ` and revokes ${plan.revoke.length} outdated ${plan.revoke.length === 1 ? "one" : "ones"} first`}
        {transactions > 0 ? (
          <>
            , then your wallet sends up to{" "}
            <span className="font-mono tabular-nums">{transactions}</span>{" "}
            {transactions === 1 ? "transaction" : "transactions"} to publish
            them
          </>
        ) : (
          ", and the Quest publisher shares them"
        )}
        . Until then you cast it yourself.{" "}
        <span className="text-muted">
          {plan.sign.length === 1 ? "The relay" : "Each relay"} ends on{" "}
          {endDayIfSignedNow()}, or sooner if the voice it passes on ends first.
        </span>
      </span>
      {error && <TxError message={error} />}
    </div>
  );
}

/** Everyone a voice came through, its owner first. The wallet that carries it ends the chain. */
const peopleIn = ({ chain }: CarriedVoice) => chain.slice(0, -1);

/** The voices under whoever handed them to the wallet, their own before the ones they pass on. */
const byGiver = (
  voices: readonly CarriedVoice[],
  nameOf: (address: Address) => string,
) =>
  groupBy(
    voices.map((voice) => ({ ...voice, id: voice.hash })),
    ({ chain, owner }) => {
      // its owner first, its carriers in order, the wallet last
      const giver = chain.at(-2) ?? owner;
      return { id: giver.toLowerCase(), label: nameOf(giver), giver };
    },
  ).map((group) => ({
    ...group,
    items: [
      ...group.items.filter(({ chain }) => chain.length <= 2),
      ...group.items.filter(({ chain }) => chain.length > 2),
    ],
  }));

export interface VoicesICarryProps {
  hook: ReturnType<typeof useCarriedVoices>;
  domainLabel: (id: Hex) => string;
  /** The relays passing a voice on would sign, null without a delegate (`useMyDelegations`). */
  passOnPlan: (hash: Hex) => RelayChanges | null;
  passOn: (hash: Hex) => Promise<void>;
  /** A Quest publisher shares the new relays: passing on asks the wallet for no transaction (ADR 0027). */
  publisher: boolean;
}

/**
 * "Voices I carry" (spec/plan/profile.md "Decided" 6 and 8), in the app's
 * view (ADR 0180): the delegations and relays the wallet received, under
 * whoever handed them over, with what each covers, its cap per quest and the
 * budget left. It is how a delegate knows it has voices to cast in the
 * delegation window. Receiving needs no signature; a voice not yet passed on
 * to the wallet's delegates offers to pass it on (ADR 0017).
 */
export function VoicesICarry({
  hook: { data, error },
  domainLabel,
  passOnPlan,
  passOn,
  publisher,
}: VoicesICarryProps) {
  const queryClient = useQueryClient();
  useEffect(() => () => forgetFailedPassOns(queryClient), [queryClient]);
  const { q, search } = useView(VOICES_VIEW);
  const { user } = useAuth();
  const voices = data?.kind === "found" ? data.voices : [];
  const people = usePeople([...new Set(voices.flatMap(peopleIn))]);
  const nameOf = (address: Address) => people.of(address).name;
  const isSearch = q.trim() !== "";
  const found = isSearch
    ? voices.filter((voice) =>
        isFoundIn(
          peopleIn(voice)
            .flatMap((a) => [a, nameOf(a)])
            .join(" "),
          q,
        ),
      )
    : voices;
  if (error)
    return (
      <ViewNote isAlert title="The voices you carry couldn’t be read">
        Check your connection and refresh the page.
      </ViewNote>
    );
  return (
    <View
      noun="voices"
      isSection
      bar={!data || voices.length > 0 ? { q, onSearch: search } : undefined}
      items={voices.map((voice) => ({ ...voice, id: voice.hash }))}
      groups={byGiver(found, nameOf).map(({ giver, ...group }) => ({
        ...group,
        icon: (
          <AccountAvatar
            address={giver}
            size="inline"
            member={people.of(giver).member}
          />
        ),
      }))}
      // a search by a name waits for the names
      isLoading={!data || (isSearch && people.isNaming)}
      empty={
        <ViewNote title="No voice yet">
          When someone lends you theirs, it shows here, and you cast it on each
          quest while delegates vote, from the quest’s start + 3 days to its end
          − 1 day.
        </ViewNote>
      }
      narrowed={
        isSearch
          ? {
              title: "Nothing matches",
              hint: "Try other words, a name or an address.",
              onClear: () => search(""),
            }
          : undefined
      }
      page={({ owner }) => ({
        href: `/members/${owner}`,
        title: nameOf(owner),
      })}
      peek={({ owner }) => (
        <PageOf kind="person" id={owner} userAddress={user?.wallet.address} />
      )}
    >
      {(voice) => {
        const { hash, owner, chain, domainId, cap, budget } = voice;
        // from the first one its owner gave it to, to whoever handed it over
        const passers = chain.slice(1, -1);
        return (
          <ViewLine
            id={hash}
            opens={{ href: `/members/${owner}`, title: nameOf(owner) }}
            media={
              <AccountAvatar
                address={owner}
                size="xs"
                member={people.of(owner).member}
              />
            }
            end={
              <>
                <span>{domainLabel(domainId)}</span>
                <span className="tabular-nums">
                  Up to {fmtTrust(cap)} a quest
                </span>
                <span
                  className={`tabular-nums ${budget === 0n ? "text-warning" : ""}`}
                >
                  {fmtTrust(budget)} left
                </span>
              </>
            }
            foot={
              <PassOn
                voice={voice}
                plan={passOnPlan(hash)}
                publisher={publisher}
                passOn={passOn}
              />
            }
          >
            <LineLink>
              <span className={people.named(owner) ? undefined : "font-mono"}>
                {nameOf(owner)}
              </span>
            </LineLink>
            {passers.length === 0
              ? " gave you their voice"
              : "’s voice, passed on by "}
            {passers.map((address, i) => (
              <Fragment key={address}>
                {i > 0 && ", then "}
                <PersonLink
                  address={address}
                  name={nameOf(address)}
                  hasFace={false}
                />
              </Fragment>
            ))}
          </ViewLine>
        );
      }}
    </View>
  );
}

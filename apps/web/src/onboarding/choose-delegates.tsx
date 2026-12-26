import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import {
  NO_FILTERS,
  byTrust,
  filterCount,
  filterOptions,
  passesFilters,
} from "@intuition-box/core/delegation/delegate-filters";
import {
  RECOMMENDED_DELEGATES,
  choiceAdvice,
  equalShareText,
  toggleDelegate,
} from "@intuition-box/core/delegation/onboarding-choice";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { Alert, AlertDescription } from "@waveso/ui/alert";
import { Button } from "@waveso/ui/button";
import { LayoutGrid, List, Users } from "lucide-react";
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";

import { accountName, shortAddress } from "@/components/account";
import { AccountPicker } from "@/components/account-picker";
import { ItemCard } from "@/components/item-card";
import { ItemRow } from "@/components/item-row";
import { useView } from "@/components/use-view";
import { View, ViewNote } from "@/components/view";
import { viewChoice } from "@/components/view-choice";
import { isFoundIn } from "@/components/view-groups";
import { isSame } from "@/components/view-items";
import { viewAddress } from "@/components/view-state";
import { LoadedNote } from "@/delegation/loaded-note";
import { RELATION_ORDER } from "@/delegation/relations";
import { shownFaces } from "@/delegation/shown-faces";
import {
  useDelegateCandidates,
  type DelegateCandidate,
} from "@/delegation/use-delegate-candidates";
import { useDelegateReputation } from "@/delegation/use-delegate-reputation";
import { useMore } from "@/lib/use-more";
import { PersonPage } from "@/members/person-page";
import { PersonSummary } from "@/members/person-summary";
import { useAccountNames } from "@/members/use-account-names";

import { CandidateProperties } from "./candidate-properties";
import { DelegateFilters } from "./delegate-filters";
import { useDelegateFilters } from "./use-delegate-filters";

const LAYOUTS = [
  { value: "cards", label: "Cards", icon: LayoutGrid },
  { value: "list", label: "List", icon: List },
] as const;

const PICKER_VIEW = viewAddress(
  null,
  z.object({ layout: z.enum(["cards", "list"]).catch("cards") }),
);

/** How many people are listed at first, and added as the end of the list comes near. */
const PAGE = 24;
/** Accounts whose reputation is read: the whole list, as long as it stays near Atlas's size. */
const READ_LIMIT = 400;
const { min: MIN, max: MAX } = RECOMMENDED_DELEGATES;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Where the count stands against the recommendation, in one line. */
function adviceLine(count: number): string {
  const advice = choiceAdvice(count);
  if (advice === "none")
    return `Pick ${MIN} to ${MAX} people. Your voice is split equally between them to start.`;
  if (advice === "few")
    return `${MIN - count} more to reach the recommended ${MIN}. With few delegates, one who stays silent costs you a large part of your voice.`;
  if (advice === "many")
    return `More than ${MAX}: each share gets small, and a share under the minimum deposit is not cast.`;
  return `Each starts with ${equalShareText(count)} of your voice. You set the exact shares next.`;
}

/** Ten slots, filled as delegates are chosen; the recommended range is marked under them. */
function ChoiceMeter({ count }: { count: number }) {
  return (
    <div aria-hidden className="w-full max-w-md">
      <div className="flex gap-1">
        {Array.from({ length: MAX }, (_, i) => (
          <span
            key={i}
            className={`h-2 flex-1 rounded-full motion-color ${i < count ? (count > MAX ? "bg-warning" : "bg-primary") : "bg-secondary"}`}
          />
        ))}
      </div>
      <div className="mt-1.5 flex gap-1 text-xs text-subtle">
        <span style={{ flexGrow: MIN - 1, flexBasis: 0 }} />
        <span
          style={{ flexGrow: MAX - MIN + 1, flexBasis: 0 }}
          className="border-t border-line pt-1 text-center"
        >
          recommended
        </span>
      </div>
    </div>
  );
}

/**
 * The onboarding's choice of delegates (user, 2026-12-08): the people of
 * Atlas, members and the accounts that voted, the ones the most people trust
 * first, in the app's view (ADR 0180). Each says what the graph knows of
 * them, and a peek shows their page, so nothing is lost. The search takes a
 * whole address too, to add someone who isn't listed. Beside it are filters on
 * Atlas's social proof, skills and tools. Choosing signs nothing; the set is
 * handed to "My delegates", split in equal parts.
 */
export function ChooseDelegates({
  chosen: kept,
  onChange,
  wallet,
  onContinue,
  onBack,
}: {
  chosen: Address[];
  onChange: (chosen: Address[]) => void;
  wallet?: Address;
  onContinue: () => void;
  onBack: () => void;
}) {
  const {
    candidates,
    memberCount,
    hasVotes,
    isLoading,
    membersError,
    votesError,
  } = useDelegateCandidates(wallet);
  const self = wallet ? getAddress(wallet) : null;
  // whom one chose before connecting may be the wallet itself
  const chosen = useMemo(() => kept.filter((a) => a !== self), [kept, self]);
  const [params] = useSearchParams();
  const { view, change, q, search } = useView(PICKER_VIEW);
  const [typed, setTyped] = useState("");
  const members = useMemo(
    () => new Set(candidates.filter((c) => c.member).map((c) => c.account)),
    [candidates],
  );
  const isMember = useMemo(
    () => (a: string) => isAddress(a) && members.has(getAddress(a)),
    [members],
  );

  // chosen through the search and not among the suggestions: listed first, so they can be taken out
  const listed = useMemo(
    () => new Set(candidates.map((c) => c.account)),
    [candidates],
  );
  const extras = useMemo(
    () => chosen.filter((a) => !listed.has(a)),
    [chosen, listed],
  );
  const shown = useMemo(
    (): DelegateCandidate[] => [
      ...extras.map((account) => ({
        account,
        label: null,
        quests: hasVotes ? 0 : undefined,
        member: false,
        attestations: 0,
      })),
      ...candidates,
    ],
    [extras, candidates, hasVotes],
  );
  const names = useAccountNames(shown.map((c) => c.account));
  const nameOf = (c: { account: Address; label: string | null }) =>
    accountName(c.label) ?? names.nameOf(c.account);

  // every account listed is read at once, so that the filters cover the whole list
  const read = useMemo(
    () => shown.slice(0, READ_LIMIT).map((c) => c.account),
    [shown],
  );
  const reputation = useDelegateReputation({ delegates: read, isMember });
  const atlasOf = (a: Address) => reputation.of(a).atlas;
  const options = filterOptions(shown.map((c) => atlasOf(c.account)));

  const [filters, setFilters] = useDelegateFilters();
  const asked = q.trim();
  const isNarrowed = asked !== "" || filterCount(filters) > 0;
  // the most trusted first; an account chosen from outside the list stays on top
  const ranked = [
    ...shown.slice(0, extras.length),
    ...byTrust(shown.slice(extras.length), (c) => atlasOf(c.account)),
  ];
  const matching = ranked.filter(
    (c) =>
      (!asked || isFoundIn(`${nameOf(c)} ${c.account}`, asked)) &&
      passesFilters(atlasOf(c.account), filters),
  );
  const isCards = view.layout === "cards";
  // as far as whom the peek shows and the one after, for its arrows to go on from there
  const peeked = matching.findIndex((c) =>
    isSame(c.account, params.get("peek") ?? ""),
  );
  const {
    shown: listedCount,
    end,
    restart,
  } = useMore(matching.length, PAGE, peeked === -1 ? 0 : peeked + 2);
  // with nothing narrowing the list, the chosen stay listed however far they are
  const listedNow = matching.filter(
    (c, i) => i < listedCount || (!isNarrowed && chosen.includes(c.account)),
  );
  // only the faces shown on the cards are read: the first relation's first few
  const faceAccounts = isCards
    ? listedNow.flatMap((c) => {
        const atlas = atlasOf(c.account);
        const first = atlas
          ? RELATION_ORDER.find((r) => atlas[r].accounts.length > 0)
          : undefined;
        return first && atlas ? shownFaces(atlas[first]) : [];
      })
    : [];
  const faces = useAccountNames(faceAccounts);
  const imageOf = (address: string) =>
    names.imageOf(address) ?? faces.imageOf(address);

  const count = chosen.length;
  const advice = choiceAdvice(count);
  const typedSelf =
    isAddress(typed.trim()) && getAddress(typed.trim()) === self;
  // a whole address typed in the search: one that is not listed can be added as it is
  const askedAddress = isAddress(asked) ? getAddress(asked) : null;
  const askedSelf = !!askedAddress && askedAddress === self;
  const canAdd =
    !!askedAddress &&
    !askedSelf &&
    !shown.some((c) => c.account === askedAddress);

  const onPick = (value: string) => {
    const address = isAddress(value.trim()) ? getAddress(value.trim()) : null;
    if (!address || address === self) return setTyped(value);
    if (!chosen.includes(address)) onChange([...chosen, address]);
    setTyped("");
    search("");
  };
  /** The list has nobody yet, and no one is asked for by their address. */
  const isReading = isLoading && shown.length === 0 && !askedAddress;
  const matches = `${matching.length} of ${shown.length}`;
  /** What nobody could say of the people listed. */
  const unread = [membersError && "is a member", votesError && "voted"].filter(
    (what) => what !== null,
  );
  const handleClear = () => {
    search("");
    setFilters(NO_FILTERS);
  };

  return (
    <section aria-labelledby="choose-title">
      <div className="flex flex-col gap-6 @4xl:flex-row @4xl:items-start @4xl:justify-between @4xl:gap-10">
        <div className="min-w-0">
          <h2
            id="choose-title"
            className="text-2xl font-semibold tracking-tight text-contrast sm:text-3xl"
          >
            Choose your delegates
          </h2>
          <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
            They stake small amounts for you on every quest: beside your own
            vote when you cast one, as your whole vote when you don’t. Nothing
            is signed here, and you can change the list at any time.
          </p>
        </div>
        <div className="w-full shrink-0 @4xl:w-104">
          <ChoiceMeter count={count} />
          <p
            role="status"
            aria-label="Your choice"
            className={`mt-2 text-sm ${advice === "many" ? "text-warning" : "text-muted"}`}
          >
            <span className="font-mono text-contrast tabular-nums">
              {count}
            </span>{" "}
            chosen. {adviceLine(count)}
          </p>
          <div className="mt-3 flex items-center gap-3">
            <Button variant="outline" onClick={onBack}>
              How it works
            </Button>
            <Button disabled={count === 0} onClick={onContinue}>
              {count === 0
                ? "Choose at least one"
                : `Continue with ${plural(count, "delegate", "delegates")}`}
            </Button>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-6 @3xl:grid-cols-[15rem_minmax(0,1fr)]">
        <DelegateFilters
          options={options}
          value={filters}
          onChange={(next, isMoving) => {
            setFilters(next, isMoving);
            restart();
          }}
          loading={reputation.isLoading}
        />
        {/* the list goes two-up by its own width, beside the filters */}
        <div className="@container min-w-0">
          {unread.length > 0 && shown.length > 0 && (
            <Alert role="alert" variant="warning" className="mb-4">
              <AlertDescription>
                Who {unread.join(" and who ")} couldn’t be read. Refresh the
                page to try again.
              </AlertDescription>
            </Alert>
          )}
          {/* how many are left, for who doesn't see them go */}
          <p aria-live="polite" className="sr-only">
            {isNarrowed && !isReading && matches}
          </p>
          <View
            noun="people"
            isSection
            bar={{
              q,
              placeholder: "Search by name or address…",
              onSearch: (words) => {
                search(words);
                restart();
              },
              display: {
                layout: viewChoice({
                  label: "Layout",
                  value: view.layout,
                  options: LAYOUTS,
                  onPick: (layout) => change({ layout }),
                }),
              },
            }}
            items={ranked.map((c) => ({ id: c.account }))}
            groups={[
              {
                id: "people",
                label: "People",
                icon: (
                  <Users aria-hidden className="size-4 shrink-0 text-muted" />
                ),
                items: listedNow.map((c) => ({ ...c, id: c.account })),
                all: matching.map((c) => c.account),
                summary: isNarrowed && matches,
              },
            ]}
            layout={view.layout}
            isLoading={isReading}
            empty={
              askedSelf ? (
                <ViewNote title="That is your own wallet">
                  <p role="alert">Your own vote is already yours.</p>
                </ViewNote>
              ) : canAdd && askedAddress ? (
                // while the list is read, nobody knows whether they are on it
                <ViewNote
                  title={isLoading ? "Someone by address" : "Not on the list"}
                >
                  <p className="font-mono wrap-anywhere">{askedAddress}</p>
                  <Button
                    className="mt-4"
                    onClick={() => {
                      onChange([...chosen, askedAddress]);
                      search("");
                    }}
                  >
                    Add as a delegate
                  </Button>
                </ViewNote>
              ) : unread.length > 0 && shown.length === 0 ? (
                <ViewNote isAlert title="The suggestions couldn’t be read">
                  Paste an address in the search to add someone.
                </ViewNote>
              ) : (
                <ViewNote
                  title={isNarrowed ? "Nobody here matches" : "Nobody yet"}
                >
                  <p>Search every Intuition account by name.</p>
                  <div className="mx-auto mt-3 max-w-md text-start">
                    <AccountPicker
                      id="onboarding-search"
                      value={typed}
                      onChange={onPick}
                      statusOf={(a) => (isMember(a) ? "member" : undefined)}
                      membersFirst
                      invalid={typedSelf}
                    />
                    {typedSelf && (
                      <p role="alert" className="mt-1.5 text-xs text-danger">
                        That is your own wallet: your own vote is already yours.
                      </p>
                    )}
                  </div>
                  {isNarrowed && (
                    <Button
                      variant="outline"
                      className="mt-4"
                      onClick={handleClear}
                    >
                      Clear the filters
                    </Button>
                  )}
                </ViewNote>
              )
            }
            page={({ id }) => {
              const listed = shown.find((c) => c.account === id);
              return (
                listed && { href: `/members/${id}`, title: nameOf(listed) }
              );
            }}
            peek={({ id: account }) => {
              return (
                <div className="space-y-4">
                  <LoadedNote
                    carried={reputation.of(account).carried}
                    memberCount={memberCount}
                    isChoosing
                  />
                  <PersonPage address={account} userAddress={wallet} />
                </div>
              );
            }}
          >
            {({ id }) => {
              const candidate = shown.find((c) => c.account === id);
              if (!candidate) return null;
              const { account, member, quests } = candidate;
              const name = nameOf(candidate);
              const isAddressOnly = name === shortAddress(account);
              const isPicked = chosen.includes(account);
              const person = { quests, reputation: reputation.of(account) };
              const content = {
                item: {
                  id: account,
                  title: name,
                  isTitleData: isAddressOnly,
                  tag: member ? "Member" : undefined,
                },
                pick: {
                  isPicked,
                  onPick: () => onChange(toggleDelegate(chosen, account)),
                },
                media: (
                  <AccountAvatar
                    address={account}
                    image={names.imageOf(account)}
                    size={isCards ? "default" : "xs"}
                    member={member}
                  />
                ),
                children: (
                  <CandidateProperties
                    person={person}
                    memberCount={memberCount}
                    share={isPicked ? equalShareText(count) : undefined}
                    isReading={isLoading || reputation.isLoading}
                    isSummed={isCards}
                  />
                ),
              };
              return isCards ? (
                <ItemCard
                  {...content}
                  subtitle={isAddressOnly ? undefined : shortAddress(account)}
                  body={
                    <PersonSummary
                      reputation={person.reputation}
                      isLoading={reputation.isLoading}
                      imageOf={imageOf}
                    />
                  }
                />
              ) : (
                <ItemRow {...content} />
              );
            }}
          </View>
          {listedCount < matching.length && (
            <div ref={end} aria-hidden className="h-24" />
          )}
        </div>
      </div>
    </section>
  );
}

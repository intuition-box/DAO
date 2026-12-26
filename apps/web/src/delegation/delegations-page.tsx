import { Link, useSearchParams } from "react-router";

import {
  linksFor,
  shareOf,
} from "@intuition-box/core/delegation/delegation-graph";
import type { DelegationLink } from "@intuition-box/core/delegation/published-delegations";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { LayoutGrid, List, Waypoints } from "lucide-react";
import { getAddress, isAddress } from "viem";

import { accountName, shortAddress } from "@/components/account";
import { ItemCard } from "@/components/item-card";
import { ItemRow } from "@/components/item-row";
import { PageHeader } from "@/components/page-header";
import { useView } from "@/components/use-view";
import { View, ViewNote } from "@/components/view";
import { viewChoice } from "@/components/view-choice";
import { isFoundIn } from "@/components/view-groups";
import { PageOf } from "@/dao/page-of";
import { pageHref } from "@/dao/page-ref";
import { useAuth } from "@/lib/use-auth";
import { useMembershipClaims } from "@/members/members";
import { useAccountNames } from "@/members/use-account-names";
import { useQuestMembers } from "@/quests/standings";
import { useQuests } from "@/quests/use-quests";

import { DelegationGraph } from "./delegation-graph";
import { DelegationProperties } from "./delegation-properties";
import {
  byGiver,
  DELEGATION_VIEW,
  questOptions,
  wordsOf,
} from "./delegation-view";
import { useDelegationGraph } from "./use-delegation-graph";

const LAYOUTS = [
  { value: "list", label: "List", icon: List },
  { value: "cards", label: "Cards", icon: LayoutGrid },
  { value: "graph", label: "Graph", icon: Waypoints },
] as const;

const NONE: readonly DelegationLink[] = [];

/** Everyone a delegation names. */
const peopleIn = ({ from, to, owner }: DelegationLink) => [from, to, owner];

/** The names of the members, and of every wallet of a delegation, who need not be one. */
function useNames(links: readonly DelegationLink[]) {
  const claims = useMembershipClaims();
  const accounts = useAccountNames(links.flatMap(peopleIn));
  const labels = new Map<string, string | null>();
  for (const { subject } of claims.data?.triples ?? [])
    if (subject?.data && isAddress(subject.data))
      labels.set(getAddress(subject.data), accountName(subject.label));
  const named = (address: string) =>
    accounts.hasName(address)
      ? accounts.nameOf(address)
      : labels.get(getAddress(address));
  return {
    nameOf: (address: string) => named(address) ?? shortAddress(address),
    imageOf: accounts.imageOf,
    hasName: (address: string) => !!named(address),
    isNaming: accounts.isLoading,
  };
}

/**
 * Who hands a voice to whom, across every quest or for one of them: a list
 * under who gives, or a graph. Read from what is published on the Intuition
 * graph, without a wallet.
 */
export function DelegationsPage() {
  const { view, change, q, search } = useView(DELEGATION_VIEW);
  const [params] = useSearchParams();
  const { data, isLoading, error, deployed } = useDelegationGraph();
  const { members, isLoading: isLoadingMembers } = useQuestMembers();
  const { quests } = useQuests();
  const { user } = useAuth();
  const published = data?.kind === "found" ? data : null;
  const all = published?.links ?? NONE;
  const collectionId = published?.collectionId ?? "";
  const domainLabels = published?.domainLabels ?? {};
  const { nameOf, imageOf, hasName, isNaming } = useNames(all);
  const isMember = (address: string) => members.some((m) => m === address);

  const options = questOptions({
    quests: quests.filter(({ stage }) => stage !== "proposed"),
    links: all,
    domainLabels,
    collectionId,
  });
  // a quest no delegation is for, as in a link made by hand, reads as all of them
  const questId = options.some(({ value }) => value === view.quest)
    ? view.quest
    : null;
  const links = linksFor(all, { collectionId, questId });
  const isOneQuest = ({ domainId }: DelegationLink) =>
    !!domainId && domainId.toLowerCase() !== collectionId;
  const questOnly = links.filter(isOneQuest).length;
  const elsewhere = all.filter(isOneQuest).length - questOnly;

  const isSearch = q.trim() !== "";
  const found = isSearch
    ? links.filter((link) => isFoundIn(wordsOf(link, nameOf), q))
    : links;
  const isGraph = view.layout === "graph";
  const isCards = view.layout === "cards";
  const otherLayout = DELEGATION_VIEW.write(params, {
    layout: isGraph ? "list" : "graph",
  });

  return (
    <div className="w-full py-6">
      <PageHeader title="Delegations">
        Who hands their voice to whom. Anyone can give a part of their vote to
        others, and a delegate can pass a voice on. Every member still counts
        once on a quest, and can cast their own vote at any time.{" "}
        {deployed && (
          <Link to={`?${otherLayout}`} replace preventScrollReset>
            {isGraph ? "See them as a list" : "See them as a graph"}
          </Link>
        )}
      </PageHeader>

      <div className="mt-6">
        {!deployed ? (
          <ViewNote title="No delegation on this network">
            Delegation isn’t deployed here yet.
          </ViewNote>
        ) : error ? (
          <ViewNote isAlert title="The delegations couldn’t be read">
            Check your connection and refresh the page.
          </ViewNote>
        ) : (
          <View
            noun="delegations"
            bar={
              isLoading || all.length > 0
                ? {
                    q,
                    onSearch: search,
                    filter: viewChoice({
                      label: "Which quest",
                      value: questId,
                      options,
                      onPick: (quest) => change({ quest }),
                    }),
                    display: {
                      layout: viewChoice({
                        label: "Layout",
                        value: view.layout,
                        options: LAYOUTS,
                        onPick: (layout) => change({ layout }),
                      }),
                    },
                  }
                : undefined
            }
            items={all}
            groups={byGiver(found, nameOf).map(({ person, ...group }) => ({
              ...group,
              icon: (
                <AccountAvatar
                  address={person}
                  image={imageOf(person)}
                  size="inline"
                  member={isMember(person)}
                />
              ),
            }))}
            layout={isCards ? "cards" : "list"}
            drawing={
              isGraph && (
                <div className="rounded-lg border border-edge bg-surface p-5 md:p-6">
                  <DelegationGraph
                    // another quest is another drawing: drop the selection
                    key={questId ?? "all"}
                    links={links}
                    found={
                      isSearch ? new Set(found.map(({ id }) => id)) : undefined
                    }
                    members={members}
                    nameOf={nameOf}
                    domainLabels={domainLabels}
                    collectionId={collectionId}
                  />
                </div>
              )
            }
            // a search by a name waits for the names
            isLoading={isLoading || isLoadingMembers || (isSearch && isNaming)}
            empty={
              all.length === 0 ? (
                <ViewNote title="No delegation yet">
                  When someone lends a part of their vote, it shows here.
                </ViewNote>
              ) : questId ? (
                <ViewNote title="No delegation applies here">
                  None is for every quest, and none was signed for this one.
                </ViewNote>
              ) : (
                <ViewNote title="No delegation is for every quest">
                  Each was signed for one quest. Pick it above to see them.
                </ViewNote>
              )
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
            page={({ to }) => ({
              href: pageHref({ kind: "person", id: to }),
              title: nameOf(to),
            })}
            peek={({ to }) => (
              <PageOf
                kind="person"
                id={to}
                userAddress={user?.wallet.address}
              />
            )}
          >
            {(link) => {
              const shown = {
                item: {
                  id: link.id,
                  title: nameOf(link.to),
                  isTitleData: !hasName(link.to),
                  tag: link.kind === "relay" ? "Relay" : undefined,
                },
                href: pageHref({ kind: "person", id: link.to }),
                media: (
                  <AccountAvatar
                    address={link.to}
                    image={imageOf(link.to)}
                    size={isCards ? "default" : "xs"}
                    member={isMember(link.to)}
                  />
                ),
                children: (
                  <DelegationProperties
                    link={link}
                    share={shareOf(link, links)}
                    isOneQuest={isOneQuest(link)}
                    nameOf={nameOf}
                  />
                ),
              };
              return isCards ? (
                <ItemCard
                  {...shown}
                  subtitle={
                    hasName(link.to) ? shortAddress(link.to) : undefined
                  }
                />
              ) : (
                <ItemRow {...shown} />
              );
            }}
          </View>
        )}
      </div>

      {deployed && (
        <p className="mt-4 max-w-2xl text-xs text-subtle">
          {questId
            ? `What applies on this quest: the delegations for every quest${questOnly > 0 ? `, and ${questOnly} signed for this quest alone` : ". None was signed for this quest alone"}. `
            : elsewhere > 0 &&
              `${elsewhere} more ${elsewhere > 1 ? "were" : "was"} signed for one quest only: pick that quest to see ${elsewhere > 1 ? "them" : "it"}. `}
          Shown: the delegations and relays published on the Intuition graph
          that are readable, signed by their publisher and not revoked.
          Signatures and expiry are checked again when a delegate votes, so a
          link here is not a guarantee that the voice is cast.
        </p>
      )}
    </div>
  );
}

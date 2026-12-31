import { useMemo } from "react";

import {
  RELATIONS,
  type Relation,
} from "@intuition-box/core/delegation/atlas-signals";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { MEMBER_ORGS } from "@intuition-box/core/quests/constants";
import { Gem, Landmark, LayoutGrid } from "lucide-react";
import { getAddress, type Address } from "viem";

import { mostBacked, newest } from "@/components/view-items";
import { claimItems } from "@/dao/claim-view";
import { useDaoClaims } from "@/dao/dao-claims";
import { useDelegateReputation } from "@/delegation/use-delegate-reputation";
import { INTUITION_BOX_URL } from "@/lib/constants";
import { useAccountNames } from "@/members/use-account-names";
import { useQuestMembers } from "@/quests/standings";
import { useDatedQuests } from "@/quests/use-quests";

import type { Height, Scene } from "./sky-scenes";
import { useActiveAccounts, useBuiltApps } from "./use-network";

/** As many as each ring has room for, with their names. */
const NEAR = 6;
const FAR = 10;
const RUNNING = 3;
const APPS = 14;

/** How Atlas's claims say each relation, the closest first. */
const SAYS: Record<Relation, { predicate: string; closeness: number }> = {
  trust: { predicate: "trusts", closeness: 4 },
  collaborates: { predicate: "collaborates with", closeness: 3 },
  interacted: { predicate: "interacted with", closeness: 2 },
  follow: { predicate: "follows", closeness: 1 },
};

/** Someone who says something of the visitor, by the closest thing they say. */
export interface Voucher {
  address: Address;
  predicate: string;
  closeness: number;
}

/** Who vouches for someone on the graph, the closest first. */
export function useVouchers(me: Address): {
  people: Voucher[];
  trust: number;
  /** Whether both networks answered, so that `trust` can be compared with another day's. */
  isWhole: boolean;
  isLoading: boolean;
  hasError: boolean;
} {
  const { members } = useQuestMembers();
  const memberKey = members.join(",");
  const reputation = useDelegateReputation({
    delegates: useMemo(() => [me], [me]),
    isMember: (address) => memberKey.includes(getAddress(address)),
  });
  const { atlas } = reputation.of(me);
  const people = useMemo(() => {
    const byAddress = new Map<Address, Voucher>();
    for (const relation of RELATIONS) {
      const { predicate, closeness } = SAYS[relation];
      for (const address of atlas?.[relation].accounts ?? []) {
        const known = byAddress.get(address);
        byAddress.set(address, {
          address,
          predicate:
            known && known.closeness > closeness ? known.predicate : predicate,
          // someone who says several things is closer
          closeness: (known?.closeness ?? 0) + closeness,
        });
      }
    }
    return [...byAddress.values()].sort(
      (a, b) =>
        b.closeness - a.closeness ||
        Number(memberKey.includes(b.address)) -
          Number(memberKey.includes(a.address)) ||
        a.address.localeCompare(b.address),
    );
  }, [atlas, memberKey]);
  return {
    people,
    trust: atlas?.trust.accounts.length ?? 0,
    isWhole: reputation.isWhole,
    // the rest of it is who carries a voice, which takes longer and isn't needed here
    isLoading: !atlas && reputation.isLoading,
    hasError: !atlas && !reputation.isLoading,
  };
}

/** What one sees from each height, from the closest to the highest. */
export function useScenes(me: Address, height: Height): Scene[] {
  const { people, isLoading, hasError } = useVouchers(me);
  const {
    members,
    isLoading: isLoadingMembers,
    error: membersError,
  } = useQuestMembers();
  const { quests } = useDatedQuests();
  const values = useDaoClaims("value");
  const apps = useBuiltApps(APPS);
  // only who goes that high needs the stars
  const active = useActiveAccounts(height === "intuition");
  const { nameOf, imageOf } = useAccountNames([
    me,
    ...members,
    ...people.slice(0, NEAR + FAR).map(({ address }) => address),
  ]);
  const myName = nameOf(me);
  const isMember = (address: string) => members.some((m) => m === address);
  const person = (address: Address) => ({
    id: address,
    name: address === me ? "You" : nameOf(address),
    look: {
      kind: "person" as const,
      address,
      isMember: isMember(address),
      image: imageOf(address),
    },
    to: `/members/${address}`,
  });

  const topValues = claimItems(values.data?.triples ?? [])
    .sort((a, b) => mostBacked(a, b) || newest(a, b))
    .slice(0, 4);
  const running = quests
    .filter(({ stage }) => stage === "live" || stage === "upcoming")
    .slice(0, RUNNING);
  // one that opens nowhere is on the list below, not in the sky
  const built = (apps.data ?? []).flatMap(({ url, isDao, ...app }) =>
    url && !isDao ? [{ ...app, url }] : [],
  );
  const DAO = MEMBER_ORGS[0];
  // tagged on mainnet alone
  const tagged = apps.data?.find(({ isDao }) => isDao);

  return [
    {
      height: "you",
      middle: {
        name: myName,
        look: {
          kind: "person",
          address: me,
          isMember: isMember(me),
          image: imageOf(me),
        },
      },
      bodies: people.slice(0, NEAR + FAR).map(({ address, predicate }, i) => ({
        ...person(address),
        ring: i < NEAR ? 1 : 2,
        claim: [nameOf(address), predicate, myName],
      })),
      caption: isLoading
        ? "Looking for who vouches for you…"
        : hasError
          ? "Who vouches for you couldn’t be read."
          : people.length > 0
            ? `${people.length === 1 ? "1 person vouches" : `${people.length} people vouch`} for you on Intuition. The closest are nearest.`
            : "Nobody vouches for you on Intuition yet. People do it on Atlas.",
    },
    {
      height: "dao",
      middle: { name: DAO, look: { kind: "dao" } },
      from: me,
      bodies: [
        // the visitor first: one goes up through their face
        ...[...members]
          .sort((a, b) => Number(b === me) - Number(a === me))
          .slice(0, NEAR)
          .map((address) => ({
            ...person(address),
            ring: 1 as const,
            claim: [nameOf(address), "is member of", DAO] as const,
          })),
        ...(isMember(me)
          ? []
          : [
              {
                ...person(me),
                ring: 2 as const,
                note:
                  isLoadingMembers || membersError
                    ? "You"
                    : "You aren’t a member yet. Anyone can nominate you, you included.",
              },
            ]),
        ...running.map(({ id, title, stage }) => ({
          id,
          name: title,
          look: {
            kind: "item" as const,
            icon: LayoutGrid,
            isLive: stage === "live",
          },
          ring: 2 as const,
          note: `${title} ${stage === "live" ? "is on this week" : "comes next"}`,
          to: `/quests/${id}`,
        })),
        ...topValues.map(({ id, title }) => ({
          id,
          name: title,
          look: { kind: "item" as const, icon: Gem },
          ring: 2 as const,
          claim: [title, "is value of", DAO] as const,
          to: `/values/${id}`,
        })),
        {
          id: "treasury",
          name: "Treasury",
          look: { kind: "item", icon: Landmark },
          ring: 2,
          note: "What the DAO holds, in two Safes on Ethereum",
          to: "/treasury",
        },
      ],
      caption: isLoadingMembers
        ? "Looking for the members…"
        : membersError
          ? "The members couldn’t be read."
          : members.length === 0
            ? "Nobody is a member yet."
            : `${
                members.length === 1
                  ? `${isMember(me) ? "You’re the" : "The"} one member`
                  : isMember(me)
                    ? `You’re one of ${members.length} members`
                    : `The ${members.length} members`
              }, around the DAO. Further out is what they decide.`,
    },
    {
      height: "intuition",
      middle: { name: "Intuition", look: { kind: "network" } },
      from: "dao",
      bodies: [
        {
          id: "dao",
          name: DAO,
          look: { kind: "dao" },
          ring: 1,
          ...(tagged
            ? { claim: [tagged.name, "has tag", "Built on Intuition"] as const }
            : { note: "Every decision of the DAO is a claim on Intuition" }),
          href: INTUITION_BOX_URL,
        },
        ...built.slice(0, NEAR - 1 + FAR).map((app, i) => ({
          id: app.id,
          name: app.name,
          look: { kind: "app" as const, name: app.name, image: app.image },
          ring: i < NEAR - 1 ? (1 as const) : (2 as const),
          claim: [app.name, "has tag", "Built on Intuition"] as const,
          href: app.url,
        })),
      ],
      stars: active.data?.map(({ account }) => account),
      caption: [
        built.length > 0
          ? "The DAO is one of the apps built on Intuition."
          : `The DAO is on ${INTUITION.chain.name}.`,
        active.data?.length &&
          "Each dot is someone who staked there this week.",
      ]
        .filter(Boolean)
        .join(" "),
    },
  ];
}

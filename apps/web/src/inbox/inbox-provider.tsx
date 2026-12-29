import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router";

import { inboxOf, type GivenVoice } from "@intuition-box/core/dao/inbox";
import { readInbox } from "@intuition-box/core/dao/inbox-reads";
import type { CarriedVoice } from "@intuition-box/core/delegation/carried-voices";
import { INTUITION } from "@intuition-box/core/intuition/network";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAddress, isAddress, type Address } from "viem";

import { itemClaimsQuery } from "@/activity/use-item-claims";
import { PeekedPageContext } from "@/components/peeked-page-context";
import { useCarriedVoices } from "@/delegation/use-carried-voices";
import {
  DELEGATION_CHAIN_ID,
  indexerRequest,
  useDelegationEnv,
} from "@/delegation/use-delegation-env";
import { useCurveId } from "@/intuition/multivault";
import { askAgain, readOf } from "@/intuition/use-intuition-query";
import { questAdmins } from "@/lib/constants";
import { useAuth } from "@/lib/use-auth";
import { useNow } from "@/lib/use-now";
import { useSpareTime } from "@/lib/use-spare-time";
import { isAdmin } from "@/quests/admins";
import { useDatedQuests } from "@/quests/use-quests";

import { InboxContext } from "./inbox-context";
import { INBOX_PATH, leadsTo } from "./inbox-line";
import { useInboxMarks } from "./inbox-marks";

const MINUTE = 60_000;
/** The pages that start with it: the home, and its own. */
const STARTS_WITH_IT = ["/", INBOX_PATH];

/** The stakes the inbox is told from, read again every few minutes, and after a transaction of the visitor's. */
function useInboxReads(wallet: Address | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const curveId = useCurveId();
  const { client, deployment } = useDelegationEnv();
  const canDelegate = !!client && deployment.kind === "deployed";
  return readOf(
    useQuery({
      queryKey: ["intuition", INTUITION.key, "inbox", wallet, curveId],
      queryFn: async () => {
        if (!wallet) throw new Error("Connect a wallet first");
        const claims = await queryClient.fetchQuery(itemClaimsQuery());
        const reads = await readInbox(wallet, {
          gql: indexerRequest,
          chain: canDelegate ? { id: DELEGATION_CHAIN_ID, client } : null,
          curveId,
          admins: questAdmins()
            .filter((a) => isAddress(a))
            .map((a) => getAddress(a)),
          claims,
          now: new Date(),
        });
        return { claims, ...reads };
      },
      enabled: enabled && !!wallet,
      staleTime: MINUTE,
      refetchInterval: askAgain(5 * MINUTE),
    }),
  );
}

/** A voice as the inbox tells it. `collectionId` is every quest. */
const givenVoice = (
  { owner, chain, domainId, cap, publishedAt }: CarriedVoice,
  collectionId: string,
): GivenVoice => ({
  owner,
  // its owner first, its carriers in order, the visitor last
  from: chain.at(-2) ?? owner,
  questId:
    domainId.toLowerCase() === collectionId.toLowerCase() ? null : domainId,
  cap,
  at: new Date(publishedAt),
});

export interface InboxProviderProps {
  children: ReactNode;
}

/**
 * The visitor's inbox (glossary, Inbox; ADR 0179), for every page of the app.
 * It is read once the page has what it needs, or at once where the page starts
 * with it. Seeing an item reads its line, on its page or in a peek, however one
 * got there.
 */
export function InboxProvider({ children }: InboxProviderProps) {
  const { address: wallet } = useAuth();
  const location = useLocation();
  const hasTime = useSpareTime();
  const enabled =
    !!wallet && (hasTime || STARTS_WITH_IT.includes(location.pathname));
  const {
    quests,
    isLoading,
    error: questsError,
  } = useDatedQuests({
    enabled,
    live: false,
  });
  const { deployment } = useDelegationEnv();
  const { data: carried } = useCarriedVoices();
  const reads = useInboxReads(wallet, enabled);
  const minute = useNow(MINUTE);
  const { isUnread, markRead } = useInboxMarks(wallet);

  const collectionId =
    deployment.kind === "deployed" ? deployment.config.collectionId : null;
  const lines = useMemo(() => {
    // without the quests it would say that nothing is new, or half of it
    if (!wallet || !reads.data || isLoading || questsError) return undefined;
    const voices =
      collectionId && carried?.kind === "found"
        ? carried.voices.map((voice) => givenVoice(voice, collectionId))
        : [];
    return inboxOf({
      me: wallet,
      now: new Date(minute),
      isAdmin,
      quests,
      voices,
      ...reads.data,
    });
  }, [
    wallet,
    reads.data,
    isLoading,
    questsError,
    quests,
    carried,
    collectionId,
    minute,
  ]);

  /** The address of the page a peek shows, beside any list. */
  const [peekedPage, setPeekedPage] = useState("");
  useEffect(() => {
    const seen: Array<{ pathname: string; search: string }> = [location];
    // a peek of the inbox is about one of its lines, which its address says
    if (peekedPage && location.pathname !== INBOX_PATH)
      seen.push(new URL(peekedPage, window.location.origin));
    const here = (lines ?? []).filter(
      (line) => isUnread(line) && seen.some((at) => leadsTo(line, at)),
    );
    markRead(here);
  }, [lines, isUnread, markRead, location, peekedPage]);

  const inbox = useMemo(
    () => ({
      wallet,
      lines,
      quests,
      error: lines ? null : (reads.error ?? questsError),
      unread: (lines ?? []).filter(isUnread).length,
      isUnread,
      markRead,
    }),
    [wallet, lines, quests, reads.error, questsError, isUnread, markRead],
  );
  return (
    <PeekedPageContext value={setPeekedPage}>
      <InboxContext value={inbox}>{children}</InboxContext>
    </PeekedPageContext>
  );
}

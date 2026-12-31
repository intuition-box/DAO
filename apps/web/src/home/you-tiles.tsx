import { Link } from "react-router";

import { INTUITION } from "@intuition-box/core/intuition/network";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { Skeleton } from "@waveso/ui/skeleton";
import { Coins, Inbox, Link2, Sparkles, Users } from "lucide-react";
import { formatEther, type Address } from "viem";

import { accountName, shortAddress } from "@/components/account";
import { fmtTrust } from "@/components/amount";
import { useCarriedVoices } from "@/delegation/use-carried-voices";
import { useDelegateReputation } from "@/delegation/use-delegate-reputation";
import { useMyDelegations } from "@/delegation/use-my-delegations";
import { useInbox } from "@/inbox/inbox-context";
import { INBOX_PATH, lineHref, peopleIn, titleOf } from "@/inbox/inbox-line";
import { LineNews } from "@/inbox/inbox-words";
import { UnreadDot } from "@/inbox/unread-dot";
import { timeAgo } from "@/lib/relative-time";
import { useNow } from "@/lib/use-now";
import { accountImageOf } from "@/members/account-image";
import { AttributeBadge } from "@/members/attribute-badge";
import { useAccountNames } from "@/members/use-account-names";
import { useQuestMembers } from "@/quests/standings";

import { StakeWords } from "./stake-words";
import { Figure, Tile } from "./tile";
import { usePulse, useStakesOf, useWorth } from "./use-network";
import { useVouchers } from "./use-scenes";

/** Lines shown of a list that has a page of its own. */
const FEW = 3;
/** People whose latest stakes are asked for: the closest ones. */
const CIRCLE = 24;

const ROW_LINK =
  "group -mx-2 flex gap-2.5 rounded-md px-2 py-1.5 motion-color hover:bg-highlighted focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden";

export interface MineProps {
  me: Address;
}

/** The last news of the inbox: the same lines, read in either place. */
export function InboxTile({ me }: MineProps) {
  const { lines, quests, unread, isUnread, error } = useInbox();
  const shown = lines?.slice(0, FEW) ?? [];
  const { nameOf } = useAccountNames(shown.flatMap(peopleIn));
  const now = useNow(60_000);
  const words = {
    me,
    nameOf,
    questOf: (id: string) => quests.find((quest) => quest.id === id)?.title,
  };
  return (
    <Tile
      title="Inbox"
      icon={Inbox}
      to={INBOX_PATH}
      aside={unread > 0 && `${unread} unread`}
      isWide
    >
      {error ? (
        <p className="text-muted">
          It couldn’t be read yet. The page keeps trying.
        </p>
      ) : !lines ? (
        <LinesSkeleton />
      ) : shown.length === 0 ? (
        <p className="text-muted">
          Nothing yet. What happens to what is yours shows here.
        </p>
      ) : (
        <ul>
          {shown.map((line) => (
            <li key={line.id}>
              <Link to={lineHref(line)} className={ROW_LINK}>
                <span className="relative size-2 shrink-0">
                  {isUnread(line) && (
                    <UnreadDot className="top-1.5 left-0">Unread</UnreadDot>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate font-medium text-contrast">
                      {titleOf(line.item, words)}
                    </span>
                    <time
                      dateTime={line.at.toISOString()}
                      className="shrink-0 text-xs text-muted"
                    >
                      {timeAgo(line.at, now)}
                    </time>
                  </span>
                  <span className="block text-muted">
                    <LineNews line={line} words={words} />
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}

const LinesSkeleton = () => (
  <div className="space-y-3 py-1.5">
    <Skeleton className="h-4 w-4/5 rounded-sm" />
    <Skeleton className="h-4 w-3/5 rounded-sm" />
    <Skeleton className="h-4 w-2/3 rounded-sm" />
  </div>
);

/** What the visitor's stakes come to, on all of Intuition. */
export function BackedTile({ me }: MineProps) {
  const worth = useWorth(me);
  const pulse = usePulse();
  const price = pulse.data?.prices.at(-1)?.usd;
  const trust = worth.data && Number(formatEther(worth.data.assets));
  return (
    <Tile title="What you back" icon={Coins}>
      {worth.error ? (
        <p className="text-muted">Your stakes couldn’t be read.</p>
      ) : trust === undefined || !worth.data ? (
        <Skeleton className="h-12 w-36 rounded-md" />
      ) : (
        <Figure
          label={
            <>
              {/* only mainnet's TRUST has a price */}
              {price && INTUITION.key === "mainnet"
                ? `About ${(trust * price).toLocaleString("en-US", { style: "currency", currency: "USD" })}, on `
                : "On "}
              {worth.data.stakes === 1
                ? "1 atom or claim"
                : `${worth.data.stakes.toLocaleString("en-US")} atoms and claims`}{" "}
              across Intuition
            </>
          }
        >
          {trust.toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
          <span className="text-base font-medium text-muted">
            {INTUITION.currencySymbol}
          </span>
        </Figure>
      )}
    </Tile>
  );
}

/** What others say the visitor is good at, and how many trust them. */
export function StandingTile({ me }: MineProps) {
  const { members } = useQuestMembers();
  const reputation = useDelegateReputation({
    delegates: [me],
    isMember: (address) => members.some((m) => m === address),
  });
  const { atlas } = reputation.of(me);
  const trusted = atlas?.trust.accounts.length ?? 0;
  const byMembers = atlas?.trust.members.length ?? 0;
  return (
    <Tile
      title="What others say of you"
      icon={Sparkles}
      to={`/members/${me}#what-others-say`}
    >
      {!atlas ? (
        reputation.isLoading ? (
          <Skeleton className="h-12 w-36 rounded-md" />
        ) : (
          <p className="text-muted">It couldn’t be read.</p>
        )
      ) : (
        <>
          <Figure
            label={
              trusted === 0
                ? "people trust you so far"
                : `${trusted === 1 ? "person trusts" : "people trust"} you${byMembers > 0 ? `, ${byMembers} of them members` : ""}`
            }
          >
            {trusted}
          </Figure>
          {atlas.skills.length > 0 && (
            <p className="mt-3 flex flex-wrap gap-1.5">
              {atlas.skills.slice(0, 3).map((skill) => (
                <AttributeBadge key={skill.label} attribute={skill} />
              ))}
            </p>
          )}
        </>
      )}
    </Tile>
  );
}

/** Who votes for the visitor when they don't, and whom they vote for. Nothing where neither is so. */
export function VoiceTile() {
  const given = useMyDelegations();
  const carried = useCarriedVoices();
  const delegates =
    given.data?.kind === "found" ? given.data.delegations.length : 0;
  const perQuest = given.data?.kind === "found" ? given.data.totalPerQuest : 0n;
  const voices =
    carried.data?.kind === "found" ? carried.data.voices.length : 0;
  if (delegates + voices === 0) return null;
  return (
    <Tile title="Your voice" icon={Link2} to="/profile?tab=delegates" isWide>
      <div className="grid gap-4 @xl:grid-cols-2">
        <Figure
          label={
            delegates === 0
              ? "delegates, so nobody votes for you when you don’t"
              : `${delegates === 1 ? "delegate votes" : "delegates vote"} for you when you don’t, up to ${fmtTrust(perQuest)} a quest`
          }
        >
          {delegates}
        </Figure>
        <Figure
          label={
            <Link
              to="/profile?tab=voices"
              className="underline-offset-4 hover:underline"
            >
              {voices === 1 ? "voice you carry" : "voices you carry"}
            </Link>
          }
        >
          {voices}
        </Figure>
      </div>
    </Tile>
  );
}

/** What the people who vouch for the visitor staked on last, anywhere on Intuition. */
export function PeopleTile({ me }: MineProps) {
  const { people, isLoading, hasError } = useVouchers(me);
  const circle = people.slice(0, CIRCLE).map(({ address }) => address);
  const stakes = useStakesOf(circle);
  const { members } = useQuestMembers();
  const now = useNow(60_000);
  const isReading = isLoading || stakes.isLoading;
  return (
    <Tile
      title="Your people, lately"
      icon={Users}
      isWide
      aside={
        people.length > 0 &&
        `${people.length} ${people.length === 1 ? "vouches" : "vouch"} for you`
      }
    >
      {isReading ? (
        <LinesSkeleton />
      ) : hasError || stakes.error ? (
        <p className="text-muted">It couldn’t be read.</p>
      ) : people.length === 0 ? (
        <p className="text-muted">
          Nobody vouches for you yet. On{" "}
          <a
            href="https://atlas.box"
            target="_blank"
            rel="noreferrer"
            className="text-contrast underline underline-offset-4"
          >
            Atlas
          </a>
          , people say whom they trust and work with.
        </p>
      ) : !stakes.data?.length ? (
        <p className="text-muted">
          None of them has staked on anything lately.
        </p>
      ) : (
        <ul>
          {stakes.data.slice(0, FEW + 1).map((stake) => (
            <li key={stake.id}>
              <Link to={`/members/${stake.account}`} className={ROW_LINK}>
                <AccountAvatar
                  address={stake.account}
                  image={accountImageOf(stake)}
                  size="xs"
                  member={members.some((m) => m === stake.account)}
                />
                <span className="line-clamp-2 min-w-0 flex-1 text-muted">
                  <span className="font-medium text-contrast">
                    {accountName(stake.label) ?? shortAddress(stake.account)}
                  </span>{" "}
                  <StakeWords stake={stake} />
                  {stake.count > 1 && `, and ${stake.count - 1} more`}
                </span>
                <time
                  dateTime={stake.at}
                  className="shrink-0 text-xs leading-5 text-muted"
                >
                  {timeAgo(new Date(stake.at), now)}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}

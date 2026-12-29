import { Link } from "react-router";

import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { Skeleton } from "@waveso/ui/skeleton";
import { Gem, Landmark, LayoutGrid, Users, Zap } from "lucide-react";
import type { Address } from "viem";

import { ActivityRow } from "@/activity/activity-row";
import { useActivityLines } from "@/activity/use-activity-lines";
import { OnOtherNetwork } from "@/components/network-switch";
import { StageBadge } from "@/components/stage-badge";
import { Streamed } from "@/components/streamed";
import { SupportBar } from "@/components/support-bar";
import { mostBacked, newest } from "@/components/view-items";
import { useValues } from "@/dao/use-claim-items";
import { cn } from "@/lib/misc";
import { useNow } from "@/lib/use-now";
import { useMembershipClaims } from "@/members/members";
import { useAccountNames } from "@/members/use-account-names";
import { accountOf } from "@/members/use-member-items";
import { useQuestMembers } from "@/quests/standings";
import type { DatedQuest } from "@/quests/use-quests";
import { useQuestElsewhere } from "@/quests/use-quests-elsewhere";
import { formatMonth, formatUsdWhole } from "@/treasury/format";

import { Figure, Tile } from "./tile";
import type { HomeTreasury } from "./types";

const DAY = 24 * 60 * 60 * 1000;
const FEW = 3;

/** "+2", when something changed since the visitor was last here. */
export function Change({ by, since }: { by: number; since?: Date }) {
  if (by === 0 || !since) return null;
  return (
    <span
      className="rounded-sm bg-primary/10 px-1.5 py-0.5 font-medium text-success tabular-nums"
      title={`Since ${since.toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" })}`}
    >
      {by > 0 ? "+" : "−"}
      {Math.abs(by).toLocaleString("en-US")}
      <span className="sr-only"> since your last visit</span>
    </span>
  );
}

/** A figure where it goes: a mark while it is read, and a word when it couldn't be. */
const figureOf = (
  read: number | null | undefined,
  say: (n: number) => string = String,
) => (read === undefined ? "…" : read === null ? "Unread" : say(read));

export interface WeekTileProps {
  /** The quest under way: one that runs has started. */
  quest?: Pick<DatedQuest, "id" | "title" | "start" | "reward"> & { end: Date };
  /** Undefined while they are read, null when they couldn't be. */
  entries?: number | null;
  /** Members who voted, the same. */
  voted?: number | null;
  members: number;
  isLoading: boolean;
  hasError: boolean;
}

/** The quest under way: where its week stands, and who takes part. */
export function WeekTile({
  quest,
  entries,
  voted,
  members,
  isLoading,
  hasError,
}: WeekTileProps) {
  const now = useNow(60_000);
  if (isLoading)
    return (
      <Tile title="This week’s quest" icon={LayoutGrid} to="/quests" isWide>
        <Skeleton className="h-24 rounded-md" />
      </Tile>
    );
  if (!quest?.start)
    return (
      <Tile title="This week’s quest" icon={LayoutGrid} to="/quests" isWide>
        {hasError ? (
          <p className="text-muted">The quests couldn’t be read.</p>
        ) : (
          <NoLiveQuest />
        )}
      </Tile>
    );
  const { id, title, start, end, reward } = quest;
  const days = Math.max(1, Math.round((+end - +start) / DAY));
  const day = Math.min(days, Math.floor((now - +start) / DAY) + 1);
  return (
    <Tile
      title="This week’s quest"
      icon={LayoutGrid}
      to="/quests"
      aside={<StageBadge stage="live" />}
      isWide
    >
      <Link
        to={`/quests/${id}`}
        className="self-start rounded-sm text-lg font-semibold tracking-tight text-contrast underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
      >
        {title}
      </Link>
      <div
        role="img"
        aria-label={`Day ${day} of ${days}`}
        className="mt-4 flex gap-1"
      >
        {Array.from({ length: days }, (_, i) => (
          <span
            key={`day ${i + 1}`}
            className={cn(
              "h-1.5 flex-1 rounded-full",
              i + 1 < day
                ? "bg-primary"
                : i + 1 === day
                  ? "bg-primary motion-safe:animate-pulse"
                  : "bg-neutral",
            )}
          />
        ))}
      </div>
      <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2">
        {[
          { name: "Day", value: `${day} of ${days}` },
          { name: "Entries", value: figureOf(entries) },
          {
            name: "Members who voted",
            value: figureOf(voted, (n) => `${n} of ${members}`),
          },
          { name: "Reward", value: reward ?? "None yet" },
        ].map(({ name, value }) => (
          <div key={name}>
            <dt className="text-xs text-muted">{name}</dt>
            <dd className="font-medium text-contrast tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </Tile>
  );
}

/** No quest runs here this week. One may run on the other network. */
function NoLiveQuest() {
  const quest = useQuestElsewhere();
  return quest ? (
    <OnOtherNetwork {...quest} href={`/quests/${quest.id}`} />
  ) : (
    <p className="text-muted">No quest is under way.</p>
  );
}

interface ChangeProps {
  /** How much it changed since the visitor's last visit, and when that was. */
  change: number;
  since?: Date;
}

/** Who has a vote, and who may be next. */
export function MembersTile({
  me,
  change,
  since,
}: ChangeProps & { me: Address }) {
  const { members, isLoading, error } = useQuestMembers();
  const claims = useMembershipClaims(me);
  const { nameOf } = useAccountNames(members);
  const nominated = new Set(
    (claims.data?.triples ?? [])
      .map(accountOf)
      .filter((account) => account && !members.includes(account)),
  ).size;
  return (
    <Tile
      title="Members"
      icon={Users}
      to="/members"
      aside={<Change by={change} since={since} />}
    >
      {error ? (
        <p className="text-muted">The members couldn’t be read.</p>
      ) : isLoading ? (
        <Skeleton className="h-16 rounded-md" />
      ) : (
        <>
          <Figure
            label={
              nominated > 0 ? (
                <Link
                  to="/members?stage=proposed"
                  className="underline-offset-4 hover:underline"
                >
                  {nominated} more nominated
                </Link>
              ) : (
                "have a vote"
              )
            }
          >
            {members.length}
          </Figure>
          <ul className="mt-auto flex -space-x-1.5 pt-4">
            {members.slice(0, 10).map((address) => (
              <li key={address}>
                <Link
                  to={`/members/${address}`}
                  title={nameOf(address)}
                  className="block rounded-full focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
                >
                  <AccountAvatar
                    address={address}
                    size={members.length > 6 ? "xs" : "default"}
                    stacked
                  />
                  <span className="sr-only">{nameOf(address)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Tile>
  );
}

/** What the DAO holds, and what left it each month. */
export function TreasuryTile({
  treasury,
}: {
  treasury: Promise<HomeTreasury | null>;
}) {
  return (
    <Tile title="Treasury" icon={Landmark} to="/treasury">
      <Streamed
        read={treasury}
        fallback={<Skeleton className="h-24 rounded-md" />}
      >
        {(read) =>
          read ? (
            <Months {...read} />
          ) : (
            <p className="text-muted">It couldn’t be read just now.</p>
          )
        }
      </Streamed>
    </Tile>
  );
}

/** Months of payments shown, the current one last. */
const MONTHS = 6;

function Months({ totalUsd, flows }: HomeTreasury) {
  const months = flows.slice(0, MONTHS).reverse();
  const most = Math.max(1, ...months.map(({ out }) => out));
  const current = months.at(-1);
  return (
    <>
      <Figure
        label={
          current
            ? `${formatUsdWhole(current.out)} paid in ${formatMonth(current.month).split(" ")[0]}`
            : "held in two Safes"
        }
      >
        {formatUsdWhole(totalUsd)}
      </Figure>
      {months.length > 1 && (
        <ul
          aria-label="Paid out each month"
          className="mt-auto flex h-14 items-end gap-1 pt-3"
        >
          {months.map(({ month, out }, i) => (
            <li
              key={month}
              title={`${formatMonth(month)}, ${formatUsdWhole(out)}`}
              className="flex h-full flex-1 items-end"
            >
              <span
                className={cn(
                  "min-h-0.5 w-full rounded-t-sm",
                  i === months.length - 1 ? "bg-primary" : "bg-neutral",
                )}
                // computed at runtime, so an inline style (CLAUDE.md)
                style={{ height: `${(out / most) * 100}%` }}
              />
              <span className="sr-only">
                {formatMonth(month)}, {formatUsdWhole(out)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The values the most people back. */
export function ValuesTile({
  me,
  change,
  since,
}: ChangeProps & { me: Address }) {
  const { items, isLoading, error } = useValues(me);
  const top = [...items]
    .sort((a, b) => mostBacked(a, b) || newest(a, b))
    .slice(0, FEW);
  return (
    <Tile
      title="Values"
      icon={Gem}
      to="/values"
      aside={<Change by={change} since={since} />}
      isWide
    >
      {error ? (
        <p className="text-muted">The values couldn’t be read.</p>
      ) : isLoading ? (
        <Skeleton className="h-20 rounded-md" />
      ) : top.length === 0 ? (
        <p className="text-muted">Nobody proposed a value yet.</p>
      ) : (
        <ol className="-my-1.5">
          {top.map(({ id, title, support }) => (
            <li key={id}>
              <Link
                to={`/values/${id}`}
                className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-1.5 motion-color hover:bg-highlighted focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
              >
                <span className="min-w-0 truncate font-medium text-contrast">
                  {title}
                </span>
                <span className="shrink-0 text-xs text-muted">
                  <SupportBar support={support} />
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Tile>
  );
}

/** What anyone did in the DAO last, live. */
export function LatestTile() {
  const { lines, isLoading, isOffline, isMember, nameOf, isFresh } =
    useActivityLines({ limit: 40 });
  const now = useNow(30_000);
  return (
    <Tile title="Latest" icon={Zap} to="/activity" isWide>
      {isLoading ? (
        <Skeleton className="h-28 rounded-md" />
      ) : lines.length === 0 ? (
        <p className="text-muted">
          {isOffline ? "It couldn’t be read." : "Nothing happened yet."}
        </p>
      ) : (
        <ul className="-mx-3 -my-1">
          {lines.slice(0, FEW + 2).map((line) => (
            <ActivityRow
              key={line.id}
              line={line}
              place={{ isMember, nameOf, now }}
              isFresh={isFresh(line)}
            />
          ))}
        </ul>
      )}
    </Tile>
  );
}

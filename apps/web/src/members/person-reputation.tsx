import { createContext, useContext, useState, type ReactNode } from "react";

import type {
  AtlasSignals,
  Attribute,
  Who,
} from "@intuition-box/core/delegation/atlas-signals";
import { Button } from "@waveso/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@waveso/ui/collapsible";
import { Skeleton } from "@waveso/ui/skeleton";
import { ChevronRight } from "lucide-react";

import { PersonLink } from "@/components/person-link";
import { Faces } from "@/delegation/faces";
import { isAttested } from "@/delegation/is-attested";
import { namedFirst } from "@/delegation/named-first";
import { RELATION_LABEL, RELATION_ORDER } from "@/delegation/relations";
import { useAttesterNames } from "@/delegation/use-attester-names";
import type { DelegateReputation } from "@/delegation/use-delegate-reputation";

/** Skills or tools listed before one asks for the rest. */
const ATTRIBUTES_SHOWN = 5;

const LIST =
  "divide-y divide-line overflow-hidden rounded-lg border border-edge bg-surface text-sm";

/** Whether it is in a dialog, over something one is in the middle of. */
const InDialog = createContext(false);

export interface PersonReputationProps {
  reputation: DelegateReputation;
  isLoading: boolean;
  /**
   * In a dialog, over a choice or an edit in progress: its first line is open,
   * and people's pages open in a new tab, so nothing is lost.
   */
  isInDialog?: boolean;
}

/**
 * What other accounts say of someone on Atlas, a line each: who trusts them or
 * worked with them, then their skills and tools with who endorses each. A line
 * opens onto the people behind its number, and each leads to their page. It is
 * the one detailed view of a person (ADR 0143).
 */
export function PersonReputation({
  reputation,
  isLoading,
  isInDialog = false,
}: PersonReputationProps) {
  const { atlas } = reputation;
  if (!atlas)
    return isLoading ? (
      <Skeleton className="h-44 rounded-lg" />
    ) : (
      <Note>It couldn’t be read. Refresh the page to try again.</Note>
    );
  if (!isAttested(atlas))
    return <Note>Nobody has said anything of them on Atlas yet.</Note>;
  return (
    <InDialog value={isInDialog}>
      <Said atlas={atlas} names={reputation.names} />
    </InDialog>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}

function Said({
  atlas,
  names,
}: {
  atlas: AtlasSignals;
  names: DelegateReputation["names"];
}) {
  const { nameOf, imageOf } = useAttesterNames(atlas, names);
  const isInDialog = useContext(InDialog);
  const relations = RELATION_ORDER.filter((r) => atlas[r].accounts.length > 0);
  return (
    <div className="space-y-6">
      <Note>
        From Atlas, on mainnet and testnet. Anyone can write one. Members have a
        green ring.{isInDialog && " A name opens their page in a new tab."}
      </Note>
      {relations.length > 0 && (
        <ul className={LIST}>
          {relations.map((relation, i) => (
            <Line
              key={relation}
              label={RELATION_LABEL[relation]}
              who={atlas[relation]}
              nameOf={nameOf}
              imageOf={imageOf}
              isOpen={isInDialog && i === 0}
            >
              <Count who={atlas[relation]} />
            </Line>
          ))}
        </ul>
      )}
      <div className="grid gap-6 empty:hidden @2xl:grid-cols-2">
        <Attributes
          title="Skills"
          list={atlas.skills}
          nameOf={nameOf}
          imageOf={imageOf}
        />
        <Attributes
          title="Tools"
          list={atlas.tools}
          nameOf={nameOf}
          imageOf={imageOf}
        />
      </div>
    </div>
  );
}

/** How many, and how many of them are members, since a member is one person. */
function Count({ who }: { who: Who }) {
  const members = who.members.length;
  return (
    <>
      {members > 0 && (
        <span className="hidden text-muted @lg:inline">
          {members} {members === 1 ? "member" : "members"}
        </span>
      )}
      <span className="w-8 text-right text-contrast">
        {who.accounts.length}
      </span>
    </>
  );
}

/** Skills or tools, the most endorsed first. */
function Attributes({
  title,
  list,
  nameOf,
  imageOf,
}: {
  title: string;
  list: Attribute[];
  nameOf: (address: string) => string;
  imageOf: (address: string) => string | null;
}) {
  const [isWhole, setIsWhole] = useState(false);
  if (list.length === 0) return null;
  const shown = isWhole ? list : list.slice(0, ATTRIBUTES_SHOWN);
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium text-contrast">
        {title} <span className="font-normal text-muted">{list.length}</span>
      </h3>
      <ul className={LIST}>
        {shown.map((attribute) => (
          <Line
            key={attribute.label}
            label={attribute.label}
            who={attribute.for}
            against={attribute.against}
            nameOf={nameOf}
            imageOf={imageOf}
          >
            <Tally attribute={attribute} />
          </Line>
        ))}
      </ul>
      {list.length > shown.length && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2"
          onClick={() => setIsWhole(true)}
        >
          Show all {list.length}
        </Button>
      )}
    </div>
  );
}

/** Who endorses it less who opposes it is never summed: both are said. */
function Tally({ attribute }: { attribute: Attribute }) {
  const endorsed = attribute.for.accounts.length;
  const opposed = attribute.against.accounts.length;
  return (
    <>
      {endorsed > 0 && (
        <span className="text-success">
          <span className="sr-only">Endorsed by </span>
          <span aria-hidden>+</span>
          {endorsed}
        </span>
      )}
      {opposed > 0 && (
        <span className="text-warning">
          <span className="sr-only">Opposed by </span>
          <span aria-hidden>−</span>
          {opposed}
        </span>
      )}
      {endorsed + opposed === 0 && (
        <span className="text-muted">Not endorsed yet</span>
      )}
    </>
  );
}

const ROW = "flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left";

/** One thing said, with the first faces behind it; it opens onto all of them. */
function Line({
  label,
  who,
  against,
  nameOf,
  imageOf,
  isOpen = false,
  children,
}: {
  label: string;
  who: Who;
  against?: Who;
  nameOf: (address: string) => string;
  imageOf: (address: string) => string | null;
  /** Open to start with. */
  isOpen?: boolean;
  /** The number, at the end of the line. */
  children: ReactNode;
}) {
  const line = (
    <>
      <span className="min-w-0 flex-1 truncate text-contrast">{label}</span>
      <Faces who={who} imageOf={imageOf} />
      <span className="flex items-center gap-3 tabular-nums">{children}</span>
    </>
  );
  // a skill one says of oneself has nobody behind it
  if (who.accounts.length + (against?.accounts.length ?? 0) === 0)
    return <li className={ROW}>{line}</li>;
  return (
    <li>
      <Collapsible defaultOpen={isOpen}>
        <CollapsibleTrigger
          className={`group/line motion-color hover:bg-highlighted focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden focus-visible:ring-inset ${ROW}`}
        >
          {line}
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-muted transition-transform duration-(--duration-sm) group-data-panel-open/line:rotate-90"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-3 px-3 pt-1 pb-4">
            <People who={who} nameOf={nameOf} imageOf={imageOf} />
            {!!against?.accounts.length && (
              <div className="space-y-2">
                <p className="text-warning">Against</p>
                <People who={against} nameOf={nameOf} imageOf={imageOf} />
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

/** Everyone in a list, the ones with a name first. */
function People({
  who,
  nameOf,
  imageOf,
}: {
  who: Who;
  nameOf: (address: string) => string;
  imageOf: (address: string) => string | null;
}) {
  const isInDialog = useContext(InDialog);
  if (who.accounts.length === 0) return null;
  const members = new Set(who.members);
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-contrast">
      {namedFirst(who.accounts, nameOf).map((account) => (
        <li key={account} className="max-w-full min-w-0">
          <PersonLink
            address={account}
            name={nameOf(account)}
            image={imageOf(account)}
            isMember={members.has(account)}
            isNewTab={isInDialog}
          />
        </li>
      ))}
    </ul>
  );
}

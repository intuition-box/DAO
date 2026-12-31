import { AccountAvatar } from "@intuition-box/ui/account-avatar";

import { LOCALE } from "@/lib/locale";

import { ROW_DATE } from "./row-date";
import type { ViewItem } from "./view-items";

export interface ProposedByProps {
  item: Pick<ViewItem, "proposer" | "createdAt">;
  /** The proposer's name on Intuition, or their short address. */
  name: string;
  /** The profile image configured for the proposer's name, when they have one. */
  image?: string | null;
}

/** Who proposed an item, by their face, and the day they did, at the end of its row in a view. */
export function ProposedBy({ item, name, image }: ProposedByProps) {
  const proposer = `Proposed by ${name}`;
  return (
    <>
      {/* on a phone or a card there is room for what counts more */}
      <span className="hidden @2xl:inline-flex" title={proposer}>
        <AccountAvatar address={item.proposer} image={image} size="inline" />
        <span className="sr-only">{proposer}</span>
      </span>
      <span {...ROW_DATE}>
        <span className="sr-only">on </span>
        {new Date(item.createdAt).toLocaleDateString(LOCALE, {
          day: "numeric",
          month: "short",
        })}
      </span>
    </>
  );
}

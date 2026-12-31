import { Link } from "react-router";

import { AccountAvatar } from "@intuition-box/ui/account-avatar";

export interface PersonLinkProps {
  address: string;
  /** Their name on Intuition, or their short address. */
  name: string;
  /** The profile image configured for their name, when they have one. */
  image?: string | null;
  isMember?: boolean;
  /** False where their face is already beside it, or their name is in a sentence. */
  hasFace?: boolean;
  /** Opens their page in a new tab, where leaving this one would lose a choice or an edit. */
  isNewTab?: boolean;
}

const NEW_TAB = { target: "_blank", rel: "noreferrer" };

/** Someone by their face and name, which lead to their page. */
export function PersonLink({
  address,
  name,
  image,
  isMember = false,
  hasFace = true,
  isNewTab = false,
}: PersonLinkProps) {
  const tab = isNewTab ? NEW_TAB : undefined;
  if (!hasFace)
    return (
      <Link
        to={`/members/${address}`}
        title={address}
        {...tab}
        className="rounded-sm font-medium text-contrast underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
      >
        {name}
      </Link>
    );
  return (
    <Link
      to={`/members/${address}`}
      title={address}
      {...tab}
      className="inline-flex max-w-full items-center gap-2 rounded-sm underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
    >
      <AccountAvatar
        address={address}
        image={image}
        size="inline"
        member={isMember}
      />
      <span className="truncate">{name}</span>
    </Link>
  );
}

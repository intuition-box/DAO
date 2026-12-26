import type { Who } from "@intuition-box/core/delegation/atlas-signals";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";

import { shownFaces } from "./shown-faces";

export interface FacesProps {
  who: Who;
  /** The profile image of each account, when it has one. */
  imageOf?: (address: string) => string | null;
}

/** The first faces of a list, overlapping: who is behind a number, at a glance. */
export function Faces({ who, imageOf }: FacesProps) {
  const members = new Set(who.members);
  return (
    <span aria-hidden className="inline-flex items-center pl-1">
      {shownFaces(who).map((a) => (
        <span key={a} className="-ml-1 inline-flex">
          <AccountAvatar
            address={a}
            image={imageOf?.(a)}
            size="inline"
            member={members.has(a)}
            stacked
          />
        </span>
      ))}
    </span>
  );
}

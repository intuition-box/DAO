import type { ReactNode } from "react";

import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { Button } from "@waveso/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@waveso/ui/dialog";
import { ArrowUpRight } from "lucide-react";
import type { Address } from "viem";

import { ButtonLink } from "@/components/button-link";
import type { DelegateReputation } from "@/delegation/use-delegate-reputation";

import { PersonReputation } from "./person-reputation";

export interface PersonDialogProps {
  address: Address;
  /** Their name on Intuition, or their short address. */
  name: string;
  /** Their profile image, when they have one. */
  image?: string | null;
  isMember: boolean;
  reputation: DelegateReputation;
  /** What to know of them first, above what others say. */
  children?: ReactNode;
}

/**
 * "See who", beside the summary of a person: what others say of them, as on
 * their page (ADR 0143), in a dialog, so the choice or the edit it is opened
 * from stays as it was. The names are read once it opens.
 */
export function PersonDialog({
  address,
  name,
  image,
  isMember,
  reputation,
  children,
}: PersonDialogProps) {
  return (
    <Dialog>
      <DialogTrigger
        render={<Button variant="outline" size="xs" className="shrink-0" />}
      >
        See who<span className="sr-only"> says what of {name}</span>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader className="flex-row items-center gap-3">
          <AccountAvatar address={address} image={image} member={isMember} />
          {/* a long name takes a second line, it is never cut */}
          <DialogTitle className="leading-snug wrap-anywhere">
            What others say of {name}
          </DialogTitle>
        </DialogHeader>
        {/* the view lays out by this column, as it does by the page's */}
        <div className="@container min-w-0 space-y-6">
          {children}
          <PersonReputation
            reputation={reputation}
            isLoading={false}
            isInDialog
          />
        </div>
        <DialogFooter>
          <ButtonLink
            to={`/members/${address}`}
            target="_blank"
            rel="noreferrer"
            variant="outline"
          >
            Open their page
            <ArrowUpRight aria-hidden />
          </ButtonLink>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

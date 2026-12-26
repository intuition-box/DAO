import { Link } from "react-router";

import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { SidebarMenuButton } from "@waveso/ui/sidebar";
import { ChevronRight, CircleUserRound } from "lucide-react";

import { useAuth } from "@/lib/use-auth";
import { useAccountNames } from "@/members/use-account-names";

import { shortAddress } from "./account";

export interface SidebarProfileProps {
  current: boolean;
  onNavigate: () => void;
}

/**
 * The way to your profile, at the foot of the sidebar: your face and your
 * name once a wallet is connected, an invitation before. Folded to icons, the
 * sidebar keeps the face alone.
 */
export function SidebarProfile({ current, onNavigate }: SidebarProfileProps) {
  const { address } = useAuth();
  const { nameOf, imageOf } = useAccountNames([address]);
  const name = address ? nameOf(address) : null;
  const named = !!address && name !== shortAddress(address);

  return (
    <SidebarMenuButton
      size="lg"
      render={
        <Link
          to="/profile"
          aria-label="Your profile"
          aria-current={current ? "page" : undefined}
        />
      }
      isActive={current}
      onClick={onNavigate}
      className="gap-3 border border-edge bg-surface group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:border-0 group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:p-0"
    >
      {address ? (
        <AccountAvatar address={address} image={imageOf(address)} />
      ) : (
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-muted">
          <CircleUserRound aria-hidden className="size-5" />
        </span>
      )}
      <span className="grid min-w-0 flex-1 leading-tight group-data-[collapsible=icon]:hidden">
        <span
          className={`truncate font-medium ${address && !named ? "font-mono text-sm" : ""}`}
        >
          {name ?? "Your profile"}
        </span>
        <span className="truncate text-xs text-muted group-data-active/menu-button:text-white">
          {address
            ? named
              ? shortAddress(address)
              : "Your profile"
            : "Connect a wallet to see it"}
        </span>
      </span>
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-subtle group-data-active/menu-button:text-white group-data-[collapsible=icon]:hidden"
      />
    </SidebarMenuButton>
  );
}

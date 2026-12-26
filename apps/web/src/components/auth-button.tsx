import { useNavigate } from "react-router";

import { INTUITION } from "@intuition-box/core/intuition/network";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Button } from "@waveso/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@waveso/ui/menu";
import {
  CircleUserRound,
  Link2,
  LogOut,
  TriangleAlert,
  Wallet,
} from "lucide-react";

import { useDelegationBudget } from "@/delegation/use-delegation-budget";
import { useAuth } from "@/lib/use-auth";
import { VOTING_ACCOUNT_ID } from "@/profile/control-dashboard";

/**
 * The wallet button in the top bar: connect, or the connected wallet's menu.
 * While the delegation budget is low the menu leads to it, and where the bar
 * has no room for the badge that says so, a dot on the button does.
 */
export function AuthButton() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const isLow = !!useDelegationBudget()?.low;

  return (
    <ConnectButton.Custom>
      {({ account, chain, openConnectModal, openChainModal, mounted }) => {
        // RainbowKit knows the wallet only once mounted: the server renders nothing here.
        if (!mounted) return null;

        if (!account || !chain) {
          return (
            <Button onClick={openConnectModal}>
              <span className="sm:hidden">Connect</span>
              <span className="max-sm:hidden">Connect wallet</span>
            </Button>
          );
        }

        // the network the visitor chose in the top bar, not just one the app knows
        if (chain.unsupported || chain.id !== INTUITION.chain.id) {
          return (
            <Button variant="danger" onClick={openChainModal}>
              Wrong network
            </Button>
          );
        }

        return (
          <Menu>
            <MenuTrigger render={<Button className="relative" />}>
              <Wallet aria-hidden className="@max-sm:hidden" />
              {account.ensName ?? account.displayName}
              {isLow && (
                <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-foundation bg-warning @xl:hidden">
                  <span className="sr-only">Low delegation budget</span>
                </span>
              )}
            </MenuTrigger>
            <MenuContent align="end" className="w-56">
              {isLow && (
                <MenuItem
                  onClick={() => void navigate(`/profile#${VOTING_ACCOUNT_ID}`)}
                >
                  <TriangleAlert aria-hidden className="text-warning" />
                  Low delegation budget
                </MenuItem>
              )}
              <MenuItem onClick={() => void navigate("/profile")}>
                <CircleUserRound aria-hidden />
                Profile
              </MenuItem>
              <MenuItem onClick={openChainModal}>
                <Link2 aria-hidden />
                {chain.name ?? "Switch network"}
              </MenuItem>
              <MenuItem onClick={logout}>
                <LogOut aria-hidden />
                Disconnect
              </MenuItem>
            </MenuContent>
          </Menu>
        );
      }}
    </ConnectButton.Custom>
  );
}

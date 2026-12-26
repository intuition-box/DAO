import type { CSSProperties, ReactNode } from "react";
import { Link, useLocation } from "react-router";

import { Logomark, ProductBadge, Wordmark } from "@intuition-box/ui/brand";
import { Kbd } from "@waveso/ui/kbd";
import {
  cookiePersist,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@waveso/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@waveso/ui/tooltip";
import { ArrowUpRight, Search, SquarePen } from "lucide-react";

import { useInbox } from "@/inbox/inbox-context";
import { InboxProvider } from "@/inbox/inbox-provider";
import { UnreadDot } from "@/inbox/unread-dot";
import { useShortcutLabel } from "@/lib/use-shortcut-label";

import { AuthButton } from "./auth-button";
import { CommandMenu } from "./command-menu";
import { openCommandMenu } from "./command-menu-trigger";
import { Composer } from "./composer";
import { Keys } from "./keys";
import { LowBalanceBadge } from "./low-balance-badge";
import { NAV_GROUPS, NAV_HELP, NAV_INBOX, type NavItem } from "./nav";
import { MainnetWarning, NetworkSwitch } from "./network-switch";
import { Shortcuts } from "./shortcuts";
import { SidebarProfile } from "./sidebar-profile";
import { useComposerHref } from "./use-composer-href";

/** The cookie Wave UI's sidebar keeps its open state in, which the root loader reads. */
export const SIDEBAR_COOKIE = "sidebar-state";

/**
 * Wave UI's 3rem icon rail leaves 32 px for 24 px icons and its 44 px rows.
 * A 4rem rail fits 48 px square buttons, with 8 px padding around the icons.
 * Wave UI sets the variable inline, so it is overridden through `style`.
 * `CSSProperties` has no index signature for custom properties.
 */
const SIDEBAR_STYLE = {
  "--sidebar-width-icon": "4rem",
} as CSSProperties;

/**
 * The one way to write something new for the DAO, at the top of the menu: it
 * opens the composer over the current page, on a quest proposal.
 */
const NEW = { label: "New proposal", icon: SquarePen, keys: ["C"] } as const;

const isCurrent = (item: NavItem, path: string) =>
  item.current
    ? item.current(path)
    : path === item.to || path.startsWith(`${item.to}/`);

export interface RootLayoutProps {
  children: ReactNode;
  /** The sidebar's open state from its cookie, so the server renders it as the browser left it. */
  sidebarOpen: boolean;
}

/** The app's shell: the sidebar, the wallet bar, and the page. */
export function RootLayout({ children, sidebarOpen }: RootLayoutProps) {
  return (
    <SidebarProvider
      defaultOpen={sidebarOpen}
      persist={cookiePersist(SIDEBAR_COOKIE)}
      style={SIDEBAR_STYLE}
    >
      <InboxProvider>
        <AppSidebar />
        <SidebarInset className="min-w-0">
          {/* lays out by its own width, as the pages do: the open menu leaves it less */}
          <header className="@container px-4 pt-4">
            <div className="flex items-center gap-2 @xl:gap-3">
              <MenuButton />
              {/* too narrow for them, they take a second line and none leaves the screen */}
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2 @xl:gap-3">
                <NetworkSwitch />
                <LowBalanceBadge />
                <AuthButton />
              </div>
            </div>
          </header>
          {/* one centered column for every page, as tall as the page or the
            screen under the header; min-w-0 lets pages shrink to the screen.
            Pages lay out by its width (`@3xl:` and the rest), not the
            screen's, since the sidebar takes part of the screen. */}
          <div className="@container mx-auto flex w-full max-w-300 min-w-0 flex-1 flex-col px-4">
            <MainnetWarning />
            {children}
          </div>
        </SidebarInset>
        <Composer />
        <CommandMenu />
        <Shortcuts />
      </InboxProvider>
    </SidebarProvider>
  );
}

/** Shows or hides the menu. On a phone, where the menu is out of sight, a dot says that something is unread. */
function MenuButton() {
  const { isMobile } = useSidebar();
  const { unread } = useInbox();
  const hasNews = isMobile && unread > 0;
  return (
    <span className="relative">
      <SidebarTrigger
        aria-label={`Show or hide the menu${hasNews ? `, ${unread} unread in your inbox` : ""}`}
      />
      {hasNews && <UnreadDot className="-top-0.5 -right-0.5" />}
    </span>
  );
}

/**
 * The sidebar: the brand and the New button, the DAO's pages by purpose,
 * then help at the foot. The current page is marked.
 */
function AppSidebar() {
  const { pathname } = useLocation();
  // a link chosen in the phone's drawer closes it
  const { setOpenMobile } = useSidebar();
  const newHref = useComposerHref("quest");
  const link = (item: NavItem, variant?: SidebarLinkProps["variant"]) => (
    <SidebarMenuItem key={item.to}>
      <SidebarLink
        item={item}
        current={isCurrent(item, pathname)}
        onNavigate={() => setOpenMobile(false)}
        variant={variant}
      />
    </SidebarMenuItem>
  );

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/" aria-label="intuition.box DAO, home" />}
              onClick={() => setOpenMobile(false)}
              className="gap-2.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0"
            >
              <Logomark size={22} className="shrink-0 text-contrast" />
              <Wordmark className="text-base text-contrast group-data-[collapsible=icon]:hidden" />
              <span className="group-data-[collapsible=icon]:hidden">
                <ProductBadge />
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {link({ ...NEW, to: newHref }, "outline")}
          <SidebarMenuItem>
            <SidebarSearch />
          </SidebarMenuItem>
          <SidebarInbox
            current={isCurrent(NAV_INBOX, pathname)}
            onNavigate={() => setOpenMobile(false)}
          />
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {NAV_GROUPS.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>{group.items.map((item) => link(item))}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          {/* the two ways in for a newcomer: they stand apart from the pages */}
          {NAV_HELP.map((item) => link(item))}
          {/* what is yours, last and always in view */}
          <SidebarMenuItem className="mt-1">
            <SidebarProfile
              current={
                pathname === "/profile" || pathname.startsWith("/profile/")
              }
              onNavigate={() => setOpenMobile(false)}
            />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** The way to the inbox, and how many of its lines are unread: a number, or a dot while the menu is folded. */
function SidebarInbox({
  current,
  onNavigate,
}: Pick<SidebarLinkProps, "current" | "onNavigate">) {
  const { unread } = useInbox();
  return (
    <SidebarMenuItem>
      <SidebarLink
        item={NAV_INBOX}
        current={current}
        onNavigate={onNavigate}
        note={unread > 0 ? `${unread} unread` : undefined}
      />
      {unread > 0 && (
        <>
          <SidebarMenuBadge aria-hidden className="right-2">
            {unread}
          </SidebarMenuBadge>
          <UnreadDot className="top-2 right-2 hidden group-data-[collapsible=icon]:block" />
        </>
      )}
    </SidebarMenuItem>
  );
}

export interface SidebarLinkProps {
  item: NavItem;
  current: boolean;
  onNavigate: () => void;
  /** The New button stands out with an outline; the pages don't. */
  variant?: "default" | "outline";
  /** What a mark beside it means, for who can't see it: "2 unread". */
  note?: string;
}

/**
 * One page in the sidebar: a link, with its label and its shortcut as a
 * tooltip while the sidebar is folded to icons. Wave UI's SidebarMenuButton
 * drops its `render` when given a `tooltip`, so the link and the tooltip are
 * composed here.
 */
function SidebarLink({
  item,
  current,
  onNavigate,
  variant,
  note,
}: SidebarLinkProps) {
  const { state, isMobile } = useSidebar();
  return (
    <Tooltip>
      <TooltipTrigger>
        <SidebarMenuButton
          render={
            <Link to={item.to} aria-current={current ? "page" : undefined} />
          }
          isActive={current}
          variant={item.tone === "outline" ? "outline" : variant}
          onClick={onNavigate}
          className={
            item.tone === "accent" && !current
              ? "border border-primary/30 bg-primary/10 font-medium text-primary hover:bg-primary/15 hover:text-primary"
              : undefined
          }
        >
          <item.icon aria-hidden />
          <span className="group-data-[collapsible=icon]:sr-only">
            {item.label}
            {note && <span className="sr-only">, {note}</span>}
          </span>
          {item.leaves && (
            <ArrowUpRight
              aria-hidden
              className="ml-auto text-subtle group-data-[collapsible=icon]:hidden"
            />
          )}
        </SidebarMenuButton>
      </TooltipTrigger>
      <TooltipContent side="right" hidden={state !== "collapsed" || isMobile}>
        {item.label} {item.keys && <Keys keys={item.keys} />}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Search, under New: opens the command menu, as ⌘K does, and shows the
 * shortcut beside its label.
 */
function SidebarSearch() {
  const { state, isMobile, setOpenMobile } = useSidebar();
  const shortcut = useShortcutLabel("K");
  return (
    <Tooltip>
      <TooltipTrigger>
        <SidebarMenuButton
          onClick={() => {
            setOpenMobile(false);
            openCommandMenu();
          }}
        >
          <Search aria-hidden />
          <span className="group-data-[collapsible=icon]:sr-only">Search</span>
          {shortcut && (
            <Kbd className="ml-auto group-data-[collapsible=icon]:hidden pointer-coarse:hidden">
              {shortcut}
            </Kbd>
          )}
        </SidebarMenuButton>
      </TooltipTrigger>
      <TooltipContent side="right" hidden={state !== "collapsed" || isMobile}>
        Search {shortcut && <Kbd>{shortcut}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

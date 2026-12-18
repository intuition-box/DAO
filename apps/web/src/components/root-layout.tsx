import type { CSSProperties, ReactNode } from "react";
import { Link, useLocation } from "react-router";

import { Logomark, ProductBadge, Wordmark } from "@intuition-box/ui/brand";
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
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@waveso/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@waveso/ui/tooltip";
import {
  ArrowUpRight,
  BookOpen,
  Calendar,
  ChartPie,
  Gem,
  House,
  Landmark,
  LayoutGrid,
  Link2,
  Megaphone,
  Rocket,
  SquarePen,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { useIsAdmin } from "@/quests/use-is-admin";

import { AuthButton } from "./auth-button";
import { Composer } from "./composer";
import { LowBalanceBadge } from "./low-balance-badge";
import { MainnetWarning, NetworkSwitch } from "./network-switch";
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

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Where this item is the current page, when that is more than its own URL and the ones under it. */
  current?: (path: string) => boolean;
  adminOnly?: boolean;
  /** A call to action stands apart from the pages: tinted, or outlined. */
  tone?: "accent" | "outline";
  /** The link leaves this shell: it wears an arrow. */
  leaves?: boolean;
}

/**
 * The one way to write something new for the DAO, at the top of the menu: it
 * opens the composer over the current page, on a quest proposal.
 */
const NEW = { label: "New proposal", icon: SquarePen } as const;

/** The DAO's pages, by what a member comes for. */
const GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Overview",
    items: [
      { to: "/", label: "Home", icon: House, current: (path) => path === "/" },
      { to: "/activity", label: "Activity", icon: Zap },
    ],
  },
  {
    label: "Vote",
    items: [
      { to: "/quests", label: "Quests", icon: LayoutGrid },
      { to: "/proposals", label: "Proposals", icon: Megaphone },
      { to: "/values", label: "Values", icon: Gem },
    ],
  },
  {
    label: "People",
    items: [
      { to: "/members", label: "Members", icon: Users },
      { to: "/delegations", label: "Delegations", icon: Link2 },
    ],
  },
  {
    label: "Money",
    items: [
      { to: "/treasury", label: "Treasury", icon: Landmark },
      { to: "/budget", label: "Budget", icon: ChartPie },
    ],
  },
  // shown to admins only: a group with no item for you is left out
  {
    label: "Admin",
    items: [
      {
        to: "/schedule",
        label: "Schedule a quest",
        icon: Calendar,
        adminOnly: true,
      },
    ],
  },
];

/** Help, at the foot of the menu. */
const HELP: NavItem[] = [
  { to: "/onboarding", label: "Get started", icon: Rocket, tone: "accent" },
  // laid out by Fumadocs, outside this shell
  { to: "/docs", label: "Docs", icon: BookOpen, tone: "outline", leaves: true },
];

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
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="flex items-center gap-3 px-4 pt-4">
          <SidebarTrigger aria-label="Show or hide the menu" />
          <div className="ml-auto flex items-center gap-3">
            <NetworkSwitch />
            <LowBalanceBadge />
            <AuthButton />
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
    </SidebarProvider>
  );
}

/**
 * The sidebar: the brand and the New button, the DAO's pages by purpose,
 * then help at the foot. The current page is marked.
 */
function AppSidebar() {
  const { isAdmin } = useIsAdmin();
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
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {GROUPS.map((group) => ({
          ...group,
          items: group.items.filter((item) => !item.adminOnly || isAdmin),
        }))
          .filter((group) => group.items.length > 0)
          .map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => link(item))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          {/* the two ways in for a newcomer: they stand apart from the pages */}
          {HELP.map((item) => link(item))}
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

export interface SidebarLinkProps {
  item: NavItem;
  current: boolean;
  onNavigate: () => void;
  /** The New button stands out with an outline; the pages don't. */
  variant?: "default" | "outline";
}

/**
 * One page in the sidebar: a link, with its label as a tooltip while the
 * sidebar is folded to icons. Wave UI's SidebarMenuButton drops its `render`
 * when given a `tooltip`, so the link and the tooltip are composed here.
 */
function SidebarLink({ item, current, onNavigate, variant }: SidebarLinkProps) {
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
        {item.label}
      </TooltipContent>
    </Tooltip>
  );
}

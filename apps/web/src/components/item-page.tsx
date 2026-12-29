import { useRef, type ReactNode, type Ref } from "react";
import { Link } from "react-router";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@waveso/ui/breadcrumb";
import { Skeleton } from "@waveso/ui/skeleton";

import { useArrival } from "@/lib/use-arrival";

import { ButtonLink } from "./button-link";
import { PageTitle } from "./page-title";
import { useIsPeek } from "./peek-context";
import { ViewNote } from "./view";

export interface ItemPageProps {
  /** The page its view is on, for the way back. */
  page: { href: string; label: string };
  title: string;
  /** What stands for it beside its title, an account's face. */
  avatar?: ReactNode;
  description?: string;
  /** Its own picture, above its title. */
  cover?: string;
  /** What one opens or starts from it, "Read the brief". */
  actions?: ReactNode;
  /** What is known of it, as `ItemProperty`s. */
  properties: ReactNode;
  /** What an admin decides of it, under its properties. */
  decision?: ReactNode;
  /** The `ItemSection`s of a long page, for the links beside them. */
  sections?: ReadonlyArray<Pick<ItemSectionProps, "id" | "title">>;
  /** What one does with it, under the description. */
  children: ReactNode;
}

/**
 * An item's own page, laid out as Linear's: what it is, then what one does
 * with it, and its properties in a panel beside them, which stays in view. On
 * a narrow column the properties come between the two. In the peek it is the
 * same without what is a page's, the way back and the browser tab's title.
 */
export function ItemPage(item: ItemPageProps) {
  return useIsPeek() ? <ItemBody {...item} /> : <FullPage {...item} />;
}

function FullPage(item: ItemPageProps) {
  const { page, title } = item;
  const content = useRef<HTMLDivElement>(null);
  useArrival(content);
  return (
    <div className="w-full py-6">
      <PageTitle name={title} />
      <Breadcrumb className="mb-6">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink render={<Link to={page.href} />}>
              {page.label}
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{title}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <ItemBody {...item} contentRef={content} />
    </div>
  );
}

interface ItemBodyProps extends ItemPageProps {
  contentRef?: Ref<HTMLDivElement>;
}

/** The item itself, on its page or in the peek. */
function ItemBody({
  title,
  avatar,
  description,
  cover,
  actions,
  properties,
  decision,
  sections = [],
  children,
  contentRef,
}: ItemBodyProps) {
  const isPeek = useIsPeek();
  // the page behind the peek has its own
  const Heading = isPeek ? "h2" : "h1";
  return (
    // the second row takes what the panel is taller by, so nothing opens under the description
    <div className="grid grid-cols-1 gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:grid-rows-[auto_1fr] @4xl:gap-x-10">
      <header>
        {cover && (
          <img
            src={cover}
            alt=""
            className="mb-6 aspect-3/1 w-full rounded-lg object-cover"
          />
        )}
        <div className="flex items-center gap-4">
          {avatar}
          <Heading
            className={`min-w-0 font-semibold tracking-tight text-contrast ${isPeek ? "text-2xl" : "text-3xl"}`}
          >
            {title}
          </Heading>
        </div>
        {description && (
          <p className="mt-2 max-w-prose text-base leading-relaxed text-pretty whitespace-pre-line text-muted">
            {description}
          </p>
        )}
        {actions && (
          <div className="mt-4 flex flex-wrap gap-2 empty:hidden">
            {actions}
          </div>
        )}
      </header>
      <aside
        aria-label="Properties"
        className="space-y-4 @4xl:sticky @4xl:top-6 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1 @4xl:self-start"
      >
        <div className="space-y-4 rounded-lg bg-secondary/50 p-4 text-sm">
          <dl className="space-y-3">{properties}</dl>
          {decision}
        </div>
        {/* two sections are both in sight, and the peek has the page for the rest */}
        {!isPeek && sections.length > 2 && (
          <nav aria-label="On this page" className="px-4 text-sm">
            <ul className="space-y-1">
              {sections.map((section) => (
                <li key={section.id}>
                  <Link
                    to={`#${section.id}`}
                    className="-mx-2 block rounded-md px-2 py-1 text-muted motion-color hover:bg-highlighted hover:text-contrast focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
                  >
                    {section.title}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </aside>
      {/* what is inside lays out by this column's width, not the page's */}
      <div ref={contentRef} className="@container min-w-0 space-y-12">
        {children}
      </div>
    </div>
  );
}

export interface ItemPageSkeletonProps {
  /** What the item is, until its name is known, "Quest". */
  kind: string;
}

/** The page's shape while its item is read. */
export function ItemPageSkeleton({ kind }: ItemPageSkeletonProps) {
  const body = (
    <div className="grid grid-cols-1 gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:gap-x-10">
      <div className="space-y-3">
        <Skeleton className="h-9 w-80 max-w-full rounded-md" />
        <Skeleton className="h-12 max-w-prose rounded-md" />
      </div>
      <Skeleton className="h-56 rounded-lg @4xl:row-span-2" />
      <Skeleton className="h-72 rounded-lg" />
    </div>
  );
  if (useIsPeek()) return body;
  return (
    <div className="w-full py-6">
      <PageTitle name={kind} />
      <Skeleton className="mb-6 h-5 w-40 rounded-sm" />
      {body}
    </div>
  );
}

export interface MissingItemProps {
  /** What the address doesn't lead to, "No quest at this address". */
  title: string;
  /** The item couldn't be read, rather than found. */
  hasError: boolean;
  /** What the other network offers in place of the hint. */
  children?: ReactNode;
  /** The page its view is on. */
  page: ItemPageProps["page"];
  /** The way to the others. */
  others: { href: string; label: string };
}

/** What an item's page says when there is no item to show. */
export function MissingItem({
  title,
  hasError,
  children,
  page,
  others,
}: MissingItemProps) {
  return (
    <div className="w-full py-6">
      <PageTitle name={page.label} />
      <h1 className="sr-only">{page.label}</h1>
      <ViewNote title={hasError ? "This page couldn’t be loaded" : title}>
        {children ?? (
          <p>
            {hasError
              ? "Check your connection. The page keeps trying."
              : "The link may be cut short, or lead to the other network."}
          </p>
        )}
        <ButtonLink
          to={others.href}
          variant="outline"
          className={children ? "mx-2 mt-4" : "mt-4"}
        >
          {others.label}
        </ButtonLink>
      </ViewNote>
    </div>
  );
}

export interface ItemSectionProps {
  /** Where a link to it leads, `#entries`. */
  id: string;
  title: string;
  /** Beside the title, a control or a figure. */
  aside?: ReactNode;
  children: ReactNode;
}

/** A part of an item's page, with a title and an address of its own. */
export function ItemSection({ id, title, aside, children }: ItemSectionProps) {
  const titleId = `${id}-title`;
  return (
    <section id={id} aria-labelledby={titleId} className="scroll-mt-6">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={titleId} className="text-xl font-semibold text-contrast">
          {title}
        </h2>
        {aside}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export interface ItemPropertyProps {
  label: string;
  children: ReactNode;
}

/** One property in an item's panel: its name, then what it is. */
export function ItemProperty({ label, children }: ItemPropertyProps) {
  return (
    <div className="grid grid-cols-[6.25rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted">{label}</dt>
      <dd className="text-contrast">{children}</dd>
    </div>
  );
}

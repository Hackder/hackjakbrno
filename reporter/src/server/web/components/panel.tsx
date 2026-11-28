import type { PropsWithChildren } from "hono/jsx";
import type { JSX } from "hono/jsx/jsx-runtime";
import { cn } from "../../utils.ts";
import { Icon, type IconKind } from "./icon.tsx";

// The blocks every page is built from: its header, sections, white panels,
// lists of rows in a panel, and the empty state of a list.

/** A white box with a hairline border; `class` pads and lays it out. */
export function Panel({
  class: className,
  children,
}: PropsWithChildren<{ class?: string }>) {
  return (
    <div class={cn("bg-surface rounded-lg border", className)}>{children}</div>
  );
}

/**
 * A part of a panel's content, under a hairline (none on the first part)
 * and a small subheading: things of one kind in one panel.
 */
export function PanelGroup({
  title,
  children,
}: PropsWithChildren<{ title?: string | undefined }>) {
  return (
    <div class="border-t p-4 first:border-t-0 sm:p-5">
      {title !== undefined && (
        <h3 class="text-fg-2 mb-3 text-xs font-medium">{title}</h3>
      )}
      {children}
    </div>
  );
}

/** The grey strip at the foot of a panel or dialog, with its buttons. */
export function PanelFooter({ children }: PropsWithChildren) {
  return (
    <div class="bg-page flex flex-wrap items-center gap-2 rounded-b-lg border-t px-4 py-2.5 sm:px-5">
      {children}
    </div>
  );
}

/** A page's title, a line about it, and its controls on the right. */
export function PageHeader({
  title,
  description,
  children,
}: PropsWithChildren<{ title: string; description?: string }>) {
  return (
    <div class="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div class="min-w-0">
        <h1 class="text-xl font-medium">{title}</h1>
        {description !== undefined && (
          <p class="text-fg-2 mt-1 max-w-2xl text-xs">{description}</p>
        )}
      </div>
      {children}
    </div>
  );
}

/**
 * A titled part of a page: a heading, a line about it, controls on the
 * right (`actions`), then its content. `id` is its anchor.
 */
export function Section({
  id,
  title,
  description,
  actions,
  children,
}: PropsWithChildren<{
  id?: string;
  title: string;
  description?: string;
  actions?: JSX.Element;
}>) {
  return (
    <section id={id} class="scroll-mt-20">
      <div class="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div class="min-w-0">
          <h2 class="text-base font-medium">{title}</h2>
          {description !== undefined && (
            <p class="text-fg-2 mt-0.5 max-w-2xl text-xs">{description}</p>
          )}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/**
 * Rows (<ListRow>, <ListHeading>) in a panel, divided by hairlines, with
 * an optional footer (a pager, the list's actions).
 */
export function List({
  footer,
  children,
}: PropsWithChildren<{ footer?: JSX.Element }>) {
  return (
    <Panel class="overflow-hidden">
      <ul class="divide-y">{children}</ul>
      {footer !== undefined && <PanelFooter>{footer}</PanelFooter>}
    </Panel>
  );
}

/** A heading between a <List>'s rows: a day, a user. */
export function ListHeading({ children }: PropsWithChildren) {
  return (
    <li class="bg-page text-fg-2 flex items-center gap-2 px-4 py-1.5 text-xs font-medium sm:px-5">
      {children}
    </li>
  );
}

/**
 * A row of a <List>: something on the left (an icon or avatar), the title
 * with plain text at its right (`aside`: a time), a line of facts under it
 * ending in the row's tags (`tags`, right-aligned; on a narrow screen they
 * wrap under the facts), and what goes on the right (buttons). With
 * `href` the whole row is a link: its title's, stretched over the row, so
 * a link in its facts or tags (`relative`, to sit above it) is not nested.
 */
export function ListRow({
  id,
  href,
  leading,
  title,
  aside,
  meta,
  tags,
  trailing,
}: {
  id?: string;
  href?: string;
  leading?: JSX.Element;
  title: JSX.Element | string;
  aside?: string;
  meta?: JSX.Element;
  tags?: JSX.Element;
  trailing?: JSX.Element;
}) {
  const content = (
    <>
      {leading}
      <span class="min-w-0 flex-1">
        <span class="flex min-w-0 items-baseline gap-3">
          {href === undefined ? (
            <span class="min-w-0 flex-1">{title}</span>
          ) : (
            <a
              href={href}
              class="min-w-0 flex-1 after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
            >
              {title}
            </a>
          )}
          {aside !== undefined && (
            <span class="text-fg-3 shrink-0 text-xs tabular-nums">{aside}</span>
          )}
        </span>
        {(meta !== undefined || tags !== undefined) && (
          <span class="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            {meta !== undefined && (
              <span class="text-fg-3 text-2xs flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
                {meta}
              </span>
            )}
            {tags !== undefined && (
              <span class="flex flex-wrap items-center gap-1 sm:ml-auto sm:justify-end">
                {tags}
              </span>
            )}
          </span>
        )}
      </span>
      {trailing}
    </>
  );
  const row = "flex items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5";
  return (
    <li id={id}>
      <div
        class={cn(
          row,
          href === undefined
            ? "flex-wrap"
            : "hover:bg-subtle/70 relative transition-colors duration-150",
        )}
      >
        {content}
      </div>
    </li>
  );
}

/** What an empty list shows instead: what is missing and what to do. */
export function EmptyState({
  icon,
  title,
  children,
}: PropsWithChildren<{ icon: IconKind; title: string }>) {
  return (
    <Panel class="flex flex-col items-center px-6 py-14 text-center">
      <span class="bg-subtle text-fg-3 grid size-10 place-items-center rounded-full">
        <Icon icon={icon} class="text-xl" aria-hidden="true" />
      </span>
      <p class="mt-3 font-medium">{title}</p>
      <p class="text-fg-2 mt-1 max-w-sm text-xs">{children}</p>
    </Panel>
  );
}

import type { PropsWithChildren } from "hono/jsx";
import type { JSX } from "hono/jsx/jsx-runtime";
import { cn } from "../../utils.ts";
import { Icon } from "./icon.tsx";
import { Panel } from "./panel.tsx";

// A tree in a panel: collapsible branches (folders with a count) and
// leaves (rows that link somewhere). Which branches are open is the
// page's state; a branch's caret row only asks to flip it (`toggle`).

/** The tree's panel; its children are <TreeBranch>es and <TreeLeaf>s. */
export function Tree({ children }: PropsWithChildren) {
  return (
    <Panel class="p-2 sm:p-3">
      <ul>{children}</ul>
    </Panel>
  );
}

// While files are dragged over a branch, it alone is marked (data-over, the
// innermost one under the pointer); dropped, they fill the first file input
// in it (its row's <FilePicker>) and submit that input's form.
const DRAG_OVER =
  "document.querySelectorAll('li[data-over]').forEach((other) => other === el || other.removeAttribute('data-over')); el.setAttribute('data-over', '')";
const DRAG_LEAVE =
  "el.contains(evt.relatedTarget) || el.removeAttribute('data-over')";
const DROP =
  "el.removeAttribute('data-over'); el.querySelector('input[type=file]').files = evt.dataTransfer.files; el.querySelector('input[type=file]').form.requestSubmit()";

/**
 * A branch: its row (caret, folder, label, count of what is under it, and
 * `actions` on the right) and, while `open`, its children indented under
 * it. `toggle` is the row's click. With `dropFiles`, files dropped
 * anywhere on the branch go to the file input in its `actions`.
 */
export function TreeBranch({
  label,
  count,
  open,
  toggle,
  actions,
  dropFiles = false,
  children,
}: PropsWithChildren<{
  label: string;
  count: number;
  open: boolean;
  toggle: string;
  actions?: JSX.Element | undefined;
  dropFiles?: boolean;
}>) {
  return (
    <li
      data-on:dragover__prevent__stop={dropFiles ? DRAG_OVER : undefined}
      data-on:dragleave__stop={dropFiles ? DRAG_LEAVE : undefined}
      data-on:drop__prevent__stop={dropFiles ? DROP : undefined}
    >
      <div class="group/row hover:bg-subtle/70 drop-over:bg-accent-soft drop-over:ring-accent/40 flex items-center gap-1 rounded-md pr-1 transition-colors duration-150 drop-over:ring-1">
        <button
          type="button"
          aria-expanded={open}
          data-on:click={toggle}
          class="focus-visible:outline-accent flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1.5 pl-1.5 text-left focus-visible:outline-2"
        >
          <Icon
            icon="caret-right"
            aria-hidden="true"
            class={cn(
              "text-fg-3 text-xs transition-transform duration-150 motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
          <Icon
            icon={open ? "folder-open" : "folder"}
            aria-hidden="true"
            class="text-fg-3 text-base"
          />
          <span class="truncate text-sm font-medium">{label}</span>
          <span class="text-fg-3 text-xs tabular-nums">{count}</span>
        </button>
        {/* With a mouse, the actions show on the row's hover or focus. */}
        <span class="pointer-fine:not-group-hover/row:not-focus-within:opacity-0 flex transition-opacity duration-150">
          {actions}
        </span>
      </div>
      {open && <ul class="ml-3 border-l pl-2">{children}</ul>}
    </li>
  );
}

/**
 * A leaf: an icon, its title and a few facts on the right, the row a link
 * to `href`; a `marked` one (a search found it) stands out. `children`
 * open under the row (a form for it).
 */
export function TreeLeaf({
  href,
  leading,
  title,
  marked = false,
  meta,
  children,
}: PropsWithChildren<{
  href: string;
  leading: JSX.Element;
  title: string;
  marked?: boolean;
  meta?: JSX.Element;
}>) {
  return (
    <li>
      <a
        href={href}
        class="hover:bg-subtle/70 flex items-center gap-2.5 rounded-md px-1.5 py-1.5 transition-colors duration-150 focus-visible:-outline-offset-2"
      >
        {leading}
        <span
          class={cn(
            "min-w-0 flex-1 truncate text-sm",
            marked && "text-accent font-medium",
          )}
        >
          {title}
        </span>
        {meta !== undefined && (
          <span class="text-fg-3 text-2xs hidden shrink-0 gap-x-3 sm:flex">
            {meta}
          </span>
        )}
      </a>
      {children}
    </li>
  );
}

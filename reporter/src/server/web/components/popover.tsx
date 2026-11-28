import type { PropsWithChildren } from "hono/jsx";
import { cn } from "../../utils.ts";
import type { Busy } from "../post.ts";
import { Button } from "./form.tsx";
import { Icon, type IconKind } from "./icon.tsx";

// Popovers on the browser's own [popover]: a <Button popover={{ id }}>
// opens one, Esc and a click outside close it, no script. A morph keeps an
// open one open (its state is not an attribute). Anchored ones sit under
// their opener, right edges aligned, and flip above it near the bottom of
// the window, or to its right near the left edge (CSS anchor positioning, the opener being the implicit
// anchor); a dialog sits in the middle over a dimmed page.

const ANCHORED =
  "popover-motion bg-surface text-fg shadow-pop m-0 mt-1.5 max-w-[calc(100vw-2rem)] origin-top-right rounded-lg [inset:auto] [position-area:bottom_span-left] [position-try-fallbacks:flip-block,flip-inline,flip-block_flip-inline]";

/**
 * A button whose action asks first: it opens a small popover saying what
 * will happen, and the action runs from its confirm button, under `busy`.
 */
export function Confirm({
  id,
  label,
  variant = "ghost",
  title,
  description,
  confirmLabel,
  busy,
  action,
}: {
  id: string;
  label: string;
  variant?: "ghost" | "ghost-danger" | "secondary";
  title: string;
  description: string;
  confirmLabel: string;
  busy: Busy;
  action: string;
}) {
  return (
    <>
      <Button
        label={label}
        variant={variant}
        size="sm"
        busy={busy}
        popover={{ id }}
      />
      <div
        id={id}
        popover="auto"
        role="alertdialog"
        aria-labelledby={`${id}-title`}
        class={cn(ANCHORED, "w-72 p-3")}
      >
        <p id={`${id}-title`} class="text-sm font-medium">
          {title}
        </p>
        <p class="text-fg-2 mt-1 text-xs">{description}</p>
        <div class="mt-3 flex justify-end gap-2">
          <Button
            label="Zrušit"
            variant="ghost"
            size="sm"
            popover={{ id, action: "hide" }}
          />
          <Button
            label={confirmLabel}
            variant="danger"
            size="sm"
            busy={busy}
            click={action}
          />
        </div>
      </div>
    </>
  );
}

/** Details under their opener (a button with `popovertarget={id}`). */
export function Popover({
  id,
  label,
  children,
}: PropsWithChildren<{ id: string; label: string }>) {
  return (
    <dialog
      id={id}
      popover="auto"
      aria-label={label}
      class={cn(ANCHORED, "w-72 p-3")}
    >
      {children}
    </dialog>
  );
}

/** A menu under its opener; its items are <MenuItem>s. */
export function Menu({ id, children }: PropsWithChildren<{ id: string }>) {
  return (
    <div id={id} popover="auto" role="menu" class={cn(ANCHORED, "w-60 p-1")}>
      {children}
    </div>
  );
}

/** A link of a <Menu>, or with `click` a button running that action. */
export function MenuItem({
  icon,
  label,
  href,
  click,
}: {
  icon: IconKind;
  label: string;
  href?: string;
  click?: string;
}) {
  const classes =
    "text-fg hover:bg-subtle flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm transition-colors duration-150 focus-visible:-outline-offset-2";
  const content = (
    <>
      <Icon icon={icon} class="text-fg-3 text-base" aria-hidden="true" />
      {label}
    </>
  );
  return href === undefined ? (
    <button type="button" role="menuitem" class={classes} data-on:click={click}>
      {content}
    </button>
  ) : (
    <a href={href} role="menuitem" class={classes}>
      {content}
    </a>
  );
}

/** A dialog in the middle of the window, its content under a title bar. */
export function Dialog({
  id,
  title,
  children,
}: PropsWithChildren<{ id: string; title: string }>) {
  return (
    <dialog
      id={id}
      popover="auto"
      aria-labelledby={`${id}-title`}
      class="popover-motion bg-surface text-fg shadow-dialog backdrop:bg-fg/30 m-auto w-[28rem] max-w-[calc(100vw-2rem)] rounded-lg"
    >
      <div class="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 id={`${id}-title`} class="text-base font-medium">
          {title}
        </h2>
        <Button
          label="Zavřít"
          variant="ghost"
          size="sm"
          popover={{ id, action: "hide" }}
        />
      </div>
      {children}
    </dialog>
  );
}

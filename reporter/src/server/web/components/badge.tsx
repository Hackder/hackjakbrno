import type { PropsWithChildren } from "hono/jsx";
import { Icon, type IconKind } from "./icon.tsx";

// The one tag of the portal: a role, "Toto zařízení", a count. Every
// variant has the same shape and a 1px border in a tint of its own text
// colour (`ring-current/20`); only the colours differ. `outline` has no
// fill: something tentative, like the model's suggested priority.

const BADGE = {
  neutral: "bg-subtle text-fg-2",
  outline: "text-fg-2",
  accent: "bg-accent-soft text-accent",
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  danger: "bg-danger-soft text-danger",
};

export type BadgeVariant = keyof typeof BADGE;

export function Badge({
  variant,
  icon,
  title,
  children,
}: PropsWithChildren<{
  variant: BadgeVariant;
  icon?: IconKind;
  title?: string;
}>) {
  return (
    <span
      title={title}
      class={`text-2xs inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 font-medium whitespace-nowrap tabular-nums ring-1 ring-current/20 ring-inset ${BADGE[variant]}`}
    >
      {icon !== undefined && <Icon icon={icon} aria-hidden="true" />}
      {children}
    </span>
  );
}

/** "PK" of "MUDr. Petr Křápek": the first letters of the last two words. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((word) => word !== "" && !word.endsWith("."))
    .slice(-2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
}

/** A person's initials in a circle; `self` (who is signed in) in the accent. */
export function Avatar({ name, self }: { name: string; self: boolean }) {
  return (
    <span
      aria-hidden="true"
      class={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-medium ${self ? "bg-accent-soft text-accent" : "bg-subtle text-fg-2"}`}
    >
      {initials(name)}
    </span>
  );
}

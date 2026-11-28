import type { PropsWithChildren } from "hono/jsx";

// A segmented control: a few exclusive choices side by side (a time range,
// a playback speed). The choices are links (`aria-current="page"` on the
// chosen one) or buttons (`aria-pressed`), each with SEGMENT's classes.

export const SEGMENT =
  "text-fg-2 hover:text-fg aria-pressed:bg-surface aria-pressed:text-fg aria-[current=page]:bg-surface aria-[current=page]:text-fg inline-flex h-7 cursor-pointer items-center justify-center rounded-[5px] px-2.5 whitespace-nowrap transition-[color,background-color,box-shadow] duration-150 aria-pressed:font-medium aria-pressed:shadow-[0_0_0_1px_var(--color-line),0_1px_2px_rgb(26_34_43/0.06)] aria-[current=page]:font-medium aria-[current=page]:shadow-[0_0_0_1px_var(--color-line),0_1px_2px_rgb(26_34_43/0.06)]";

export function Segmented({
  label,
  children,
}: PropsWithChildren<{ label: string }>) {
  return (
    <fieldset class="bg-subtle ring-line m-0 inline-flex min-w-0 rounded-md p-0.5 text-xs ring-1 ring-inset">
      <legend class="sr-only">{label}</legend>
      {children}
    </fieldset>
  );
}

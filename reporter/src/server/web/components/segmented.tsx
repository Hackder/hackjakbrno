import type { PropsWithChildren } from "hono/jsx";

// A segmented control: a few exclusive choices side by side (a time range,
// a playback speed, a form's choice). The choices are links
// (`aria-current="page"` on the chosen one), buttons (`aria-pressed`) or
// labels around a radio (<ChoiceField> in ./form.tsx), each with SEGMENT's
// classes (`chosen:` in input.css).

export const SEGMENT =
  "text-fg-2 hover:text-fg chosen:bg-surface chosen:text-fg chosen:font-medium chosen:shadow-[0_0_0_1px_var(--color-line),0_1px_2px_rgb(26_34_43/0.06)] has-focus-visible:ring-accent/25 inline-flex h-7 cursor-pointer items-center justify-center rounded-[5px] px-2.5 whitespace-nowrap transition-[color,background-color,box-shadow] duration-150 has-focus-visible:ring-3";

export function Segmented({
  label,
  children,
}: PropsWithChildren<{ label: string }>) {
  return (
    <fieldset class="bg-subtle ring-line m-0 inline-flex min-w-0 shrink-0 rounded-md p-0.5 text-xs ring-1 ring-inset">
      <legend class="sr-only">{label}</legend>
      {children}
    </fieldset>
  );
}

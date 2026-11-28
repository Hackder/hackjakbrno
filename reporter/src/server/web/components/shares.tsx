import { cn } from "../../utils.ts";

// Shares of a whole as quiet horizontal bars: a label, a bar and the
// percentage per row (a model's probabilities). Grey bars; the `strong`
// row (the chosen one) in the accent.

export interface Share {
  label: string;
  /** From 0 to 1. */
  share: number;
  strong?: boolean;
}

/** "62,5 %". */
export function percent(share: number): string {
  return share.toLocaleString("cs-CZ", {
    style: "percent",
    maximumFractionDigits: 1,
  });
}

export function Shares({ label, shares }: { label: string; shares: Share[] }) {
  return (
    <dl
      aria-label={label}
      class="grid grid-cols-[4.5rem_minmax(0,1fr)_3.25rem] items-center gap-x-3 gap-y-1.5 text-xs"
    >
      {shares.map((row) => (
        <div key={row.label} class="contents">
          <dt class={row.strong === true ? "text-fg font-medium" : "text-fg-2"}>
            {row.label}
          </dt>
          <dd class="bg-subtle h-1.5 overflow-hidden rounded-full">
            <progress
              value={row.share}
              max={1}
              aria-label={row.label}
              class={cn(
                "[&::-webkit-progress-bar]:bg-subtle block h-full w-full appearance-none bg-transparent",
                row.strong === true
                  ? "[&::-moz-progress-bar]:bg-accent [&::-webkit-progress-value]:bg-accent"
                  : "[&::-moz-progress-bar]:bg-fg-3/60 [&::-webkit-progress-value]:bg-fg-3/60",
              )}
            />
          </dd>
          <dd class="text-fg-2 text-right tabular-nums">
            {percent(row.share)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

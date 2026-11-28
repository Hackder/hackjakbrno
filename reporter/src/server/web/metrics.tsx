import type { Account, InstanceMetrics, MetricsMinute } from "../state.ts";
import { LivePage } from "./layout.tsx";

// The metrics page (/metrics): the last hour of requests per NIS instance,
// one bar per minute, successes under failures, and below the users with a
// failure that minute. Many users failing at once is an outage; one user
// failing is that user's problem. Inline SVG, no chart library; deeper
// questions go to SQL on `metric_events`.

export const METRICS_MINUTES = 60;

function minuteLabel(minute: MetricsMinute): string {
  return minute.start
    .toZonedDateTimeISO("Europe/Prague")
    .toLocaleString("cs-CZ", { hour: "numeric", minute: "2-digit" });
}

// A bar per minute, 10 units wide, in a box stretched to the page width.
function Bars({
  minutes,
  height,
  parts,
}: {
  minutes: MetricsMinute[];
  height: number;
  parts: { value: (minute: MetricsMinute) => number; class: string }[];
}) {
  const max = Math.max(
    1,
    ...minutes.map((minute) =>
      parts.reduce((sum, part) => sum + part.value(minute), 0),
    ),
  );
  return (
    <div class="flex gap-2">
      <svg
        viewBox={`0 0 ${minutes.length * 10} ${height}`}
        preserveAspectRatio="none"
        class="bg-muted w-full rounded"
        height={height}
        aria-hidden="true"
      >
        {minutes.map((minute, index) => {
          let top = height;
          return (
            <g key={minute.start.epochMilliseconds}>
              <title>{`${minuteLabel(minute)}: ${minute.ok} v pořádku, ${minute.failed} chybných, ${minute.failingClients} uživatelů s chybou`}</title>
              {/* Full height, so the whole column shows the title. */}
              <rect
                x={index * 10}
                y={0}
                width={10}
                height={height}
                class="fill-transparent"
              />
              {parts.map((part) => {
                const barHeight = (part.value(minute) / max) * height;
                top -= barHeight;
                return (
                  <rect
                    key={part.class}
                    x={index * 10 + 1}
                    y={top}
                    width={8}
                    height={barHeight}
                    class={part.class}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
      <span class="text-muted-foreground w-10 shrink-0 text-xs tabular-nums">
        {max}
      </span>
    </div>
  );
}

export function MetricsPage({
  account,
  instances,
}: {
  account: Account | null;
  instances: InstanceMetrics[];
}) {
  return (
    <LivePage
      account={account}
      class="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10"
    >
      <h1 class="text-2xl font-semibold tracking-tight">Provoz NIS</h1>
      <p class="text-muted-foreground mt-1 text-sm">
        Požadavky NIS za poslední hodinu po minutách:{" "}
        <span class="text-primary">v pořádku</span>,{" "}
        <span class="text-destructive">chybné</span> a pod nimi{" "}
        <span class="text-warning">uživatelé s chybou</span>. Stav při načtení
        stránky.
      </p>
      {instances.length === 0 && (
        <p class="bg-card mt-6 rounded-lg border px-6 py-16 text-center">
          Za poslední hodinu žádné požadavky.
        </p>
      )}
      {instances.map(({ instance, minutes }) => (
        <section
          key={instance}
          class="bg-card mt-6 flex flex-col gap-2 rounded-lg border p-4"
        >
          <h2 class="font-medium">{instance ?? "Neznámá instance"}</h2>
          <Bars
            minutes={minutes}
            height={140}
            parts={[
              { value: (minute) => minute.ok, class: "fill-primary/50" },
              { value: (minute) => minute.failed, class: "fill-destructive" },
            ]}
          />
          <Bars
            minutes={minutes}
            height={40}
            parts={[
              {
                value: (minute) => minute.failingClients,
                class: "fill-warning",
              },
            ]}
          />
          <div class="text-muted-foreground mr-12 flex justify-between text-xs tabular-nums">
            {[0, METRICS_MINUTES / 2, METRICS_MINUTES - 1].map((index) => {
              const minute = minutes[index];
              return minute === undefined ? null : (
                <span key={index}>{minuteLabel(minute)}</span>
              );
            })}
          </div>
        </section>
      ))}
    </LivePage>
  );
}

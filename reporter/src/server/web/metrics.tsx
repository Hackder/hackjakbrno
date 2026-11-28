import type { Account, InstanceMetrics, MetricsMinute } from "../state.ts";
import { Icon } from "./components/icon.tsx";
import { EmptyState, PageHeader, Panel } from "./components/panel.tsx";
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
        class="bg-page w-full rounded"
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
      <span class="text-fg-3 text-2xs w-10 shrink-0 tabular-nums">{max}</span>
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
    <LivePage account={account} nav="metrics">
      <PageHeader
        title="Provoz"
        description="Požadavky na NIS z prohlížečů s rozšířením za poslední hodinu, po minutách: šedé v pořádku, červené chybné, pod nimi oranžově uživatelé s chybou. Stav při načtení stránky."
      />
      {instances.length === 0 && (
        <EmptyState icon="pulse" title="Za poslední hodinu žádné požadavky">
          Rozšíření posílá požadavky NIS každých 10 sekund, dokud je v
          prohlížeči otevřený Chameleon.
        </EmptyState>
      )}
      <div class="flex flex-col gap-4">
        {instances.map(({ instance, minutes }) => {
          const failed = minutes.reduce(
            (sum, minute) => sum + minute.failed,
            0,
          );
          const total = minutes.reduce(
            (sum, minute) => sum + minute.ok + minute.failed,
            0,
          );
          return (
            <Panel key={instance} class="flex flex-col gap-2 p-4 sm:p-5">
              <div class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <h2 class="flex items-center gap-2 font-medium">
                  <Icon
                    icon="hard-drives"
                    class="text-fg-3"
                    aria-hidden="true"
                  />
                  {instance ?? "Neznámá instance"}
                </h2>
                <span class="text-fg-3 text-xs tabular-nums">
                  {`${total.toLocaleString("cs-CZ")} požadavků`}
                </span>
                <span
                  class={`text-xs tabular-nums ${failed > 0 ? "text-danger" : "text-fg-3"}`}
                >
                  {`${failed.toLocaleString("cs-CZ")} chybných`}
                </span>
              </div>
              <Bars
                minutes={minutes}
                height={140}
                parts={[
                  { value: (minute) => minute.ok, class: "fill-line-strong" },
                  { value: (minute) => minute.failed, class: "fill-danger" },
                ]}
              />
              <Bars
                minutes={minutes}
                height={40}
                parts={[
                  {
                    value: (minute) => minute.failingClients,
                    class: "fill-warn",
                  },
                ]}
              />
              <div class="text-fg-3 text-2xs mr-12 flex justify-between tabular-nums">
                {[0, METRICS_MINUTES / 2, METRICS_MINUTES - 1].map((index) => {
                  const minute = minutes[index];
                  return minute === undefined ? null : (
                    <span key={index}>{minuteLabel(minute)}</span>
                  );
                })}
              </div>
            </Panel>
          );
        })}
      </div>
    </LivePage>
  );
}

import {
  type Account,
  type InstanceMetrics,
  METRIC_FAILURES,
  type MetricFailure,
  type MetricsBucket,
  type MetricsOverview,
} from "../state.ts";
import { Badge } from "./components/badge.tsx";
import { Icon } from "./components/icon.tsx";
import {
  EmptyState,
  List,
  ListRow,
  PageHeader,
  Panel,
  Section,
} from "./components/panel.tsx";
import { SEGMENT, Segmented } from "./components/segmented.tsx";
import { percent } from "./components/shares.tsx";
import { LivePage } from "./layout.tsx";
import type { MetricsFilter } from "./session.ts";

// The metrics page (/metrics, "Provoz"): what the NIS requests did in the
// browsers with the extension, for hospital IT. The filter is in the URL
// (links, so a view can be shared): a time range, an instance, a request,
// which failures count. On top the totals, then each instance's failure
// rate over time, then the failing requests (many users failing at once is
// an outage, one user is that user's problem) and the slowest ones.
// Inline SVG, no chart library; everything is aggregated in SQL
// (`metricsOverview` in state.ts).

const ZONE = "Europe/Prague";

/** The time ranges, in the order of their buttons. */
export const METRICS_RANGE_KEYS = ["15m", "1h", "24h"] as const;
export type MetricsRange = (typeof METRICS_RANGE_KEYS)[number];

/** Each range's button and its buckets on the time axis. */
export const METRICS_RANGES = {
  "15m": {
    label: "15 min",
    bucketMs: 30_000,
    buckets: 30,
    per: "po půlminutách",
  },
  "1h": { label: "1 h", bucketMs: 60_000, buckets: 60, per: "po minutách" },
  "24h": {
    label: "24 h",
    bucketMs: 30 * 60_000,
    buckets: 48,
    per: "po půlhodinách",
  },
} satisfies Record<
  MetricsRange,
  { label: string; bucketMs: number; buckets: number; per: string }
>;

/** Each failure kind's button, and what its failures are called. */
const FAILURES = {
  all: { label: "Všechny chyby", failed: "chybných" },
  "5xx": { label: "5xx", failed: "s chybou serveru (5xx)" },
  "4xx": { label: "4xx", failed: "odmítnutých (4xx)" },
  network: { label: "Bez odpovědi", failed: "bez odpovědi" },
} satisfies Record<MetricFailure, { label: string; failed: string }>;

/** From this many users with the same failure in 5 minutes, an outage. */
const OUTAGE_USERS = 3;

/** The page's URL with this filter; the defaults are left out. */
export function metricsUrl({
  range,
  instance,
  name,
  failure,
}: MetricsFilter): string {
  const query = new URLSearchParams();
  if (range !== "1h") {
    query.set("range", range);
  }
  if (instance !== null) {
    query.set("instance", instance);
  }
  if (name !== null) {
    query.set("name", name);
  }
  if (failure !== "all") {
    query.set("failure", failure);
  }
  const search = query.toString();
  return search === "" ? "/metrics" : `/metrics?${search}`;
}

/** A word's Czech forms: 1, 2-4, 5 and more. */
interface Forms {
  one: string;
  few: string;
  many: string;
}

/** "3 uživatelé", "5 uživatelů". */
function counted(value: number, forms: Forms): string {
  const form = new Intl.PluralRules("cs-CZ").select(value);
  const word = form === "one" || form === "few" ? forms[form] : forms.many;
  return `${value.toLocaleString("cs-CZ")} ${word}`;
}

function users(value: number): string {
  return counted(value, {
    one: "uživatel",
    few: "uživatelé",
    many: "uživatelů",
  });
}

function requestsLabel(value: number): string {
  return counted(value, {
    one: "požadavek",
    few: "požadavky",
    many: "požadavků",
  });
}

function failureRate(failed: number, requests: number): string {
  return requests === 0 ? "–" : percent(failed / requests);
}

/** "840 ms", "2,3 s". */
function durationLabel(ms: number): string {
  return ms < 1000
    ? `${ms} ms`
    : `${(ms / 1000).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} s`;
}

function clockTime(instant: Temporal.Instant): string {
  return instant
    .toZonedDateTimeISO(ZONE)
    .toLocaleString("cs-CZ", { hour: "numeric", minute: "2-digit" });
}

/** What IT calls the NIS instances (page origins); others show their host. */
const INSTANCE_NAMES = new Map([
  ["http://localhost:5173", "chameleon-a.nis.mou.cz"],
  ["http://127.0.0.1:5173", "chameleon-b.nis.mou.cz"],
]);

export function instanceName(instance: string | null): string {
  return instance === null
    ? "Neznámá instance"
    : (INSTANCE_NAMES.get(instance) ?? URL.parse(instance)?.host ?? instance);
}

function byName(a: string | null, b: string | null): number {
  return instanceName(a).localeCompare(instanceName(b), "cs");
}

/** One of the figures on top: a label, a big number, a line under it. */
function Figure({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <Panel class="px-4 py-3 sm:px-5">
      <p class="text-fg-2 text-xs">{label}</p>
      <p class="mt-1 text-2xl font-medium tabular-nums">{value}</p>
      <p class="text-fg-3 text-2xs mt-0.5 tabular-nums">{note}</p>
    </Panel>
  );
}

/**
 * Bars over the buckets, 10 units wide in a box stretched to the page
 * width; `value` from 0 to `max`, the scale's top at the right. A
 * bucket's title (the browser's tooltip) covers its whole column.
 */
function Bars({
  buckets,
  height,
  max,
  maxLabel,
  value,
  barClass,
  baseline,
}: {
  buckets: MetricsBucket[];
  height: number;
  max: number;
  maxLabel: string;
  value: (bucket: MetricsBucket) => number;
  barClass: string;
  /** A tick under buckets with requests, so 0 % differs from no data. */
  baseline: boolean;
}) {
  return (
    <div class="flex gap-2">
      <svg
        viewBox={`0 0 ${buckets.length * 10} ${height}`}
        preserveAspectRatio="none"
        class="bg-page w-full rounded"
        height={height}
        aria-hidden="true"
      >
        {buckets.map((bucket, index) => {
          const barHeight = (Math.min(value(bucket), max) / max) * height;
          return (
            <g key={bucket.start.epochMilliseconds}>
              <title>{`${clockTime(bucket.start)}: ${requestsLabel(bucket.requests)}, ${bucket.failed} chybných (${failureRate(bucket.failed, bucket.requests)}), ${users(bucket.failingClients)} s chybou`}</title>
              <rect
                x={index * 10}
                y={0}
                width={10}
                height={height}
                class="fill-transparent"
              />
              {baseline && bucket.requests > 0 && (
                <rect
                  x={index * 10 + 1}
                  y={height - 2}
                  width={8}
                  height={2}
                  class="fill-line-strong"
                />
              )}
              <rect
                x={index * 10 + 1}
                y={height - barHeight}
                width={8}
                height={barHeight}
                class={barClass}
              />
            </g>
          );
        })}
      </svg>
      <span class="text-fg-3 text-2xs w-10 shrink-0 tabular-nums">
        {maxLabel}
      </span>
    </div>
  );
}

/** An instance's failure rate over time, and its requests under it. */
function InstanceChart({
  filter,
  metrics: { instance, buckets },
  rateMax,
}: {
  filter: MetricsFilter;
  metrics: InstanceMetrics;
  /** The rate scale's top, the same for every instance. */
  rateMax: number;
}) {
  const requests = buckets.reduce((sum, bucket) => sum + bucket.requests, 0);
  const failed = buckets.reduce((sum, bucket) => sum + bucket.failed, 0);
  const most = Math.max(...buckets.map((bucket) => bucket.requests));
  return (
    <div class="flex flex-col gap-2 border-t p-4 first:border-t-0 sm:p-5">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 class="flex items-center gap-2 text-sm font-medium">
          <Icon icon="hard-drives" class="text-fg-3" aria-hidden="true" />
          {instance === null || filter.instance !== null ? (
            instanceName(instance)
          ) : (
            <a
              href={metricsUrl({ ...filter, instance })}
              class="hover:text-accent hover:underline"
            >
              {instanceName(instance)}
            </a>
          )}
        </h3>
        <span class="text-fg-3 text-xs tabular-nums">
          {requestsLabel(requests)}
        </span>
        <span
          class={`text-xs tabular-nums ${failed > 0 ? "text-danger" : "text-fg-3"}`}
        >
          {`${failed.toLocaleString("cs-CZ")} ${FAILURES[filter.failure].failed} · ${failureRate(failed, requests)}`}
        </span>
      </div>
      <Bars
        buckets={buckets}
        height={96}
        max={rateMax}
        maxLabel={percent(rateMax)}
        value={(bucket) =>
          bucket.requests === 0 ? 0 : bucket.failed / bucket.requests
        }
        barClass="fill-danger"
        baseline
      />
      <Bars
        buckets={buckets}
        height={28}
        max={Math.max(1, most)}
        maxLabel={String(most)}
        value={(bucket) => bucket.requests}
        barClass="fill-line-strong"
        baseline={false}
      />
      <div class="text-fg-3 text-2xs mr-12 flex justify-between tabular-nums">
        {[0, Math.floor(buckets.length / 2), buckets.length - 1].map(
          (index) => {
            const bucket = buckets[index];
            return bucket === undefined ? null : (
              <span key={index}>{clockTime(bucket.start)}</span>
            );
          },
        )}
      </div>
    </div>
  );
}

/**
 * How a failure hit: many users at once is an outage; else it is the
 * trouble of the users who had it.
 */
function ReachBadge({
  failingClients,
  peakClients,
}: {
  failingClients: number;
  peakClients: number;
}) {
  return peakClients >= OUTAGE_USERS ? (
    <Badge
      variant="danger"
      icon="users-three"
      title={`Až ${users(peakClients)} během 5 minut: spíš výpadek než potíž jednoho počítače`}
    >
      {`Výpadek · ${users(failingClients)}`}
    </Badge>
  ) : (
    <Badge
      variant="neutral"
      icon="user"
      title="Nikdy ne více uživatelům naráz: spíš potíž jejich počítače nebo postupu"
    >
      {failingClients === 1 ? "Jeden uživatel" : users(failingClients)}
    </Badge>
  );
}

function RequestName({ name }: { name: string }) {
  return <span class="block truncate font-mono text-xs">{name}</span>;
}

export function MetricsPage({
  account,
  filter,
  overview: { instanceOptions, totals, instances, requests },
}: {
  account: Account | null;
  filter: MetricsFilter;
  overview: MetricsOverview;
}) {
  const { failed: failedWord, label: failureLabel } = FAILURES[filter.failure];
  // The rate scale: the first of these above every bucket's rate.
  const highest = Math.max(
    0,
    ...instances.flatMap(({ buckets }) =>
      buckets.map((bucket) =>
        bucket.requests === 0 ? 0 : bucket.failed / bucket.requests,
      ),
    ),
  );
  const rateMax = [0.05, 0.1, 0.25, 0.5, 1].find((top) => top >= highest) ?? 1;
  // Outages first, by how many users they hit at once.
  const failing = requests
    .filter((request) => request.failed > 0)
    .toSorted((a, b) =>
      b.peakClients === a.peakClients
        ? b.failingClients - a.failingClients
        : b.peakClients - a.peakClients,
    )
    .slice(0, 20);
  const slowest = requests
    .flatMap(({ p95Ms, ...request }) =>
      p95Ms === null ? [] : [{ ...request, p95Ms }],
    )
    .toSorted((a, b) => b.p95Ms - a.p95Ms)
    .slice(0, 8);
  return (
    <LivePage account={account} nav="metrics">
      <PageHeader
        title="Provoz"
        description="Požadavky Chameleonu na server z prohlížečů s rozšířením. Když stejný požadavek selhává více uživatelům naráz, jde spíš o výpadek než o potíž jednoho počítače. Stav při načtení stránky."
      />
      <div class="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Segmented label="Časový rozsah">
          {METRICS_RANGE_KEYS.map((range) => (
            <a
              key={range}
              href={metricsUrl({ ...filter, range })}
              aria-current={range === filter.range ? "page" : undefined}
              class={SEGMENT}
            >
              {METRICS_RANGES[range].label}
            </a>
          ))}
        </Segmented>
        {/* Long origins scroll on a phone rather than widen the page. */}
        {instanceOptions.length > 1 && (
          <div class="max-w-full overflow-x-auto">
            <Segmented label="Instance">
              {[null, ...instanceOptions.toSorted(byName)].map((instance) => (
                <a
                  key={instance ?? ""}
                  href={metricsUrl({ ...filter, instance })}
                  aria-current={
                    instance === filter.instance ? "page" : undefined
                  }
                  class={SEGMENT}
                >
                  {instance === null
                    ? "Všechny instance"
                    : instanceName(instance)}
                </a>
              ))}
            </Segmented>
          </div>
        )}
        <Segmented label="Které chyby počítat">
          {METRIC_FAILURES.map((failure) => (
            <a
              key={failure}
              href={metricsUrl({ ...filter, failure })}
              aria-current={failure === filter.failure ? "page" : undefined}
              class={SEGMENT}
            >
              {FAILURES[failure].label}
            </a>
          ))}
        </Segmented>
        {filter.name !== null && (
          <span class="bg-subtle ring-line flex h-8 min-w-0 items-center gap-2 rounded-md pr-1 pl-2.5 text-xs ring-1 ring-inset">
            <span class="text-fg-3">Požadavek</span>
            <span class="truncate font-mono">{filter.name}</span>
            <a
              href={metricsUrl({ ...filter, name: null })}
              title="Zrušit filtr požadavku"
              class="text-fg-3 hover:text-fg hover:bg-surface grid size-6 place-items-center rounded"
            >
              <Icon icon="x" aria-hidden="true" />
            </a>
          </span>
        )}
      </div>
      {totals.requests === 0 ? (
        <EmptyState icon="pulse" title="V tomto rozsahu žádné požadavky">
          Rozšíření posílá požadavky NIS každých 10 sekund, dokud je v
          prohlížeči otevřený Chameleon. Zkuste delší rozsah nebo zrušte filtr.
        </EmptyState>
      ) : (
        <div class="flex flex-col gap-8">
          <div class="grid gap-3 sm:grid-cols-3">
            <Figure
              label="Požadavky"
              value={totals.requests.toLocaleString("cs-CZ")}
              note={`${users(totals.clients)} celkem`}
            />
            <Figure
              label="Chybovost"
              value={failureRate(totals.failed, totals.requests)}
              note={`${totals.failed.toLocaleString("cs-CZ")} ${failedWord}`}
            />
            <Figure
              label="Uživatelé s chybou"
              value={totals.failingClients.toLocaleString("cs-CZ")}
              note={`z ${totals.clients.toLocaleString("cs-CZ")} celkem`}
            />
          </div>
          <Section
            title="Chybovost v čase"
            description={`Podíl chybných požadavků ${METRICS_RANGES[filter.range].per}${filter.failure === "all" ? "" : ` (jen ${failureLabel})`}, pod ním šedě počet požadavků. Detail ukáže najetí myší.`}
          >
            <Panel>
              {instances
                .toSorted((a, b) => byName(a.instance, b.instance))
                .map((metrics) => (
                  <InstanceChart
                    key={metrics.instance ?? ""}
                    filter={filter}
                    metrics={metrics}
                    rateMax={rateMax}
                  />
                ))}
            </Panel>
          </Section>
          <Section
            title="Selhávající požadavky"
            description={`Nahoře ty, které selhaly nejvíce uživatelům naráz; od ${OUTAGE_USERS} uživatelů během 5 minut jde o výpadek. Kliknutím stránku zúžíte na jeden požadavek.`}
          >
            {failing.length === 0 ? (
              <Panel class="text-fg-2 px-4 py-3 text-xs sm:px-5">
                {`Žádný požadavek v tomto rozsahu neselhal (${failureLabel}).`}
              </Panel>
            ) : (
              <List>
                {failing.map((request) => (
                  <ListRow
                    key={request.name}
                    href={metricsUrl({ ...filter, name: request.name })}
                    title={<RequestName name={request.name} />}
                    aside={
                      request.lastFailure === null
                        ? undefined
                        : `naposledy ${clockTime(request.lastFailure)}`
                    }
                    meta={
                      <>
                        <span class="text-danger">
                          {`${counted(request.failed, { one: "chyba", few: "chyby", many: "chyb" })} z ${request.requests.toLocaleString("cs-CZ")}`}
                        </span>
                        <span>
                          {failureRate(request.failed, request.requests)}
                        </span>
                        {request.p95Ms !== null && (
                          <span>{`p95 ${durationLabel(request.p95Ms)}`}</span>
                        )}
                      </>
                    }
                    tags={
                      <ReachBadge
                        failingClients={request.failingClients}
                        peakClients={request.peakClients}
                      />
                    }
                  />
                ))}
              </List>
            )}
          </Section>
          {slowest.length > 0 && filter.name === null && (
            <Section
              title="Nejpomalejší požadavky"
              description="Podle 95. percentilu doby odpovědi (p95): 95 % požadavků bylo rychlejších."
            >
              <List>
                {slowest.map((request) => (
                  <ListRow
                    key={request.name}
                    href={metricsUrl({ ...filter, name: request.name })}
                    title={<RequestName name={request.name} />}
                    aside={`p95 ${durationLabel(request.p95Ms)}`}
                    meta={
                      <>
                        <span>{requestsLabel(request.requests)}</span>
                        <span
                          class={request.failed > 0 ? "text-danger" : undefined}
                        >
                          {`${failureRate(request.failed, request.requests)} ${failedWord}`}
                        </span>
                      </>
                    }
                  />
                ))}
              </List>
            </Section>
          )}
        </div>
      )}
    </LivePage>
  );
}

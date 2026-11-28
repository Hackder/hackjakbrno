import type { PropsWithChildren } from "hono/jsx";
import { patientLabel } from "../../shared/report.ts";
import { deviceLabel } from "../auth/devices.ts";
import type {
  Account,
  AttachmentInfo,
  FailingAround,
  Report,
  SimilarReport,
} from "../state.ts";
import type { Classification } from "../triage/classify.ts";
import { PRIORITIES } from "../triage/decision.ts";
import { exhaustiveCheck } from "../utils.ts";
import { Badge } from "./components/badge.tsx";
import { Button } from "./components/form.tsx";
import { Icon } from "./components/icon.tsx";
import {
  EmptyState,
  List,
  ListHeading,
  ListRow,
  PageHeader,
  Panel,
  Section,
} from "./components/panel.tsx";
import { Popover } from "./components/popover.tsx";
import { SEGMENT, Segmented } from "./components/segmented.tsx";
import { percent, Shares } from "./components/shares.tsx";
import { Thumbnails } from "./components/thumbnails.tsx";
import { LivePage } from "./layout.tsx";
import { metricsUrl } from "./metrics.tsx";
import { Replay } from "./replay.tsx";
import type { ReportsFilter } from "./session.ts";

// The portal's two report pages: the list (/), a page of the reports in a
// time range, and one report with its replay (/reports/:id). Like every
// page they are one function of state, rendered on load and again on every
// change over the tab's /updates stream, so a report sent from the
// extension shows up in every open tab at once, and so does the model's
// priority suggestion when it follows. The list's filter and page are in
// the URL (links, so Back and a bookmark keep them).

const ZONE = "Europe/Prague";

export const PAGE_SIZE = 50;

/** The list's time ranges, in the order of their buttons. */
export const REPORT_RANGES = ["today", "7", "30", "all"] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];

/** Each range's button and how many days back it starts; null: all. */
const RANGES = {
  today: { label: "Dnes", days: 1 },
  "7": { label: "7 dní", days: 7 },
  "30": { label: "30 dní", days: 30 },
  all: { label: "Vše", days: null },
} satisfies Record<ReportRange, { label: string; days: number | null }>;

/** The first instant of the range: midnight, `days` - 1 days ago. Null: all. */
export function rangeStart(
  range: ReportRange,
  now: Temporal.Instant,
): Temporal.Instant | null {
  const { days } = RANGES[range];
  if (days === null) {
    return null;
  }
  return now
    .toZonedDateTimeISO(ZONE)
    .toPlainDate()
    .subtract({ days: days - 1 })
    .toZonedDateTime(ZONE)
    .toInstant();
}

/** The list's URL with this filter; the defaults are left out. */
function listUrl({ range, onlyErrors, page }: ReportsFilter): string {
  const query = new URLSearchParams();
  if (range !== "7") {
    query.set("range", range);
  }
  if (onlyErrors) {
    query.set("errors", "1");
  }
  if (page > 1) {
    query.set("page", String(page));
  }
  const search = query.toString();
  return search === "" ? "/" : `/?${search}`;
}

function dayOf(instant: Temporal.Instant): Temporal.PlainDate {
  return instant.toZonedDateTimeISO(ZONE).toPlainDate();
}

/** "Dnes", "Včera", "Středa 26. listopadu" (with the year if not this one). */
function dayLabel(day: Temporal.PlainDate, today: Temporal.PlainDate): string {
  if (day.equals(today)) {
    return "Dnes";
  }
  if (day.equals(today.subtract({ days: 1 }))) {
    return "Včera";
  }
  const label = day.toLocaleString("cs-CZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: day.year === today.year ? undefined : "numeric",
  });
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
}

/** "22. listopadu – 28. listopadu", or "dnes, 28. listopadu". */
function rangeLabel(
  start: Temporal.Instant | null,
  today: Temporal.PlainDate,
): string {
  function date(day: Temporal.PlainDate): string {
    return day.toLocaleString("cs-CZ", { day: "numeric", month: "long" });
  }
  if (start === null) {
    return "Všechna hlášení";
  }
  const first = dayOf(start);
  return first.equals(today)
    ? `dnes, ${date(today)}`
    : `${date(first)} – ${date(today)}`;
}

function clockTime(instant: Temporal.Instant): string {
  return instant
    .toZonedDateTimeISO(ZONE)
    .toLocaleString("cs-CZ", { hour: "numeric", minute: "2-digit" });
}

/** "27. 11. 2026 14:32:05". */
function fullTime(instant: Temporal.Instant): string {
  return instant.toZonedDateTimeISO(ZONE).toLocaleString("cs-CZ", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** "1:30", the recording's length. */
function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The NIS instance a report came from: its page's host. */
function hostOf(url: string): string {
  return URL.parse(url)?.host ?? url;
}

function screenOf(report: Report): string {
  return report.pageTitle === "" ? "Bez názvu" : report.pageTitle;
}

/** ALVAO's own tag of a ticket: "T48213SD". */
function ticketTag(ticketId: number): string {
  return `T${String(ticketId)}SD`;
}

/** The ticket's page in ALVAO's web app (a setting, "" when not set). */
function ticketUrl(alvaoWebUrl: string, ticketId: number): string {
  return `${alvaoWebUrl.replace(/\/$/, "")}/Ticket/${String(ticketId)}`;
}

/**
 * That the server has yet to create the report's ticket (it retries until
 * ALVAO takes it). Nothing once the ticket is filed, the normal state.
 */
function TicketBadge({ ticketId }: { ticketId: number | null }) {
  return ticketId === null ? (
    <Badge variant="warn" icon="clock" title="Tiket v ALVAO ještě nevznikl">
      Čeká na odeslání
    </Badge>
  ) : null;
}

/** What a report's recording holds: errors, failed requests, its length. */
function ReportBadges({ report }: { report: Report }) {
  return (
    <span class="flex shrink-0 flex-wrap items-center gap-1">
      {report.consoleErrors > 0 && (
        <Badge variant="danger" icon="bug" title="Chyby konzole">
          {report.consoleErrors}
        </Badge>
      )}
      {report.failedRequests > 0 && (
        <Badge variant="warn" icon="wifi-x" title="Neúspěšné požadavky">
          {report.failedRequests}
        </Badge>
      )}
      <Badge variant="neutral" icon="play" title="Délka záznamu">
        {duration(report.durationMs)}
      </Badge>
    </span>
  );
}

/**
 * The model's priority suggestion (outlined, quiet on purpose) or where it
 * stands. Nothing for a report from before triage.
 */
function PriorityBadge({ report }: { report: Report }) {
  switch (report.triageStatus) {
    case null:
      return null;
    case "pending":
      return (
        <Badge
          variant="outline"
          icon="hourglass"
          title="Model hlášení posuzuje"
        >
          Posuzuje se
        </Badge>
      );
    case "unavailable":
      return (
        <Badge
          variant="outline"
          icon="prohibit"
          title="Model nebyl dostupný; prioritu stanoví ONIS v ALVAO."
        >
          Bez návrhu
        </Badge>
      );
    case "done":
      return report.suggestedPriority === null ? null : (
        <Badge
          variant="outline"
          icon="sparkle"
          title="Návrh modelu; konečnou prioritu stanoví ONIS v ALVAO."
        >
          {`${report.suggestedPriority} · návrh`}
        </Badge>
      );
    default:
      return exhaustiveCheck(report.triageStatus);
  }
}

function ReportRow({
  report,
  alvaoWebUrl,
}: {
  report: Report;
  alvaoWebUrl: string;
}) {
  const title = report.title ?? report.message;
  const empty = title.trim() === "";
  return (
    <ListRow
      id={`report-${report.id}`}
      href={`/reports/${report.id}`}
      title={
        <span
          class={`block max-sm:line-clamp-2 sm:truncate ${empty ? "text-fg-3 italic" : ""}`}
        >
          {empty ? "Bez popisu, jen záznam" : title}
        </span>
      }
      aside={clockTime(report.createdAt)}
      meta={
        <>
          <span class="text-fg-2 flex min-w-0 items-center gap-1">
            <Icon icon="browser" aria-hidden="true" />
            <span class="truncate">{screenOf(report)}</span>
          </span>
          <span class="max-md:hidden">{hostOf(report.pageUrl)}</span>
          <span class="max-md:hidden">{deviceLabel(report.userAgent)}</span>
          {report.ticketId !== null &&
            (alvaoWebUrl === "" ? (
              <span class="tabular-nums" title="Tiket v ALVAO">
                {ticketTag(report.ticketId)}
              </span>
            ) : (
              <a
                href={ticketUrl(alvaoWebUrl, report.ticketId)}
                target="_blank"
                rel="noopener noreferrer"
                title="Otevřít tiket v ALVAO"
                class="hover:text-accent relative tabular-nums hover:underline"
              >
                {ticketTag(report.ticketId)}
              </a>
            ))}
        </>
      }
      tags={
        <>
          <PriorityBadge report={report} />
          <ReportBadges report={report} />
          {report.ticketId === null && (
            <span class="ml-1">
              <TicketBadge ticketId={report.ticketId} />
            </span>
          )}
        </>
      }
    />
  );
}

export function ReportsPage({
  account,
  filter,
  reports,
  total,
  alvaoWebUrl,
}: {
  account: Account | null;
  filter: ReportsFilter;
  reports: Report[];
  total: number;
  /** ALVAO's web app (a setting), for the tickets' links; "": no links. */
  alvaoWebUrl: string;
}) {
  const now = Temporal.Now.instant();
  const today = dayOf(now);
  const first = (filter.page - 1) * PAGE_SIZE;
  const days = Map.groupBy(reports, (report) =>
    dayOf(report.createdAt).toString(),
  );
  return (
    <LivePage account={account} nav="reports">
      <PageHeader
        title="Hlášení"
        description="Co lékaři a sestry nahlásili z Chameleonu, se záznamem toho, co dělali před nahlášením."
      />
      <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented label="Časový rozsah">
          {REPORT_RANGES.map((range) => (
            <a
              key={range}
              href={listUrl({ ...filter, range, page: 1 })}
              aria-current={range === filter.range ? "page" : undefined}
              class={SEGMENT}
            >
              {RANGES[range].label}
            </a>
          ))}
        </Segmented>
        <a
          href={listUrl({ ...filter, onlyErrors: !filter.onlyErrors, page: 1 })}
          role="switch"
          aria-checked={filter.onlyErrors ? "true" : "false"}
          class="group text-fg-2 hover:text-fg flex items-center gap-2 rounded-md text-xs transition-colors duration-150"
        >
          <span class="bg-line-strong group-aria-checked:bg-accent relative inline-block h-4.5 w-8 shrink-0 rounded-full transition-colors duration-150 after:absolute after:top-0.5 after:left-0.5 after:size-3.5 after:rounded-full after:bg-white after:shadow-[0_1px_2px_rgb(26_34_43/0.25)] after:transition-transform after:duration-150 group-aria-checked:after:translate-x-3.5" />
          Jen s chybami
        </a>
        <span class="text-fg-3 text-xs tabular-nums sm:ml-auto">
          {rangeLabel(rangeStart(filter.range, now), today)}
        </span>
      </div>
      {total === 0 ? (
        <EmptyState icon="tray" title="V tomto rozsahu nic nepřišlo">
          {filter.range === "all" && !filter.onlyErrors
            ? "Když někdo v Chameleonu nahlásí problém tlačítkem rozšíření, objeví se tady i se záznamem toho, co dělal."
            : "Zkuste delší časový rozsah nebo vypněte „Jen s chybami“."}
        </EmptyState>
      ) : (
        <List
          footer={
            <>
              <span class="text-fg-2 text-xs tabular-nums">
                {`${first + 1}–${first + reports.length} z ${total.toLocaleString("cs-CZ")}`}
              </span>
              <Button
                label="Předchozí"
                icon="caret-left"
                variant="secondary"
                size="sm"
                class="ml-auto"
                href={listUrl({ ...filter, page: filter.page - 1 })}
                disabled={filter.page === 1}
              />
              <Button
                label="Další"
                trailingIcon="caret-right"
                variant="secondary"
                size="sm"
                href={listUrl({ ...filter, page: filter.page + 1 })}
                disabled={first + PAGE_SIZE >= total}
              />
            </>
          }
        >
          {[...days].flatMap(([day, dayReports]) => [
            <ListHeading key={day}>
              {dayLabel(Temporal.PlainDate.from(day), today)}
            </ListHeading>,
            ...dayReports.map((report) => (
              <ReportRow
                key={report.id}
                report={report}
                alvaoWebUrl={alvaoWebUrl}
              />
            )),
          ])}
        </List>
      )}
    </LivePage>
  );
}

/** The one ProbabilityPanel of a page: the report's, or the test's. */
const PROBABILITIES_ID = "model-probabilities";

/**
 * The model's suggestion with its probability and, in a popover by it,
 * all four levels' probabilities, the share outside them, model and
 * latency (internal, D7: only ONIS sees them, for checking the model).
 * Also the result of "Otestovat" in Nastavení.
 */
export function ProbabilityPanel({
  probabilities,
  outsideMass,
  priority,
  model,
  latencyMs,
}: Classification) {
  return (
    <div class="flex items-center gap-2">
      <p class="flex items-baseline gap-1.5 text-sm">
        <span class="text-fg-3 text-xs">Návrh modelu</span>
        <span class="font-medium">{priority}</span>
        <span class="text-fg-2 tabular-nums">
          {percent(probabilities[priority])}
        </span>
      </p>
      <button
        type="button"
        popovertarget={PROBABILITIES_ID}
        aria-label="Pravděpodobnosti modelu"
        title="Pravděpodobnosti modelu"
        class="text-fg-3 hover:text-fg hover:bg-subtle grid size-6 cursor-pointer place-items-center rounded-md transition-colors duration-150"
      >
        <Icon icon="info" class="text-base" aria-hidden="true" />
      </button>
      <Popover id={PROBABILITIES_ID} label="Pravděpodobnosti modelu">
        <p class="mb-2.5 text-xs font-medium">Pravděpodobnosti modelu</p>
        <Shares
          label="Pravděpodobnosti modelu"
          shares={PRIORITIES.map((level) => ({
            label: level,
            share: probabilities[level],
            strong: level === priority,
          }))}
        />
        <p class="text-fg-3 text-2xs border-line mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2.5 tabular-nums">
          <span>{`Mimo štítky ${percent(outsideMass)}`}</span>
          <span>{model}</span>
          <span>{`${latencyMs} ms`}</span>
        </p>
      </Popover>
    </div>
  );
}

/** Where the model's suggestion stands when it has none to show. */
function triageNote(report: Report): string {
  switch (report.triageStatus) {
    case null:
      return "Hlášení je starší než návrhy priority.";
    case "pending":
      return "Model hlášení posuzuje…";
    case "unavailable":
      return "Model nebyl dostupný; prioritu stanoví ONIS v ALVAO.";
    case "done":
      return "Model návrh nevrátil.";
    default:
      return exhaustiveCheck(report.triageStatus);
  }
}

/**
 * The report's priority: the model's suggestion and, beside it, the
 * ticket's priority in ALVAO, where ONIS sets the final one.
 */
function PriorityPanel({
  report,
  alvaoPriority,
}: {
  report: Report;
  /** Null: ALVAO failed; undefined: no ticket yet or no answer yet. */
  alvaoPriority: string | null | undefined;
}) {
  const {
    triageStatus,
    suggestedPriority,
    triageProbabilities,
    triageOutsideMass,
    triageModel,
    triageLatencyMs,
  } = report;
  const suggested =
    triageStatus === "done" &&
    suggestedPriority !== null &&
    triageProbabilities !== null;
  return (
    <Panel>
      <div class="flex flex-col gap-3 p-4 sm:p-5">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="text-sm font-medium">Priorita</h2>
          {alvaoPriority === null && (
            <span class="text-fg-3 text-xs">ALVAO nedostupné</span>
          )}
          {alvaoPriority !== null && alvaoPriority !== undefined && (
            <span class="text-sm" title="Priorita tiketu v ALVAO">
              <span class="text-fg-3 text-xs">V ALVAO </span>
              <span class="font-medium">{alvaoPriority}</span>
            </span>
          )}
        </div>
        {suggested ? (
          <ProbabilityPanel
            priority={suggestedPriority}
            probabilities={triageProbabilities}
            outsideMass={triageOutsideMass ?? 0}
            model={triageModel ?? ""}
            latencyMs={triageLatencyMs ?? 0}
          />
        ) : (
          <p class="text-fg-2 text-xs">{triageNote(report)}</p>
        )}
      </div>
    </Panel>
  );
}

/**
 * Reports like this one (src/server/search/): what someone may
 * have reported already, why it matched, when, from which screen, and its
 * ALVAO ticket.
 */
function SimilarPanel({
  similar,
  alvaoWebUrl,
}: {
  similar: SimilarReport[];
  alvaoWebUrl: string;
}) {
  return (
    <Section
      title="Podobná hlášení"
      description="Nahoře hlášení se stejnou chybou, pak s podobným popisem nebo podobnou chybou."
    >
      {similar.length === 0 ? (
        <Panel class="text-fg-2 px-4 py-3 text-xs sm:px-5">
          Žádné podobné hlášení.
        </Panel>
      ) : (
        <List>
          {similar.map(({ report, reason, score }) => (
            <ListRow
              key={report.id}
              title={
                <a
                  href={`/reports/${report.id}`}
                  class="hover:text-accent block truncate hover:underline"
                >
                  {(report.title ?? report.message).trim() === ""
                    ? "Bez popisu, jen záznam"
                    : (report.title ?? report.message)}
                </a>
              }
              meta={
                <>
                  <span class="flex min-w-0 items-center gap-1">
                    <Icon icon="browser" aria-hidden="true" />
                    <span class="truncate">{screenOf(report)}</span>
                  </span>
                  <span class="tabular-nums">{fullTime(report.createdAt)}</span>
                </>
              }
              trailing={
                <span class="flex shrink-0 items-center gap-2">
                  {reason === "exact" ? (
                    <Badge
                      variant="warn"
                      title="Stejná chybová hláška a stejný neúspěšný požadavek"
                    >
                      stejná chyba
                    </Badge>
                  ) : (
                    <Badge
                      variant="accent"
                      title="Podobnost; stejná obrazovka přidává 5 bodů"
                    >
                      {reason === "description"
                        ? "podobný popis"
                        : "podobná chyba"}{" "}
                      {percent(score)}
                    </Badge>
                  )}
                  {report.ticketId !== null && alvaoWebUrl !== "" ? (
                    <Button
                      label={ticketTag(report.ticketId)}
                      icon="arrow-square-out"
                      variant="secondary"
                      size="sm"
                      href={ticketUrl(alvaoWebUrl, report.ticketId)}
                      external
                    />
                  ) : (
                    <TicketBadge ticketId={report.ticketId} />
                  )}
                </span>
              }
            />
          ))}
        </List>
      )}
    </Section>
  );
}

function Fact({ label, children }: PropsWithChildren<{ label: string }>) {
  return (
    <>
      <dt class="text-fg-3">{label}</dt>
      <dd class="min-w-0 break-words">{children}</dd>
    </>
  );
}

export function ReportPage({
  account,
  report,
  alvaoPriority,
  similar,
  attachments,
  alvaoWebUrl,
  failingBefore,
}: {
  account: Account | null;
  report: Report | null;
  /** The ticket's priority in ALVAO (PriorityPanel). */
  alvaoPriority: string | null | undefined;
  /** Null: the search failed (IRIS did not answer). */
  similar: SimilarReport[] | null;
  /** The images the user attached to it. */
  attachments: AttachmentInfo[];
  /** ALVAO's web app (a setting), for the ticket's link; "": no link. */
  alvaoWebUrl: string;
  /** The request that failed most widely just before it (metrics). */
  failingBefore: FailingAround | null;
}) {
  return (
    <LivePage account={account} nav="reports">
      <a
        href="/"
        class="text-fg-2 hover:text-fg -ml-1 inline-flex items-center gap-1 rounded px-1 text-xs transition-colors duration-150"
      >
        <Icon icon="caret-left" aria-hidden="true" />
        Hlášení
      </a>
      {report === null ? (
        <EmptyState icon="tray" title="Hlášení neexistuje">
          Mohlo být smazáno, nebo je odkaz neúplný.
        </EmptyState>
      ) : (
        <>
          <div class="mt-3 mb-6">
            <h1 class="max-w-3xl text-xl leading-snug font-medium text-pretty whitespace-pre-line">
              {report.title ??
                (report.message.trim() === "" ? (
                  <span class="text-fg-3 italic">Bez popisu, jen záznam</span>
                ) : (
                  report.message
                ))}
            </h1>
            <p class="text-fg-2 mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span class="flex items-center gap-1">
                <Icon icon="browser" class="text-fg-3" aria-hidden="true" />
                {screenOf(report)}
              </span>
              <span class="flex items-center gap-1 tabular-nums">
                <Icon icon="clock" class="text-fg-3" aria-hidden="true" />
                {fullTime(report.createdAt)}
              </span>
              <ReportBadges report={report} />
              <TicketBadge ticketId={report.ticketId} />
              {report.ticketId !== null && alvaoWebUrl !== "" && (
                <Button
                  label="Otevřít v ALVAO"
                  icon="arrow-square-out"
                  variant="secondary"
                  size="sm"
                  href={ticketUrl(alvaoWebUrl, report.ticketId)}
                  external
                />
              )}
            </p>
            {/* Under the model's title, the user's own words. */}
            {report.title !== null && (
              <p class="mt-4 max-w-3xl text-sm text-pretty whitespace-pre-line">
                {report.message.trim() === "" ? (
                  <span class="text-fg-3 italic">Bez popisu, jen záznam</span>
                ) : (
                  report.message
                )}
              </p>
            )}
            {/* One user is the report; more is likely an outage. */}
            {failingBefore !== null && failingBefore.failingClients > 1 && (
              <p class="text-fg-2 mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <Icon icon="users-three" class="text-warn" aria-hidden="true" />
                <span>
                  {"V 10 minutách před nahlášením selhal požadavek "}
                  <span class="font-mono">{failingBefore.name}</span>
                  {` na této instanci ${failingBefore.failingClients} uživatelům.`}
                </span>
                <a
                  href={metricsUrl({
                    range:
                      Temporal.Now.instant()
                        .since(report.createdAt)
                        .total("minutes") < 50
                        ? "1h"
                        : "24h",
                    instance: failingBefore.instance,
                    name: failingBefore.name,
                    failure: "all",
                  })}
                  class="text-accent hover:underline"
                >
                  Zobrazit v Provozu
                </a>
              </p>
            )}
          </div>
          <Replay eventsUrl={`/reports/${report.id}/events`} />
          {attachments.length > 0 && (
            <Panel class="mt-6 p-4 sm:p-5">
              <h2 class="mb-3 text-sm font-medium">
                {`Přiložené obrázky (${String(attachments.length)})`}
              </h2>
              <Thumbnails
                images={attachments.map((attachment) => ({
                  src: `/reports/${String(report.id)}/attachments/${String(attachment.id)}`,
                  name: attachment.name,
                }))}
              />
            </Panel>
          )}
          {report.hint?.status === "hint" && (
            <Panel class="mt-6 p-4 sm:p-5">
              <h2 class="text-sm font-medium">Uživateli bylo navrženo</h2>
              <p class="mt-2 max-w-3xl text-sm text-pretty">
                {report.hint.text}
              </p>
              {report.hint.steps.length > 0 && (
                <ol class="text-fg-2 mt-2 max-w-3xl list-decimal pl-5 text-xs">
                  {report.hint.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              )}
              {report.hint.manuals.length > 0 && (
                <p class="text-fg-2 mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  {report.hint.manuals.map((manual) => (
                    <a
                      key={manual.url}
                      href={manual.url}
                      class="text-accent hover:underline"
                    >
                      {manual.label === ""
                        ? manual.title
                        : `${manual.title}, ${manual.label}`}
                    </a>
                  ))}
                </p>
              )}
            </Panel>
          )}
          <div class="mt-6 grid items-start gap-6 lg:grid-cols-2">
            <Panel class="p-4 sm:p-5">
              <h2 class="text-sm font-medium">Kontext</h2>
              <dl class="mt-3 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
                <Fact label="Hlášení č.">
                  <span class="tabular-nums">{report.id}</span>
                </Fact>
                <Fact label="Obrazovka">{screenOf(report)}</Fact>
                <Fact label="Adresa">
                  <a
                    href={report.pageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-accent hover:underline"
                  >
                    {report.pageUrl}
                  </a>
                </Fact>
                <Fact label="Uživatel NIS">
                  {report.nisUser === "" ? "neznámý" : report.nisUser}
                  {report.nisDepartment === ""
                    ? ""
                    : `, oddělení ${report.nisDepartment}`}
                </Fact>
                {patientLabel(report) !== "" && (
                  <Fact label="Pacient">{patientLabel(report)}</Fact>
                )}
                <Fact label="Prohlížeč">
                  <span title={report.userAgent}>
                    {deviceLabel(report.userAgent)}
                  </span>
                </Fact>
                {report.reporterName !== null && (
                  <>
                    <Fact label="Nahlásil(a)">
                      {`${report.reporterName} (${report.reporterLogin ?? ""}), ${report.reporterRole ?? ""}`}
                    </Fact>
                    <Fact label="Pracoviště">
                      {report.reporterDepartment ?? ""}
                    </Fact>
                    <Fact label="Stanice">
                      {report.reporterWorkstation ?? ""}
                    </Fact>
                    <Fact label="Verze NIS">{report.nisVersion ?? ""}</Fact>
                  </>
                )}
              </dl>
            </Panel>
            <PriorityPanel report={report} alvaoPriority={alvaoPriority} />
          </div>
          {similar !== null && (
            <div class="mt-8">
              <SimilarPanel similar={similar} alvaoWebUrl={alvaoWebUrl} />
            </div>
          )}
        </>
      )}
    </LivePage>
  );
}

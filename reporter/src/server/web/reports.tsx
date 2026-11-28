import type { JSX } from "hono/jsx/jsx-runtime";
import { deviceLabel } from "../auth/devices.ts";
import type { Account, Report } from "../state.ts";
import type { Classification } from "../triage/classify.ts";
import { PRIORITIES, type Priority } from "../triage/decision.ts";
import { cn, exhaustiveCheck } from "../utils.ts";
import { BusyLabel } from "./components/busy.tsx";
import { Icon } from "./components/icon.tsx";
import { LivePage } from "./layout.tsx";
import { Replay } from "./replay.tsx";
import { busy } from "./post.ts";

// The portal's two pages: every report (/), and one report with its replay
// (/reports/:id). Like every page they are one function of state, rendered
// on load and again on every change over the tab's /updates stream, so a
// report sent from the extension shows up in every open tab at once, and
// so does the model's priority suggestion when it follows.

const ZONE = "Europe/Prague";

/** "dnes 14:32", "včera 9:05", or "25. 11. 14:32" (with the year if not this one). */
function shortTime(instant: Temporal.Instant, now: Temporal.Instant): string {
  const at = instant.toZonedDateTimeISO(ZONE);
  const today = now.toZonedDateTimeISO(ZONE).toPlainDate();
  const time = at.toLocaleString("cs-CZ", {
    hour: "numeric",
    minute: "2-digit",
  });
  const day = at.toPlainDate();
  if (day.equals(today)) {
    return `dnes ${time}`;
  }
  if (day.equals(today.subtract({ days: 1 }))) {
    return `včera ${time}`;
  }
  const date = at.toLocaleString("cs-CZ", {
    day: "numeric",
    month: "numeric",
    year: day.year === today.year ? undefined : "numeric",
  });
  return `${date} ${time}`;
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

export function ReportsPage({
  account,
  reports,
}: {
  account: Account | null;
  reports: Report[];
}) {
  const now = Temporal.Now.instant();
  return (
    <LivePage
      account={account}
      class="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10"
    >
      <div class="flex items-baseline justify-between gap-4">
        <h1 class="text-2xl font-semibold tracking-tight">
          Nahlášené problémy
        </h1>
        <p class="text-muted-foreground text-sm tabular-nums">
          {`${reports.length} hlášení`}
        </p>
      </div>
      {reports.length === 0 ? (
        <div class="bg-card mt-6 rounded-lg border px-6 py-16 text-center">
          <Icon icon="tray" class="text-muted-foreground text-3xl" />
          <p class="mt-3 font-medium">Zatím žádná hlášení</p>
          <p class="text-muted-foreground mx-auto mt-1 max-w-md text-sm">
            Když někdo v NIS nahlásí problém tlačítkem rozšíření, objeví se tady
            i se záznamem toho, co dělal.
          </p>
        </div>
      ) : (
        <ul class="bg-card mt-6 divide-y overflow-hidden rounded-lg border">
          {reports.map((report) => (
            <li key={report.id} id={`report-${report.id}`}>
              <a
                href={`/reports/${report.id}`}
                class="hover:bg-accent focus-visible:bg-accent grid gap-x-6 gap-y-1 px-4 py-3.5 outline-none sm:grid-cols-[8.5rem_1fr_auto] sm:px-5"
              >
                <span class="text-muted-foreground text-sm tabular-nums sm:pt-px">
                  {shortTime(report.createdAt, now)}
                </span>
                <span class="min-w-0">
                  {report.message.trim() === "" ? (
                    <span class="text-muted-foreground italic">bez popisu</span>
                  ) : (
                    <span class="line-clamp-2 font-medium">
                      {report.message}
                    </span>
                  )}
                  <span class="text-muted-foreground mt-0.5 flex min-w-0 gap-3 text-sm">
                    <span class="text-foreground/80 shrink-0">
                      {report.pageTitle === "" ? "Bez názvu" : report.pageTitle}
                    </span>
                    <span class="truncate">{report.pageUrl}</span>
                  </span>
                </span>
                <span class="sm:pt-px">
                  <PriorityMark report={report} />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </LivePage>
  );
}

const BADGE =
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap";

/** Each level's color, most severe the loudest. */
const PRIORITY_TONE = {
  Kritická: "text-destructive border-destructive/50",
  Vysoká: "text-warning border-warning/60",
  Střední: "text-primary border-primary/50",
  Nízká: "text-muted-foreground border-input",
} satisfies Record<Priority, string>;

/**
 * The model's suggestion, or where it stands. Dashed: only a suggestion
 * until ONIS sets the final priority.
 */
function Suggestion({ report }: { report: Report }) {
  const priority = report.suggestedPriority;
  switch (report.triageStatus) {
    case null:
      return null;
    case "pending":
      return (
        <span class={cn(BADGE, "text-muted-foreground border-dashed")}>
          <Icon icon="hourglass" aria-hidden="true" />
          čeká na model
        </span>
      );
    case "unavailable":
      return (
        <span
          class={cn(BADGE, "text-muted-foreground border-dashed")}
          title="Prioritu stanoví ONIS ručně."
        >
          <Icon icon="prohibit" aria-hidden="true" />
          model nedostupný
        </span>
      );
    case "done":
      return priority === null ? null : (
        <span
          class={cn(BADGE, "border-dashed", PRIORITY_TONE[priority])}
          title="Návrh modelu; konečnou prioritu stanoví ONIS."
        >
          <Icon icon="sparkle" aria-hidden="true" />
          {`návrh: ${priority}`}
        </span>
      );
    default:
      return exhaustiveCheck(report.triageStatus);
  }
}

/** The list's mark: ONIS's final priority (solid) once set, else the suggestion. */
function PriorityMark({ report }: { report: Report }) {
  if (report.finalPriority === null) {
    return <Suggestion report={report} />;
  }
  return (
    <span
      class={cn(
        BADGE,
        "bg-card font-semibold",
        PRIORITY_TONE[report.finalPriority],
      )}
      title="Priorita stanovená ONIS"
    >
      <Icon icon="check" aria-hidden="true" />
      {report.finalPriority}
    </span>
  );
}

/**
 * The report's priority: ONIS's final choice (buttons, one per level, and
 * one to take it back) and the model's suggestion with its probabilities.
 * The probabilities are internal (D7): only ONIS sees them, for checking
 * the model.
 */
function PrioritySection({ report }: { report: Report }) {
  const {
    triageStatus,
    suggestedPriority,
    triageProbabilities,
    triageOutsideMass,
    triageModel,
    triageLatencyMs,
  } = report;
  return (
    <section aria-labelledby="priority-title" class="mt-10">
      <h2 id="priority-title" class="text-lg font-semibold">
        Priorita
      </h2>
      <div class="mt-4 grid gap-8 md:grid-cols-2">
        <fieldset>
          <legend class="text-muted-foreground text-sm">
            Konečná priorita (ONIS)
          </legend>
          <div class="mt-2 flex flex-wrap gap-2">
            {[...PRIORITIES, null].map((level) => {
              const pressed = report.finalPriority === level;
              const action = busy("final", String(report.id), level ?? "none");
              return (
                <button
                  key={level ?? "none"}
                  type="button"
                  aria-pressed={pressed ? "true" : "false"}
                  class={cn(
                    "inline-flex h-8 items-center rounded-md border px-3 text-sm font-medium transition-colors",
                    pressed
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background hover:bg-accent border-input",
                    !pressed && level !== null && PRIORITY_TONE[level],
                  )}
                  data-on:click={action.post("/actions/set-final-priority", [
                    ["report", String(report.id)],
                    ["priority", level ?? "none"],
                  ])}
                  data-attr:aria-busy={action.aria}
                >
                  <BusyLabel label={level ?? "Nestanoveno"} />
                </button>
              );
            })}
          </div>
          <p class="text-muted-foreground mt-2 text-xs">
            Dočasně, než bude napojeno ALVAO.
          </p>
        </fieldset>
        <div>
          <h3 class="text-muted-foreground text-sm">Návrh modelu</h3>
          <div class="mt-2">
            {triageStatus === null ? (
              <span class="text-muted-foreground text-sm">
                Hlášení je starší než návrhy priority.
              </span>
            ) : (
              <Suggestion report={report} />
            )}
          </div>
          {triageStatus === "done" &&
            suggestedPriority !== null &&
            triageProbabilities !== null && (
              <ProbabilityPanel
                priority={suggestedPriority}
                probabilities={triageProbabilities}
                outsideMass={triageOutsideMass ?? 0}
                model={triageModel ?? ""}
                latencyMs={triageLatencyMs ?? 0}
              />
            )}
        </div>
      </div>
    </section>
  );
}

/** The model's distribution, its outside mass, model and latency (internal, D7). */
export function ProbabilityPanel({
  probabilities,
  outsideMass,
  priority,
  model,
  latencyMs,
}: Classification) {
  return (
    <div class="bg-muted mt-4 rounded-lg border p-4">
      <p class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
        Interní: pravděpodobnosti modelu
      </p>
      <dl class="mt-3 grid grid-cols-[5rem_1fr_3.5rem] items-center gap-x-3 gap-y-2 text-sm">
        {PRIORITIES.map((level) => {
          const share = probabilities[level];
          return (
            <div key={level} class="contents">
              <dt class={cn(level === priority && "font-semibold")}>{level}</dt>
              <dd>
                <progress
                  value={share}
                  max={1}
                  aria-label={level}
                  class="bg-border [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:bg-primary block h-1.5 w-full appearance-none overflow-hidden rounded-full"
                />
              </dd>
              <dd class="text-right tabular-nums">{percent(share)}</dd>
            </div>
          );
        })}
      </dl>
      <p class="text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
        <span>{`Mimo štítky: ${percent(outsideMass)}`}</span>
        <span>{`Model: ${model}`}</span>
        <span>{`Doba: ${latencyMs} ms`}</span>
      </p>
    </div>
  );
}

/** "62,5 %". */
function percent(share: number): string {
  return share.toLocaleString("cs-CZ", {
    style: "percent",
    maximumFractionDigits: 1,
  });
}

interface FactProps {
  label: string;
  children: string | JSX.Element;
}

function Fact({ label, children }: FactProps) {
  return (
    <div class="min-w-0">
      <dt class="text-muted-foreground text-sm">{label}</dt>
      <dd class="mt-0.5 break-words">{children}</dd>
    </div>
  );
}

export function ReportPage({
  account,
  report,
}: {
  account: Account | null;
  report: Report | null;
}) {
  return (
    <LivePage
      account={account}
      class="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10"
    >
      <a
        href="/"
        class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm transition-colors"
      >
        <Icon icon="arrow-left" aria-hidden="true" />
        Všechna hlášení
      </a>
      {report === null ? (
        <p class="mt-6">Hlášení neexistuje.</p>
      ) : (
        <>
          <p class="text-muted-foreground mt-6 text-sm tabular-nums">
            Hlášení č. {report.id}
          </p>
          <h1 class="mt-1 max-w-3xl text-2xl font-semibold tracking-tight whitespace-pre-line">
            {report.message.trim() === "" ? (
              <span class="text-muted-foreground font-normal italic">
                Bez popisu
              </span>
            ) : (
              report.message
            )}
          </h1>
          <dl class="mt-6 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <Fact label="Nahlášeno">
              <span class="tabular-nums">{fullTime(report.createdAt)}</span>
            </Fact>
            <Fact label="Obrazovka">
              {report.pageTitle === "" ? "Bez názvu" : report.pageTitle}
            </Fact>
            <Fact label="Adresa">
              <a
                href={report.pageUrl}
                target="_blank"
                rel="noreferrer"
                class="text-primary hover:underline"
              >
                {report.pageUrl}
              </a>
            </Fact>
            <Fact label="Tiket ALVAO">
              {report.ticketId === null ? (
                <span class="text-muted-foreground">nevytvořen</span>
              ) : (
                <span class="tabular-nums">{`T${String(report.ticketId)}SD`}</span>
              )}
            </Fact>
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
                <Fact label="Stanice">{report.reporterWorkstation ?? ""}</Fact>
                <Fact label="Verze NIS">{report.nisVersion ?? ""}</Fact>
              </>
            )}
          </dl>
          <PrioritySection report={report} />
          <section aria-labelledby="replay-title" class="mt-10">
            <h2 id="replay-title" class="text-lg font-semibold">
              Záznam před nahlášením
            </h2>
            <p class="text-muted-foreground mt-1 text-sm">
              Co uživatel na obrazovce dělal, než problém nahlásil.
            </p>
            <Replay eventsUrl={`/reports/${report.id}/events`} />
          </section>
        </>
      )}
    </LivePage>
  );
}

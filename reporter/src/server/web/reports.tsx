import type { JSX } from "hono/jsx/jsx-runtime";
import { deviceLabel } from "../auth/devices.ts";
import type { Report } from "../state.ts";
import { Icon } from "./components/icon.tsx";
import { LivePage } from "./layout.tsx";

// The portal's two pages: every report (/), and one report with its replay
// (/reports/:id). Like every page they are one function of state, rendered
// on load and again on every change over the tab's /updates stream, so a
// report sent from the extension shows up in every open tab at once.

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

export function ReportsPage({ reports }: { reports: Report[] }) {
  const now = Temporal.Now.instant();
  return (
    <LivePage class="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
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
                class="hover:bg-accent focus-visible:bg-accent grid gap-x-6 gap-y-1 px-4 py-3.5 outline-none sm:grid-cols-[8.5rem_1fr] sm:px-5"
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
              </a>
            </li>
          ))}
        </ul>
      )}
    </LivePage>
  );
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

export function ReportPage({ report }: { report: Report | null }) {
  return (
    <LivePage class="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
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
            <Fact label="Prohlížeč">
              <span title={report.userAgent}>
                {deviceLabel(report.userAgent)}
              </span>
            </Fact>
          </dl>
          <section aria-labelledby="replay-title" class="mt-10">
            <h2 id="replay-title" class="text-lg font-semibold">
              Záznam před nahlášením
            </h2>
            <p class="text-muted-foreground mt-1 text-sm">
              Co uživatel na obrazovce dělal, než problém nahlásil.
            </p>
            {/* Filled by the player in the browser (data-replay in
                static/script.js), which updates the loading state below
                until then; the stream's re-renders leave it be. */}
            <div
              class="bg-muted mt-4 grid min-h-64 place-items-center overflow-hidden rounded-lg border"
              data-replay={`/reports/${report.id}/events`}
              data-ignore-morph
            >
              <div class="w-full max-w-sm px-6 text-center">
                <p id="replay-label" class="text-sm font-medium">
                  Načítám záznam…
                </p>
                {/* Indeterminate until the size is known. */}
                <progress
                  id="replay-progress"
                  aria-labelledby="replay-label"
                  max={100}
                  class="bg-border [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:bg-primary mt-3 block h-1.5 w-full appearance-none overflow-hidden rounded-full"
                />
                <p
                  id="replay-detail"
                  class="text-muted-foreground mt-2 min-h-4 text-xs tabular-nums"
                />
              </div>
            </div>
          </section>
        </>
      )}
    </LivePage>
  );
}

import assert from "node:assert/strict";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { desc, eq, getTableColumns, gte, sql } from "drizzle-orm";
import type { MetricBatch } from "../shared/metrics.ts";
import type { ReportInput } from "../shared/report.ts";
import { db } from "./db.ts";
import {
  metricEvents,
  modelSettings as modelSettingsTable,
  reports,
} from "./schema.ts";

// The app's shared state (the reports, the severity model's settings) and
// its only writer. Everything else
// reads it through the functions below or asks for a change through
// `saveReport`; every change notifies the listeners, which are the tabs'
// /updates streams, so each open portal tab re-renders. The database is
// the truth: pages read it on every render.

const gzipAsync = promisify(gzip);

type Listener = () => void;
const listeners = new Set<Listener>();

/** Called after every change; returns an unsubscribe function. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Ingests a report from the extension: the one place a report enters the
 * app. Every contract field is stored in its column of the same name.
 * Returns its id.
 */
export async function saveReport({
  events,
  ...fields
}: ReportInput): Promise<number> {
  const [row] = await db
    .insert(reports)
    .values({
      ...fields,
      createdAtMs: Temporal.Now.instant().epochMilliseconds,
      eventsGzip: await gzipAsync(JSON.stringify(events)),
    })
    .returning({ id: reports.id });
  assert(row !== undefined, "an insert of one row returns that row");
  notify();
  return row.id;
}

type ReportRow = Omit<typeof reports.$inferSelect, "eventsGzip">;

/** A stored report without its events: the row, `createdAtMs` as an instant. */
export interface Report extends Omit<ReportRow, "createdAtMs"> {
  createdAt: Temporal.Instant;
}

function toReport({ createdAtMs, ...rest }: ReportRow): Report {
  return {
    ...rest,
    createdAt: Temporal.Instant.fromEpochMilliseconds(createdAtMs),
  };
}

// Every column but the events, which only the replay reads.
const { eventsGzip: _events, ...reportColumns } = getTableColumns(reports);

/** Every report, newest first. */
export async function listReports(): Promise<Report[]> {
  const rows = await db
    .select(reportColumns)
    .from(reports)
    .orderBy(desc(reports.id));
  return rows.map(toReport);
}

/** One report, or null when there is none with that id. */
export async function findReport(id: number): Promise<Report | null> {
  const [row] = await db
    .select(reportColumns)
    .from(reports)
    .where(eq(reports.id, id));
  return row === undefined ? null : toReport(row);
}

/**
 * The report's rrweb events as stored: a gzipped JSON array, served as is
 * (`Content-Encoding: gzip`) to the replay player. Null: no such report.
 */
export async function readReportEventsGzip(id: number): Promise<Buffer | null> {
  const [row] = await db
    .select({ eventsGzip: reports.eventsGzip })
    .from(reports)
    .where(eq(reports.id, id));
  return row?.eventsGzip ?? null;
}

/**
 * Ingests a batch of metric events: one row each, with the batch's context.
 * Does not notify: batches arrive from every browser all the time, and the
 * metrics page shows the state at its load.
 */
export async function saveMetrics({
  events,
  ...context
}: MetricBatch): Promise<void> {
  const receivedAtMs = Temporal.Now.instant().epochMilliseconds;
  await db
    .insert(metricEvents)
    .values(events.map((event) => ({ ...event, ...context, receivedAtMs })));
}

/** One minute of one instance's requests. */
export interface MetricsMinute {
  start: Temporal.Instant;
  ok: number;
  failed: number;
  /** Distinct clients with at least one failure. */
  failingClients: number;
}

/** An instance's last `minutes` minutes, oldest first, every minute present. */
export interface InstanceMetrics {
  /** The page origin, or null for events without one. */
  instance: string | null;
  minutes: MetricsMinute[];
}

/** Every instance with events in the last `count` minutes (by `atMs`). */
export async function metricsByMinute(
  now: Temporal.Instant,
  count: number,
): Promise<InstanceMetrics[]> {
  const first = Math.floor(now.epochMilliseconds / 60_000) - count + 1;
  const minute = sql<number>`${metricEvents.atMs} / 60000`.mapWith(Number);
  const rows = await db
    .select({
      instance: metricEvents.instance,
      minute,
      ok: sql<number>`sum(${metricEvents.ok})`.mapWith(Number),
      failed: sql<number>`sum(1 - ${metricEvents.ok})`.mapWith(Number),
      failingClients:
        sql<number>`count(distinct case when ${metricEvents.ok} = 0 then ${metricEvents.clientId} end)`.mapWith(
          Number,
        ),
    })
    .from(metricEvents)
    .where(gte(metricEvents.atMs, first * 60_000))
    .groupBy(metricEvents.instance, minute)
    .orderBy(metricEvents.instance);
  // Rows per instance, then every minute of the range, empty ones zero.
  const byInstance = Map.groupBy(rows, (row) => row.instance);
  return [...byInstance].map(([instance, instanceRows]) => ({
    instance,
    minutes: Array.from({ length: count }, (_, index) => {
      const row = instanceRows.find((each) => each.minute === first + index);
      return {
        start: Temporal.Instant.fromEpochMilliseconds((first + index) * 60_000),
        ok: row?.ok ?? 0,
        failed: row?.failed ?? 0,
        failingClients: row?.failingClients ?? 0,
      };
    }),
  }));
}

const DEFAULT_SEVERITY_PROMPT = `Jsi asistent oddělení NIS Masarykova onkologického ústavu. Posuzuješ závažnost hlášení problému v nemocničním informačním systému (NIS). Dostaneš zprávu uživatele (lékaře nebo sestry), stránku či obrazovku, na které problém nastal, chyby z konzole prohlížeče a neúspěšné síťové požadavky.

Závažnost urči podle dopadu na péči o pacienty a na práci oddělení:
- kritická: znemožňuje práci s pacientem nebo ohrožuje správnost jeho dat (nelze uložit či podat léčbu, chybná data pacienta, nefunguje celý modul),
- vysoká: důležitá funkce nefunguje a rozumné náhradní řešení není,
- střední: funkce nefunguje nebo dává chybný výsledek, ale náhradní řešení existuje,
- nízká: kosmetická vada, drobná nepohodlnost nebo požadavek na změnu.

Odpověz jediným slovem: kritická, vysoká, střední, nebo nízká.`;

/** How the severity model is reached (an OpenAI-compatible API) and asked. */
export interface ModelSettings {
  /** The API's base URL, e.g. https://api.openai.com/v1. */
  baseUrl: string;
  /** "" for none: local endpoints often need no key. */
  apiKey: string;
  model: string;
  /** The model's system prompt. */
  severityPrompt: string;
  /** When they were last saved; null: never, these are the defaults. */
  updatedAt: Temporal.Instant | null;
}

/**
 * The severity model's settings as saved in the portal (Nastavení), or the
 * defaults before the first save. Read from the database on every call, so
 * call it at use time: a save applies without a restart.
 */
export async function modelSettings(): Promise<ModelSettings> {
  const [row] = await db.select().from(modelSettingsTable);
  if (row === undefined) {
    return {
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      model: "gpt-4o-mini",
      severityPrompt: DEFAULT_SEVERITY_PROMPT,
      updatedAt: null,
    };
  }
  const { id: _id, updatedAtMs, severityPrompt, ...rest } = row;
  return {
    ...rest,
    // An emptied prompt is the way back to the default.
    severityPrompt:
      severityPrompt === "" ? DEFAULT_SEVERITY_PROMPT : severityPrompt,
    updatedAt: Temporal.Instant.fromEpochMilliseconds(updatedAtMs),
  };
}

/** Changes the given settings, keeps the rest, and notifies. */
export async function saveModelSettings(
  change: Partial<Omit<ModelSettings, "updatedAt">>,
): Promise<void> {
  const { updatedAt: _updatedAt, ...current } = await modelSettings();
  const row = {
    ...current,
    ...change,
    updatedAtMs: Temporal.Now.instant().epochMilliseconds,
  };
  await db
    .insert(modelSettingsTable)
    .values({ id: 1, ...row })
    .onConflictDoUpdate({ target: modelSettingsTable.id, set: row });
  notify();
}

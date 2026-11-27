import assert from "node:assert/strict";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { desc, eq } from "drizzle-orm";
import type { ReportInput } from "../shared/report.ts";
import { db } from "./db.ts";
import { reports } from "./schema.ts";

// The app's shared state, the reports, and its only writer. Everything else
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

/** Stores a report from the extension; returns its id. */
export async function saveReport(input: ReportInput): Promise<number> {
  const eventsGzip = await gzipAsync(JSON.stringify(input.events));
  const [row] = await db
    .insert(reports)
    .values({
      createdAtMs: Temporal.Now.instant().epochMilliseconds,
      message: input.message,
      pageUrl: input.pageUrl,
      pageTitle: input.pageTitle,
      userAgent: input.userAgent,
      eventsGzip,
    })
    .returning({ id: reports.id });
  assert(row !== undefined, "an insert of one row returns that row");
  notify();
  return row.id;
}

/** A stored report without its events. */
export interface Report {
  id: number;
  createdAt: Temporal.Instant;
  message: string;
  pageUrl: string;
  pageTitle: string;
  userAgent: string;
}

// Drizzle types the rows from src/server/schema.ts, which is what wrote them.
function toReport({
  createdAtMs,
  ...rest
}: Omit<typeof reports.$inferSelect, "eventsGzip">): Report {
  return {
    ...rest,
    createdAt: Temporal.Instant.fromEpochMilliseconds(createdAtMs),
  };
}

const reportColumns = {
  id: reports.id,
  createdAtMs: reports.createdAtMs,
  message: reports.message,
  pageUrl: reports.pageUrl,
  pageTitle: reports.pageTitle,
  userAgent: reports.userAgent,
};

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

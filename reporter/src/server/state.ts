import assert from "node:assert/strict";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { z } from "zod/v4";
import { asc, desc, eq, getTableColumns, isNull } from "drizzle-orm";
import { type ReportInput, RrwebEventSchema } from "../shared/report.ts";
import { jsonParse } from "../shared/std.ts";
import { createTicket } from "./alvao.tsx";
import { db } from "./db.ts";
import { reports } from "./schema.ts";

// The app's shared state, the reports, and its only writer. Everything else
// reads it through the functions below or asks for a change through
// `saveReport`; every change notifies the listeners, which are the tabs'
// /updates streams, so each open portal tab re-renders. The database is
// the truth: pages read it on every render.

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** Pause between passes that create the tickets ALVAO did not take earlier. */
const TICKET_RETRY_MS = 5 * 60_000;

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
 * Returns its id once stored; its ALVAO ticket is created after that.
 */
export async function saveReport(report: ReportInput): Promise<number> {
  const { events, ...fields } = report;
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
  void fileTicketLogged(row.id);
  return row.id;
}

// Reports whose ticket is being created; a report is never sent twice at once.
const filing = new Set<number>();

// Creates the ALVAO ticket of report `id` unless it has one or is being
// filed, and stores the ticket's id. Throws when ALVAO fails; the report
// then stays without a ticket until a retry pass.
async function fileTicket(id: number): Promise<void> {
  if (filing.has(id)) {
    return;
  }
  filing.add(id);
  try {
    const [row] = await db.select().from(reports).where(eq(reports.id, id));
    if (row === undefined || row.ticketId !== null) {
      return;
    }
    const { eventsGzip, ...fields } = row;
    const json = jsonParse((await gunzipAsync(eventsGzip)).toString());
    assert(json.ok, "stored events are the JSON we wrote");
    const events = z.array(RrwebEventSchema).parse(json.value);
    const ticketId = await createTicket(id, { ...fields, events });
    await db.update(reports).set({ ticketId }).where(eq(reports.id, id));
    notify();
  } finally {
    filing.delete(id);
  }
}

async function fileTicketLogged(id: number): Promise<void> {
  try {
    await fileTicket(id);
  } catch (error) {
    console.error(`Report ${String(id)}: no ALVAO ticket`, error);
  }
}

// Files the reports without a ticket, oldest first, one at a time. The pass
// ends at the first failure: ALVAO is probably still down.
async function retryTickets(): Promise<void> {
  const pending = await db
    .select({ id: reports.id })
    .from(reports)
    .where(isNull(reports.ticketId))
    .orderBy(asc(reports.id));
  for (const { id } of pending) {
    try {
      await fileTicket(id);
    } catch (error) {
      console.error(
        `Report ${String(id)}: no ALVAO ticket, retrying later`,
        error,
      );
      return;
    }
  }
}

async function retryTicketsLogged(): Promise<void> {
  try {
    await retryTickets();
  } catch (error) {
    console.error("Ticket retry failed", error);
  }
}

/** Retries the missing tickets now and every `TICKET_RETRY_MS`. */
export function startTicketRetries(): void {
  void retryTicketsLogged();
  setInterval(() => void retryTicketsLogged(), TICKET_RETRY_MS).unref();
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

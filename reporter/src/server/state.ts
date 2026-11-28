import assert from "node:assert/strict";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { z } from "zod/v4";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  isNull,
  sql,
} from "drizzle-orm";
import type { MetricBatch } from "../shared/metrics.ts";
import {
  ConsoleErrorSchema,
  FailedRequestSchema,
  type ReportInput,
  RrwebEventSchema,
} from "../shared/report.ts";
import { jsonParse } from "../shared/std.ts";
import { createTicket } from "./alvao.tsx";
import { revokeUserDevices } from "./auth/devices.ts";
import { hashPassword } from "./auth/password.ts";
import { db } from "./db.ts";
import {
  metricEvents,
  modelSettings as modelSettingsTable,
  reports,
  users,
} from "./schema.ts";

// The app's shared state (the reports, the severity model's settings, the
// portal's users) and
// its only writer. Everything else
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
 * app. Every contract field is stored in its column of the same name, and
 * what the list shows of the events (the recording's length, its console
 * errors and failed requests) is counted once, here. Returns its id once
 * stored; its ALVAO ticket is created after that.
 */
export async function saveReport(report: ReportInput): Promise<number> {
  const { events, ...fields } = report;
  const first = events.at(0)?.timestamp ?? 0;
  const last = events.at(-1)?.timestamp ?? 0;
  const [row] = await db
    .insert(reports)
    .values({
      ...fields,
      createdAtMs: Temporal.Now.instant().epochMilliseconds,
      eventsGzip: await gzipAsync(JSON.stringify(events)),
      durationMs: Math.max(0, last - first),
      consoleErrors: events.filter(
        (event) => ConsoleErrorSchema.safeParse(event).success,
      ).length,
      failedRequests: events.filter(
        (event) => FailedRequestSchema.safeParse(event).success,
      ).length,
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

/** Which reports the list shows: a page of them, newest first. */
export interface ReportQuery {
  /** Only those sent from then on; null: all. */
  since: Temporal.Instant | null;
  /** Only those with a console error or a failed request. */
  onlyErrors: boolean;
  offset: number;
  limit: number;
}

/** A page of reports and how many match in all. */
export async function listReports({
  since,
  onlyErrors,
  offset,
  limit,
}: ReportQuery): Promise<{ reports: Report[]; total: number }> {
  const where = and(
    since === null
      ? undefined
      : gte(reports.createdAtMs, since.epochMilliseconds),
    onlyErrors
      ? sql`${reports.consoleErrors} + ${reports.failedRequests} > 0`
      : undefined,
  );
  const [rows, total] = await Promise.all([
    db
      .select(reportColumns)
      .from(reports)
      .where(where)
      .orderBy(desc(reports.id))
      .limit(limit)
      .offset(offset),
    db.$count(reports, where),
  ]);
  return { reports: rows.map(toReport), total };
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

export type Role = "viewer" | "admin";

/** Who is signed in: a user, or the built-in admin (`userId` null). */
export interface Account {
  userId: number | null;
  username: string;
  displayName: string;
  role: Role;
}

/**
 * The account of AUTH_PASSWORD_HASH: not stored, so it always works and
 * nobody can be locked out. While the password gate is off everyone acts
 * as it.
 */
export const BUILT_IN_ADMIN = {
  userId: null,
  username: "admin",
  displayName: "Vestavěný účet",
  role: "admin",
} satisfies Account;

/** A stored user. */
export interface User extends Account {
  userId: number;
  createdAt: Temporal.Instant;
}

function toUser({
  id,
  createdAtMs,
  passwordHash: _passwordHash,
  ...rest
}: typeof users.$inferSelect): User {
  return {
    ...rest,
    userId: id,
    createdAt: Temporal.Instant.fromEpochMilliseconds(createdAtMs),
  };
}

/** Every user, by username. */
export async function listUsers(): Promise<User[]> {
  const rows = await db.select().from(users).orderBy(asc(users.username));
  return rows.map(toUser);
}

/** A device's account: its user (null once deleted), or the built-in admin. */
export async function findAccount(
  userId: number | null,
): Promise<Account | null> {
  if (userId === null) {
    return BUILT_IN_ADMIN;
  }
  const [row] = await db.select().from(users).where(eq(users.id, userId));
  return row === undefined ? null : toUser(row);
}

/** For the login: the user of a (lowercased) username and their hash. */
export async function findLogin(
  username: string,
): Promise<{ userId: number; passwordHash: string } | null> {
  const [row] = await db
    .select({ userId: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.username, username));
  return row ?? null;
}

export interface NewUser {
  /** Lowercased. */
  username: string;
  displayName: string;
  role: Role;
  password: string;
}

/** Adds a user; false when the username is taken (the built-in one too). */
export async function createUser({
  password,
  ...user
}: NewUser): Promise<boolean> {
  if (user.username === BUILT_IN_ADMIN.username) {
    return false;
  }
  const inserted = await db
    .insert(users)
    .values({
      ...user,
      passwordHash: await hashPassword(password),
      createdAtMs: Temporal.Now.instant().epochMilliseconds,
    })
    .onConflictDoNothing()
    .returning({ id: users.id });
  notify();
  return inserted.length > 0;
}

export interface UserChange {
  displayName: string;
  role: Role;
  /** "" keeps the current one. */
  password: string;
}

/**
 * Changes a user. A new password or role signs them out everywhere, so
 * neither an old password nor an old role stays in use.
 */
export async function updateUser(
  userId: number,
  { password, ...change }: UserChange,
): Promise<void> {
  const before = await findAccount(userId);
  const row: Partial<typeof users.$inferInsert> = change;
  if (password !== "") {
    row.passwordHash = await hashPassword(password);
  }
  await db.update(users).set(row).where(eq(users.id, userId));
  notify();
  if (password !== "" || before?.role !== change.role) {
    revokeUserDevices(userId);
  }
}

/** Deletes a user and signs them out everywhere. */
export async function deleteUser(userId: number): Promise<void> {
  await db.delete(users).where(eq(users.id, userId));
  notify();
  revokeUserDevices(userId);
}

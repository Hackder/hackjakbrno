import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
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
  isNotNull,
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
import { createTicket, pushPriority } from "./alvao.tsx";
import { revokeUserDevices } from "./auth/devices.ts";
import { hashPassword } from "./auth/password.ts";
import { db } from "./db.ts";
import { env } from "./env.ts";
import type { Identity } from "./identity.ts";
import {
  metricEvents,
  modelSettings as modelSettingsTable,
  reports,
  users,
} from "./schema.ts";
import { type ModelEndpoint, classifyWith } from "./triage/classify.ts";
import { extractContext } from "./triage/context.ts";
import {
  type Priority,
  type Probabilities,
  ProbabilitiesSchema,
} from "./triage/decision.ts";
import { SYSTEM_PROMPT } from "./triage/prompt.ts";

// The app's shared state (the reports, the severity model's settings, the
// portal's users) and its only writer. Everything else reads it through the
// functions below or asks for a change through the writers (`saveReport`,
// `setFinalPriority`, ...); every change notifies the listeners, which are
// the tabs' /updates streams, so each open portal tab re-renders. The
// database is the truth: pages read it on every render.

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** Pause between passes that create the tickets ALVAO did not take earlier. */
const TICKET_RETRY_MS = 5 * 60_000;

// How long a new report's ticket waits for the model's suggestion: a warm
// local model answers in about 2.5 s, so the ticket is usually created with
// its priority and ONIS never sees it change. A later suggestion follows as
// an update (`pushSuggestion`). The report is stored before the wait.
const TRIAGE_GRACE_MS = 3000;

/** The tunables of triage and ticketing; see `triageSettings`. */
export interface TriageSettings {
  /** How long a new report's ticket waits for the suggestion. */
  graceMs: number;
  /** One deadline for the model's whole answer to a report. */
  timeoutMs: number;
  /** Pause between retry passes (tickets, priority updates). */
  retryIntervalMs: number;
}

/**
 * The tunables of triage and ticketing, read at use time so that a change
 * applies at once. Today the constants above and an env default; Juraj
 * will back them with settings in Nastavení (like `modelSettings`), hence
 * async and the one place they are read.
 */
export function triageSettings(): Promise<TriageSettings> {
  return Promise.resolve({
    graceMs: TRIAGE_GRACE_MS,
    timeoutMs: env.TRIAGE_TIMEOUT_MS,
    retryIntervalMs: TICKET_RETRY_MS,
  });
}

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
 * app. Every contract field is stored in its column of the same name, with
 * who sent it, and what the list shows of the events (the recording's
 * length, its console errors and failed requests) is counted once, here.
 * Returns its id; then, not awaited, its triage runs and its ALVAO ticket
 * is created (`triageAndFile`).
 */
export async function saveReport(
  input: ReportInput,
  identity: Identity,
): Promise<number> {
  const { events, ...fields } = input;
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
      reporterName: identity.name,
      reporterLogin: identity.login,
      reporterRole: identity.role,
      reporterDepartment: identity.department,
      reporterWorkstation: identity.workstation,
      nisVersion: identity.nisVersion,
      triageStatus: "pending",
    })
    .returning({ id: reports.id });
  assert(row !== undefined, "an insert of one row returns that row");
  notify();
  void triageAndFile(row.id, input);
  return row.id;
}

// Starts the triage and files the ticket once the suggestion is stored or
// the grace time (`triageSettings`) has passed, whichever comes first.
// Never throws.
async function triageAndFile(id: number, input: ReportInput): Promise<void> {
  const { graceMs } = await triageSettings();
  await Promise.race([triage(id, input), sleep(graceMs)]);
  await fileTicketLogged(id);
}

// Reports whose ticket is being created; a report is never sent twice at once.
const filing = new Set<number>();

// Creates the ALVAO ticket of report `id` unless it has one or is being
// filed, with the suggestion as its priority if there is one already, and
// stores the ticket's id. A suggestion stored meanwhile is pushed after.
// Throws when ALVAO fails; the report then stays without a ticket until a
// retry pass.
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
    await db
      .update(reports)
      .set({
        ticketId,
        priorityPush: row.suggestedPriority === null ? null : "pushed",
      })
      .where(eq(reports.id, id));
    notify();
    await pushSuggestionLogged(id);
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

// Puts the model's suggestion onto the report's ALVAO ticket once the
// report has both and it is not there yet; a no-op otherwise. Called after
// either one is stored and by the retry pass. Throws when ALVAO fails; the
// report then stays unpushed until a retry pass. Two calls at once only
// send the same priority twice.
async function pushSuggestion(id: number): Promise<void> {
  const [row] = await db
    .select({
      ticketId: reports.ticketId,
      suggestedPriority: reports.suggestedPriority,
      priorityPush: reports.priorityPush,
    })
    .from(reports)
    .where(eq(reports.id, id));
  if (row === undefined) {
    return;
  }
  const { ticketId, suggestedPriority, priorityPush } = row;
  if (
    ticketId === null ||
    suggestedPriority === null ||
    priorityPush !== null
  ) {
    return;
  }
  const pushed = await pushPriority(ticketId, suggestedPriority);
  if (!pushed) {
    console.log(
      `Report ${String(id)}: ticket priority changed in ALVAO, left to ONIS`,
    );
  }
  await db
    .update(reports)
    .set({ priorityPush: pushed ? "pushed" : "leftToOnis" })
    .where(eq(reports.id, id));
  notify();
}

async function pushSuggestionLogged(id: number): Promise<void> {
  try {
    await pushSuggestion(id);
  } catch (error) {
    console.error(
      `Report ${String(id)}: priority not on its ALVAO ticket`,
      error,
    );
  }
}

// Files the reports without a ticket, then pushes the suggestions not on
// their tickets yet; oldest first, one at a time. The pass ends at the
// first failure: ALVAO is probably still down.
// TEMPORARY: a fixed "everything at start and every 5 minutes"; see
// BACKLOG.md ("Retries of external calls") for the proper version.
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
  const unpushed = await db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        isNotNull(reports.ticketId),
        isNotNull(reports.suggestedPriority),
        isNull(reports.priorityPush),
      ),
    )
    .orderBy(asc(reports.id));
  for (const { id } of unpushed) {
    try {
      await pushSuggestion(id);
    } catch (error) {
      console.error(
        `Report ${String(id)}: priority not on its ALVAO ticket, retrying later`,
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

// One retry pass, then the next one after the interval, read each time.
async function retryTicketsForever(): Promise<void> {
  await retryTicketsLogged();
  // A failed settings read must not end the retries: fall back to the default.
  let retryIntervalMs = TICKET_RETRY_MS;
  try {
    ({ retryIntervalMs } = await triageSettings());
  } catch (error) {
    console.error("Reading the retry interval failed", error);
  }
  setTimeout(() => void retryTicketsForever(), retryIntervalMs).unref();
}

/** Retries the missing tickets now and then every `retryIntervalMs`. */
export function startTicketRetries(): void {
  void retryTicketsForever();
}

/**
 * The report's triage, started by `saveReport` once the report is stored
 * and not awaited: the extension has its answer before the model runs, and
 * a failure only leaves the priority to ONIS (D9). Never throws. The model
 * sees the text and the technical context, never who sent the report
 * (D11). Logs the probabilities (D7): they are the eval's raw material.
 */
async function triage(id: number, input: ReportInput): Promise<void> {
  try {
    const endpoint = await savedEndpoint();
    const result = await classifyWith(
      endpoint,
      input.message,
      extractContext(input),
    );
    if (result.ok) {
      const { probabilities, outsideMass, priority, model, latencyMs } =
        result.value;
      const shares = Object.entries(probabilities)
        .map(([level, p]) => `${level} ${p.toFixed(3)}`)
        .join(", ");
      console.log(
        `Triage #${id}: ${shares}; outside ${outsideMass.toFixed(3)} -> ${priority} (${model}, ${latencyMs} ms)`,
      );
    } else {
      console.error(`Triage #${id}: ${endpoint.model}: ${result.error}`);
    }
    await db
      .update(reports)
      .set(
        result.ok
          ? {
              triageStatus: "done",
              suggestedPriority: result.value.priority,
              triageProbabilities: JSON.stringify(result.value.probabilities),
              triageOutsideMass: result.value.outsideMass,
              triageModel: result.value.model,
              triageLatencyMs: result.value.latencyMs,
            }
          : { triageStatus: "unavailable" },
      )
      .where(eq(reports.id, id));
    notify();
    await pushSuggestionLogged(id);
  } catch (error) {
    console.error(`Triage #${id} failed`, error);
  }
}

/** ONIS's priority for a report; null takes it back. */
export async function setFinalPriority(
  id: number,
  priority: Priority | null,
): Promise<void> {
  await db
    .update(reports)
    .set({ finalPriority: priority })
    .where(eq(reports.id, id));
  notify();
}

type ReportRow = Omit<typeof reports.$inferSelect, "eventsGzip">;

/**
 * A stored report without its events: the row, `createdAtMs` as an instant
 * and the triage probabilities parsed from their JSON column.
 */
export interface Report extends Omit<
  ReportRow,
  "createdAtMs" | "triageProbabilities"
> {
  createdAt: Temporal.Instant;
  triageProbabilities: Probabilities | null;
}

function toReport({
  createdAtMs,
  triageProbabilities,
  ...rest
}: ReportRow): Report {
  const json = jsonParse(triageProbabilities ?? "null");
  return {
    ...rest,
    createdAt: Temporal.Instant.fromEpochMilliseconds(createdAtMs),
    triageProbabilities: json.ok
      ? (ProbabilitiesSchema.nullable().safeParse(json.value).data ?? null)
      : null,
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

// The defaults point at a local model: the reports stay on the hospital's
// network (error-categorization.md, D2). The prompt is ONIS's digit prompt:
// approach A reads the probabilities of one answer token, and a single
// digit is one token where a word like "kritická" splits into several.
const DEFAULT_MODEL_BASE_URL = "http://127.0.0.1:11434/v1";
const DEFAULT_MODEL = "qwen3:8b";
const DEFAULT_SEVERITY_PROMPT = SYSTEM_PROMPT;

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
      baseUrl: DEFAULT_MODEL_BASE_URL,
      apiKey: "",
      model: DEFAULT_MODEL,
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

/**
 * The saved model as triage/classify.ts calls it (read now, so a save
 * applies at once). It lives here, not there, so that classify.ts never
 * imports this module: this module runs the triage (`saveReport`), and
 * classify.ts stays a plain function of its endpoint, with no import cycle.
 */
export async function savedEndpoint(): Promise<ModelEndpoint> {
  const { baseUrl, apiKey, model, severityPrompt } = await modelSettings();
  const { timeoutMs } = await triageSettings();
  return { baseUrl, apiKey, model, prompt: severityPrompt, timeoutMs };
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

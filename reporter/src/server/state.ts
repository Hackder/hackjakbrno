import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { z } from "zod/v4";
import {
  type SQL,
  and,
  asc,
  between,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { type HintResponse, HintResponseSchema } from "../shared/hint.ts";
import type { MetricBatch } from "../shared/metrics.ts";
import {
  type AttachmentType,
  ConsoleErrorSchema,
  FailedRequestSchema,
  type ReportInput,
  type RrwebEvent,
  RrwebEventSchema,
} from "../shared/report.ts";
import type {
  ChunkText,
  DocumentChunk,
  DocumentFormat,
} from "../shared/manuals.ts";
import { type Result, err, jsonParse, ok } from "../shared/std.ts";
import {
  createTicket,
  pushAttachments,
  pushPriority,
  pushTitle,
  ticketPriority,
} from "./alvao.tsx";
import { revokeUserDevices } from "./auth/devices.ts";
import { hashPassword } from "./auth/password.ts";
import { db } from "./db.ts";
import { readDocument, startingManuals } from "./documents.ts";
import {
  documentChunks as documentChunksTable,
  documentDeletions,
  documents,
  metricEvents,
  reportAttachments,
  reports,
  settings as settingsTable,
  users,
} from "./schema.ts";
import {
  type ModelSettings,
  SYSTEMS,
  SYSTEM_IDS,
  type SettingValue,
  type Settings,
  type SystemId,
  LEGACY_KEYS,
  fieldsOf,
  settingsFrom,
} from "./settings.ts";
import { reportKeys } from "./search/keys.ts";
import { type Hit, KIND_IDS } from "./search/kinds.ts";
import { searchBackend } from "./search/search.ts";
import {
  type ObjectStore,
  newDocumentKey,
  newReportKeys,
  objectStore,
} from "./storage.ts";
import { classifyPriority, llmEndpoint } from "./triage/classify.ts";
import { extractContext } from "./triage/context.ts";
import { digest, digestText } from "./triage/digest.ts";
import { titleWith } from "./triage/title.ts";
import { exhaustiveCheck } from "./utils.ts";
import { type Probabilities, ProbabilitiesSchema } from "./triage/decision.ts";

// The app's shared state (the reports, the settings, the portal's users, the manuals) and its only writer. Everything else reads it through the
// functions below or asks for a change through the writers (`saveReport`,
// `saveSettings`, ...); every change notifies the listeners, which are
// the tabs' /updates streams, so each open portal tab re-renders. The
// database is the truth: pages read it on every render.

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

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

/** The object store the settings choose (src/server/storage.ts). */
async function objects(): Promise<ObjectStore> {
  return objectStore(await settings());
}

/**
 * Ingests a report from the extension: the one place a report enters the
 * app. Every contract field is stored in its column of the same name, with
 * who sent it, and what the list shows of the events (the recording's
 * length, its console errors and failed requests) is counted once, here.
 * The replay and the images go to the object store first, then the rows
 * with their keys: a failure of either fails the whole report, and a row
 * never points at a missing object. Returns its id; then, not awaited, its
 * triage runs and its ALVAO ticket is created (`triageAndFile`).
 * `createdAtMs` is when it was sent: now, except for the seed
 * (src/server/seed.ts), which spreads demo reports over the past weeks.
 */
export async function saveReport(
  input: ReportInput,
  createdAtMs: number = Temporal.Now.instant().epochMilliseconds,
): Promise<number> {
  const { events, attachments, hint, ...fields } = input;
  const first = events.at(0)?.timestamp ?? 0;
  const last = events.at(-1)?.timestamp ?? 0;
  const keys = newReportKeys();
  const images = attachments.map(({ name, type, dataBase64 }, at) => ({
    name,
    type,
    objectKey: keys.attachment(at, name),
    data: Buffer.from(dataBase64, "base64"),
  }));
  const files = [
    { key: keys.replay, data: await gzipAsync(JSON.stringify(events)) },
    ...images.map(({ objectKey, data }) => ({ key: objectKey, data })),
  ];
  const store = await objects();
  let id: number;
  try {
    await Promise.all(files.map(({ key, data }) => store.put(key, data)));
    // The report and its images in one transaction: none is stored without the other.
    id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(reports)
        .values({
          ...fields,
          hint: hint === undefined ? null : JSON.stringify(hint),
          createdAtMs,
          replayKey: keys.replay,
          durationMs: Math.max(0, last - first),
          consoleErrors: events.filter(
            (event) => ConsoleErrorSchema.safeParse(event).success,
          ).length,
          failedRequests: events.filter(
            (event) => FailedRequestSchema.safeParse(event).success,
          ).length,
          triageStatus: "pending",
          attachmentsPushed: attachments.length === 0,
        })
        .returning({ id: reports.id });
      assert(row !== undefined, "an insert of one row returns that row");
      if (images.length > 0) {
        await tx.insert(reportAttachments).values(
          images.map(({ data: _data, ...image }) => ({
            ...image,
            reportId: row.id,
          })),
        );
      }
      return row.id;
    });
  } catch (error) {
    // Nothing points at the objects stored so far: remove them, best effort
    // (one left behind is only unused space).
    await Promise.allSettled(files.map(({ key }) => store.delete(key)));
    throw error;
  }
  notify();
  const indexed = indexReportLogged(id);
  const work = Promise.all([triageAndFile(id, input, indexed), indexed]);
  background.add(work);
  void work.finally(() => background.delete(work));
  return id;
}

// The triage, ticket and indexing of the reports this process saved; both
// steps never throw.
const background = new Set<Promise<unknown>>();

/** Resolves once the background work of every saved report has ended. */
export async function whenIdle(): Promise<void> {
  while (background.size > 0) {
    await Promise.all(background);
  }
}

// The stored events as the contract's events; none when the object is
// missing (logged), so a lost recording never holds up the ticket or IRIS.
async function readEvents(replayKey: string): Promise<RrwebEvent[]> {
  const gzipped = await (await objects()).get(replayKey);
  if (gzipped === null) {
    console.warn(`Replay ${replayKey} is missing from the object store`);
    return [];
  }
  const json = jsonParse((await gunzipAsync(gzipped)).toString());
  assert(json.ok, "stored events are the JSON we wrote");
  return z.array(RrwebEventSchema).parse(json.value);
}

// Starts the triage and the title and files the ticket once both are
// stored or the grace time (settings: model) has passed, whichever comes
// first. Resolves when both are done too, so `whenIdle` waits for them.
// Never throws.
async function triageAndFile(
  id: number,
  input: ReportInput,
  indexed: Promise<void>,
): Promise<void> {
  const judged = Promise.all([triage(id, input), generateTitle(id, input)]);
  try {
    const { graceMs } = (await settings()).tasks;
    await Promise.race([judged, sleep(graceMs)]);
  } catch (error) {
    console.error(`Report ${String(id)}: reading the settings failed`, error);
  }
  // The ticket lists similar reports, which needs this one in the search:
  // usually done by now, else waited for as long as the search itself.
  await Promise.race([indexed, sleep(SIMILAR_TICKET_WAIT_MS)]);
  await fileTicketLogged(id);
  await judged;
}

// Reports whose ticket is being created; a report is never sent twice at once.
const filing = new Set<number>();

/** Similar reports a new ticket lists at most, and how long the search may take. */
const SIMILAR_TICKET_LIMIT = 3;
const SIMILAR_TICKET_WAIT_MS = 1500;

// Creates the ALVAO ticket of report `id` unless it has one or is being
// filed, with the suggestion as its priority and the title as its name if
// there are ones already, and stores the ticket's id. A suggestion or title
// stored meanwhile is pushed after.
// Throws when ALVAO fails; the report then stays without a ticket until a
// retry pass. The attempt is counted before the call, so the next one looks
// for a ticket this one may have created (createTicket) and never files a
// second.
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
    // The ticket lists the most similar reports when the search answers in
    // time (it is not worth holding up the ticket).
    const [events, attachmentCount, similar] = await Promise.all([
      readEvents(row.replayKey),
      db.$count(reportAttachments, eq(reportAttachments.reportId, id)),
      Promise.race([similarReports(id), sleep(SIMILAR_TICKET_WAIT_MS, null)]),
    ]);
    await db
      .update(reports)
      .set({
        ticketAttempts: row.ticketAttempts + 1,
        ticketAttemptAtMs: Temporal.Now.instant().epochMilliseconds,
      })
      .where(eq(reports.id, id));
    const retry = row.ticketAttempts > 0;
    const ticketId = await createTicket(await settings(), id, {
      ...toReport(row),
      events,
      attachmentCount,
      similar: (similar ?? [])
        .slice(0, SIMILAR_TICKET_LIMIT)
        .map(({ report, reason }) => ({
          ...report,
          sameError: reason === "exact",
        })),
      // The replay's object key is unique to the report: its UUID.
      reference:
        /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/u.exec(row.replayKey)?.[0] ??
        row.replayKey,
      retry,
    });
    // A ticket found on a retry may lack the suggestion: pushSuggestion
    // checks it.
    await db
      .update(reports)
      .set({
        ticketId,
        priorityPush: row.suggestedPriority === null || retry ? null : "pushed",
        titlePushed: row.title !== null && !retry,
      })
      .where(eq(reports.id, id));
    notify();
    await pushSuggestionLogged(id);
    await pushTitleLogged(id);
    await pushAttachmentsLogged(id);
  } finally {
    filing.delete(id);
  }
}

async function fileTicketLogged(id: number): Promise<void> {
  try {
    await fileTicket(id);
  } catch (error) {
    console.error(`Report ${String(id)}: no ALVAO ticket`, error);
    // Wakes waitForTicket: no ticket is coming now.
    notify();
  }
}

// Reports whose attachments are being sent; two at once would add them twice.
const pushingAttachments = new Set<number>();

// Adds the report's attachments to its ALVAO ticket (one log item) once it
// has a ticket and they are not there yet; a no-op otherwise. Called after
// the ticket is stored and by the retry pass. Throws when ALVAO fails; the
// report then waits for a retry pass. Never holds up the ticket.
async function pushReportAttachments(id: number): Promise<void> {
  if (pushingAttachments.has(id)) {
    return;
  }
  pushingAttachments.add(id);
  try {
    const [row] = await db
      .select({ ticketId: reports.ticketId })
      .from(reports)
      .where(and(eq(reports.id, id), eq(reports.attachmentsPushed, false)));
    const ticketId = row?.ticketId ?? null;
    if (ticketId === null) {
      return;
    }
    const rows = await db
      .select()
      .from(reportAttachments)
      .where(eq(reportAttachments.reportId, id))
      .orderBy(asc(reportAttachments.id));
    // An image missing from the object store is left out (logged).
    const store = await objects();
    const attachments = [];
    for (const { name, type, objectKey } of rows) {
      const data = await store.get(objectKey);
      if (data === null) {
        console.warn(
          `Attachment ${objectKey} is missing from the object store`,
        );
      } else {
        attachments.push({ name, type, data });
      }
    }
    await pushAttachments(await settings(), ticketId, attachments);
    await db
      .update(reports)
      .set({ attachmentsPushed: true })
      .where(eq(reports.id, id));
    notify();
  } finally {
    pushingAttachments.delete(id);
  }
}

async function pushAttachmentsLogged(id: number): Promise<void> {
  try {
    await pushReportAttachments(id);
  } catch (error) {
    console.error(
      `Report ${String(id)}: attachments not on its ALVAO ticket`,
      error,
    );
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
  const pushed = await pushPriority(
    await settings(),
    ticketId,
    suggestedPriority,
  );
  if (!pushed) {
    console.log(
      `Report ${String(id)}: ticket priority changed in ALVAO, left to ONIS`,
    );
  }
  await db
    .update(reports)
    .set({ priorityPush: pushed ? "pushed" : "leftToOnis" })
    .where(eq(reports.id, id));
  ticketPriorities.delete(ticketId);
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

// Renames the report's ALVAO ticket to its title once the report has both
// and it is not there yet; a no-op otherwise. Called after either one is
// stored and by the retry pass. Throws when ALVAO fails; the report then
// waits for a retry pass. Two calls at once only send the same name twice.
async function pushReportTitle(id: number): Promise<void> {
  const [row] = await db
    .select({
      ticketId: reports.ticketId,
      title: reports.title,
      message: reports.message,
      pageTitle: reports.pageTitle,
    })
    .from(reports)
    .where(and(eq(reports.id, id), eq(reports.titlePushed, false)));
  const ticketId = row?.ticketId ?? null;
  const title = row?.title ?? null;
  if (row === undefined || ticketId === null || title === null) {
    return;
  }
  if (!(await pushTitle(await settings(), ticketId, { ...row, title }))) {
    console.log(`Report ${String(id)}: ticket renamed in ALVAO, left to ONIS`);
  }
  await db.update(reports).set({ titlePushed: true }).where(eq(reports.id, id));
}

async function pushTitleLogged(id: number): Promise<void> {
  try {
    await pushReportTitle(id);
  } catch (error) {
    console.error(`Report ${String(id)}: title not on its ALVAO ticket`, error);
  }
}

/** The longest a report waits between two attempts at its ticket. */
const MAX_TICKET_BACKOFF_MS = 60 * 60_000;

// Files the reports without a ticket, then pushes the suggestions, the
// titles and the attachments not on their tickets yet; oldest first, one at a time. A
// failure is logged and the pass goes on, so one report ALVAO refuses never
// holds up the others. Each report backs off on its own: after n attempts
// it waits 2^(n-1) - 1 retry intervals (every pass, then 1, 3, 7...), at
// most an hour; a save of the ALVAO settings clears the wait.
// TEMPORARY: everything at start and every retry interval; see
// BACKLOG.md ("Retries of external calls") for the proper version.
async function retryTickets(): Promise<void> {
  const { retryIntervalMs } = (await settings()).alvao;
  const now = Temporal.Now.instant().epochMilliseconds;
  const pending = await db
    .select({
      id: reports.id,
      attempts: reports.ticketAttempts,
      attemptAtMs: reports.ticketAttemptAtMs,
    })
    .from(reports)
    .where(isNull(reports.ticketId))
    .orderBy(asc(reports.id));
  for (const { id, attempts, attemptAtMs } of pending) {
    const backoffMs = Math.min(
      retryIntervalMs * (2 ** Math.max(0, attempts - 1) - 1),
      MAX_TICKET_BACKOFF_MS,
    );
    if (attemptAtMs !== null && attemptAtMs + backoffMs > now) {
      continue;
    }
    try {
      await fileTicket(id);
    } catch (error) {
      console.error(
        `Report ${String(id)}: no ALVAO ticket, retrying later`,
        error,
      );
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
    }
  }
  const untitled = await db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        isNotNull(reports.ticketId),
        isNotNull(reports.title),
        eq(reports.titlePushed, false),
      ),
    )
    .orderBy(asc(reports.id));
  for (const { id } of untitled) {
    try {
      await pushReportTitle(id);
    } catch (error) {
      console.error(
        `Report ${String(id)}: title not on its ALVAO ticket, retrying later`,
        error,
      );
    }
  }
  const withoutAttachments = await db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(isNotNull(reports.ticketId), eq(reports.attachmentsPushed, false)),
    )
    .orderBy(asc(reports.id));
  for (const { id } of withoutAttachments) {
    try {
      await pushReportAttachments(id);
    } catch (error) {
      console.error(
        `Report ${String(id)}: attachments not on its ALVAO ticket, retrying later`,
        error,
      );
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

// Each search backend's own flags: reports and manuals indexed, deleted
// manuals removed; so switching back and forth does in each only what it
// misses.
const INDEXED = {
  builtin: {
    report: "searchIndexed",
    document: "indexed",
    documentError: "indexError",
    deletion: "removed",
  },
  iris: {
    report: "similarityIndexed",
    document: "irisIndexed",
    documentError: "irisIndexError",
    deletion: "irisRemoved",
  },
} as const;
type SearchBackend = keyof typeof INDEXED;

// Indexes report `id` in the chosen search backend unless it is indexed
// there already. Throws when the backend fails (IRIS down); the report
// then waits for a retry pass. Indexing twice only replaces the same item.
async function indexReport(id: number): Promise<void> {
  const current = await settings();
  const flag = INDEXED[current.search.backend].report;
  const [row] = await db.select().from(reports).where(eq(reports.id, id));
  if (row === undefined || row[flag]) {
    return;
  }
  await searchBackend(current, db.$client, "report").index(
    "report",
    id,
    reportKeys({ ...row, events: await readEvents(row.replayKey) }),
  );
  await db
    .update(reports)
    .set({ [flag]: true })
    .where(eq(reports.id, id));
  notify();
}

// Then what the backend left for later (the built-in vectors).
async function indexReportLogged(id: number): Promise<void> {
  try {
    await indexReport(id);
  } catch (error) {
    // IRIS may be down (it is optional): one quiet line, no stack.
    console.warn(
      `Report ${String(id)}: not in the search yet: ${String(error)}`,
    );
    return;
  }
  await catchUpLogged();
}

// What the backends left for later: the built-in vectors of every kind.
async function catchUpLogged(): Promise<void> {
  const current = await settings();
  try {
    for (const kind of KIND_IDS) {
      await searchBackend(current, db.$client, kind).catchUp();
    }
  } catch (error) {
    // The embeddings endpoint may be down: words still work.
    console.warn(`Search vectors not complete, later: ${String(error)}`);
  }
}

// The manuals' chunks in the search: deleted manuals' removed, changed
// ones' replaced (the change feed below: `documentDeletionsToIndex`,
// `documentsToIndex`), each manual marked once all its chunks are in.
// One pass at a time (a pass replaces a manual's chunks: two at once
// could leave half), each started after a manual changes and by the retry
// pass. The flags and deletions are the chosen backend's (INDEXED). A
// failed pass leaves its reason on the manuals it did not index (the Návody
// page shows it); the next pass retries them.
let documentIndexing = Promise.resolve();

function indexDocumentsLogged(): Promise<void> {
  documentIndexing = documentIndexing.then(async () => {
    const current = await settings();
    const { search } = current;
    try {
      const backend = searchBackend(current, db.$client, "document_chunk");
      const deleted = await documentDeletionsToIndex(search.backend);
      for (const id of deleted) {
        await backend.remove("document_chunk", { group: String(id) });
      }
      await clearDocumentDeletions(search.backend, deleted);
      for (const version of await documentsToIndex(search.backend)) {
        await backend.remove("document_chunk", {
          group: String(version.id),
        });
        for (const chunk of await documentChunks(version.id)) {
          await backend.index("document_chunk", chunk.id, {
            text: chunk.text,
            document: String(chunk.documentId),
          });
        }
        await markDocumentIndexed(search.backend, version);
        notify();
      }
    } catch (error) {
      console.warn(`Manuals not in the search yet: ${String(error)}`);
      const reason = error instanceof Error ? error.message : String(error);
      if (await markDocumentsFailed(search.backend, reason.slice(0, 300))) {
        notify();
      }
      return;
    }
    await catchUpLogged();
  });
  // A failed settings read or flag write must not end the chain: every
  // later pass waits on it.
  documentIndexing = documentIndexing.catch((error) => {
    console.error("Indexing manuals failed", error);
  });
  return documentIndexing;
}

// Indexes the reports not indexed in the chosen backend yet, oldest
// first, one at a time, ending at the first failure (the backend is
// probably down); then the manuals and what the backends left for later.
async function retryIndexing(): Promise<void> {
  const { search } = await settings();
  const flag = INDEXED[search.backend].report;
  const pending = await db
    .select({ id: reports.id })
    .from(reports)
    .where(eq(reports[flag], false))
    .orderBy(asc(reports.id));
  for (const { id } of pending) {
    try {
      await indexReport(id);
    } catch (error) {
      console.warn(
        `Report ${String(id)}: not in the search, retrying later: ${String(error)}`,
      );
      break;
    }
  }
  await indexDocumentsLogged();
}
let retryTimer: ReturnType<typeof setTimeout> | undefined;

// One retry pass (tickets, then the similar-report index), then the next
// one after the interval, read each time. A save of ALVAO's or the search's
// settings starts a pass at once (`saveSettings`); the one timer left is
// the last pass's.
async function retryForever(): Promise<void> {
  clearTimeout(retryTimer);
  await retryTicketsLogged();
  try {
    await retryIndexing();
  } catch (error) {
    console.error("Indexing retry failed", error);
  }
  // A failed settings read must not end the retries: fall back to the default.
  let interval: number =
    SYSTEMS.alvao.groups.sending.fields.retryIntervalMs.default;
  try {
    interval = (await settings()).alvao.retryIntervalMs;
  } catch (error) {
    console.error("Reading the retry interval failed", error);
  }
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void retryForever(), interval).unref();
}

/**
 * Retries the missing tickets and the reports missing in the search now and then
 * every retry interval.
 */
export function startRetries(): void {
  void retryForever();
}

/**
 * The report's triage, started by `saveReport` once the report is stored
 * and not awaited: the extension has its answer before the model runs, and
 * a failure only leaves the priority to ONIS (D9). Never throws. The model
 * sees the text and the recording's digest, never who sent the report
 * (D11). Logs the probabilities (D7): they are the eval's raw material.
 */
async function triage(id: number, input: ReportInput): Promise<void> {
  try {
    const endpoint = await savedEndpoint();
    const result = await classifyPriority(endpoint, {
      text: input.message,
      recording: digestText(digest(input)),
    });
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
      console.error(`Triage #${id} (${endpoint.priority}): ${result.error}`);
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

/**
 * The report's title (./triage/title.ts) by the language model, like
 * `triage`: never throws, and a failure, the title off or no language
 * model leaves the title null, so the portal and ALVAO fall back to the
 * user's text. A title after the ticket exists is pushed to ALVAO.
 */
async function generateTitle(id: number, input: ReportInput): Promise<void> {
  try {
    const model = await savedEndpoint();
    const endpoint = model.title === "llm" ? llmEndpoint(model) : null;
    if (endpoint === null) {
      return;
    }
    const started = performance.now();
    const result = await titleWith(endpoint, model.titlePrompt, {
      text: input.message,
      screen: extractContext(input).screen,
    });
    const ms = Math.round(performance.now() - started);
    if (!result.ok) {
      console.error(`Title #${id}: ${endpoint.model}: ${result.error}`);
      return;
    }
    console.log(
      `Title #${id}: "${result.value}" (${endpoint.model}, ${ms} ms)`,
    );
    await db
      .update(reports)
      .set({ title: result.value })
      .where(eq(reports.id, id));
    notify();
    await pushTitleLogged(id);
  } catch (error) {
    console.error(`Title #${id} failed`, error);
  }
}

type ReportRow = typeof reports.$inferSelect;

/**
 * A stored report: the row, `createdAtMs` as an instant
 * and the triage probabilities and the hint parsed from their JSON columns.
 */
export interface Report extends Omit<
  ReportRow,
  "createdAtMs" | "triageProbabilities" | "hint"
> {
  createdAt: Temporal.Instant;
  triageProbabilities: Probabilities | null;
  hint: HintResponse | null;
}

function toReport({
  createdAtMs,
  triageProbabilities,
  hint,
  ...rest
}: ReportRow): Report {
  const json = jsonParse(triageProbabilities ?? "null");
  const hintJson = jsonParse(hint ?? "null");
  return {
    ...rest,
    createdAt: Temporal.Instant.fromEpochMilliseconds(createdAtMs),
    triageProbabilities: json.ok
      ? (ProbabilitiesSchema.nullable().safeParse(json.value).data ?? null)
      : null,
    hint: hintJson.ok
      ? (HintResponseSchema.nullable().safeParse(hintJson.value).data ?? null)
      : null,
  };
}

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
      .select()
      .from(reports)
      .where(where)
      .orderBy(desc(reports.id))
      .limit(limit)
      .offset(offset),
    db.$count(reports, where),
  ]);
  return { reports: rows.map(toReport), total };
}

/**
 * The ALVAO ticket of report `id` once it has one, waiting for it up to the
 * setting (the extension shows its number); null when it does not come in
 * time, or there is no such report.
 */
export async function waitForTicket(id: number): Promise<number | null> {
  const timeout = AbortSignal.timeout((await settings()).alvao.ticketWaitMs);
  // Woken by every change and by the timeout; subscribed before the first
  // read, so no change between a read and the wait is missed.
  let wake: (() => void) | undefined;
  const unsubscribe = subscribe(() => wake?.());
  timeout.addEventListener("abort", () => wake?.());
  try {
    for (;;) {
      const woken = new Promise<void>((resolve) => {
        wake = resolve;
      });
      const [row] = await db
        .select({
          ticketId: reports.ticketId,
          ticketAttempts: reports.ticketAttempts,
        })
        .from(reports)
        .where(eq(reports.id, id));
      // Done too once an attempt failed: the next is minutes away.
      const failed =
        row !== undefined && row.ticketAttempts > 0 && !filing.has(id);
      if (
        row === undefined ||
        row.ticketId !== null ||
        failed ||
        timeout.aborted
      ) {
        return row?.ticketId ?? null;
      }
      await woken;
    }
  } finally {
    unsubscribe();
  }
}

/** One report, or null when there is none with that id. */
export async function findReport(id: number): Promise<Report | null> {
  const [row] = await db.select().from(reports).where(eq(reports.id, id));
  return row === undefined ? null : toReport(row);
}

/** A report like another one, why, and how alike (Hit). */
export interface SimilarReport extends Omit<Hit<"report">, "id"> {
  report: Report;
}

/** Similar reports the report detail shows at most. */
const SIMILAR_LIMIT = 5;

/**
 * The reports most like report `id` (the chosen search backend), most
 * similar first; null when the backend fails (IRIS does not answer in
 * time), and empty while the report is not indexed yet.
 */
export async function similarReports(
  id: number,
): Promise<SimilarReport[] | null> {
  let hits: Hit<"report">[];
  try {
    hits = await searchBackend(await settings(), db.$client, "report").search(
      "report",
      { like: id },
      { limit: SIMILAR_LIMIT },
    );
  } catch (error) {
    console.warn(`Report ${String(id)}: no similar reports: ${String(error)}`);
    return null;
  }
  const rows = await db
    .select()
    .from(reports)
    .where(
      inArray(
        reports.id,
        hits.map((hit) => hit.id),
      ),
    );
  return hits.flatMap(({ id: hitId, ...hit }) => {
    const row = rows.find((each) => each.id === hitId);
    return row === undefined ? [] : [{ ...hit, report: toReport(row) }];
  });
}

/**
 * The manuals' chunks that match typed text, best first, at most `limit`
 * (src/server/manuals.ts searches with it), by words and meaning or with
 * `wordsOnly` by words alone (instant); none when the search fails
 * (logged).
 */
export async function searchDocumentChunks(
  text: string,
  limit: number,
  wordsOnly = false,
): Promise<Hit<"document_chunk">[]> {
  try {
    return await searchBackend(
      await settings(),
      db.$client,
      "document_chunk",
    ).search("document_chunk", { fields: { text } }, { limit, wordsOnly });
  } catch (error) {
    console.warn(`Manual search failed: ${String(error)}`);
    return [];
  }
}

/** How long a ticket's priority read from ALVAO is shown before reading again. */
const TICKET_PRIORITY_TTL_MS = 30_000;
/** How long a page waits for ALVAO's answer before it renders without it. */
const TICKET_PRIORITY_WAIT_MS = 300;
/** The last read of each ticket's priority; null: ALVAO failed. */
const ticketPriorities = new Map<
  number,
  { readAt: number; priority: Promise<string | null> }
>();

/**
 * The priority of ticket `ticketId` in ALVAO, for the report detail: null
 * when ALVAO fails, undefined while it has not answered (the page renders
 * without it, and again once it has: the answer notifies). Read at most
 * once in TICKET_PRIORITY_TTL_MS per ticket, so the live pages' re-renders
 * do not each call ALVAO; our own push reads it again.
 */
export async function alvaoTicketPriority(
  ticketId: number,
): Promise<string | null | undefined> {
  const now = performance.now();
  let read = ticketPriorities.get(ticketId);
  if (read === undefined || now - read.readAt > TICKET_PRIORITY_TTL_MS) {
    const priority = (async () => {
      try {
        return await ticketPriority(await settings(), ticketId);
      } catch (error) {
        console.warn(
          `Ticket ${String(ticketId)}: no priority from ALVAO: ${String(error)}`,
        );
        return null;
      }
    })();
    read = { readAt: now, priority };
    ticketPriorities.set(ticketId, read);
    void priority.then(notify);
  }
  return Promise.race([
    read.priority,
    sleep(TICKET_PRIORITY_WAIT_MS, undefined),
  ]);
}

/**
 * The report's rrweb events as stored: a gzipped JSON array, served as is
 * (`Content-Encoding: gzip`) to the replay player. Null: no such report,
 * or its object is missing from the store.
 */
export async function readReportEventsGzip(id: number): Promise<Buffer | null> {
  const [row] = await db
    .select({ replayKey: reports.replayKey })
    .from(reports)
    .where(eq(reports.id, id));
  return row === undefined ? null : (await objects()).get(row.replayKey);
}

/** A report's attachment without its data, for the report detail. */
export interface AttachmentInfo {
  id: number;
  name: string;
  type: AttachmentType;
}

/** The report's attachments, in the order they were attached. */
export async function listAttachments(
  reportId: number,
): Promise<AttachmentInfo[]> {
  return db
    .select({
      id: reportAttachments.id,
      name: reportAttachments.name,
      type: reportAttachments.type,
    })
    .from(reportAttachments)
    .where(eq(reportAttachments.reportId, reportId))
    .orderBy(asc(reportAttachments.id));
}

/**
 * One attachment of a report with its data; null when there is none, or
 * its object is missing from the store.
 */
export async function readAttachment(
  reportId: number,
  id: number,
): Promise<{ type: AttachmentType; data: Buffer } | null> {
  const [row] = await db
    .select({
      type: reportAttachments.type,
      objectKey: reportAttachments.objectKey,
    })
    .from(reportAttachments)
    .where(
      and(
        eq(reportAttachments.reportId, reportId),
        eq(reportAttachments.id, id),
      ),
    );
  if (row === undefined) {
    return null;
  }
  const data = await (await objects()).get(row.objectKey);
  return data === null ? null : { type: row.type, data };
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

/** Which failures the metrics page counts: every one, or one kind. */
export const METRIC_FAILURES = ["all", "5xx", "4xx", "network"] as const;
export type MetricFailure = (typeof METRIC_FAILURES)[number];

/** A failure of the kind; "network": no answer (status 0 or none). */
function failingSql(failure: MetricFailure) {
  const failed = sql`${metricEvents.ok} = 0`;
  switch (failure) {
    case "all":
      return failed;
    case "5xx":
      return sql`(${failed} and ${metricEvents.status} between 500 and 599)`;
    case "4xx":
      return sql`(${failed} and ${metricEvents.status} between 400 and 499)`;
    case "network":
      return sql`(${failed} and coalesce(${metricEvents.status}, 0) = 0)`;
    default:
      return exhaustiveCheck(failure);
  }
}

/** Requests, failures of the kind, and the users who had one. */
function countsOf(failing: SQL) {
  return {
    requests: sql<number>`count(*)`.mapWith(Number),
    failed:
      sql<number>`coalesce(sum(case when ${failing} then 1 else 0 end), 0)`.mapWith(
        Number,
      ),
    failingClients:
      sql<number>`count(distinct case when ${failing} then ${metricEvents.clientId} end)`.mapWith(
        Number,
      ),
  };
}

/** What the metrics page shows: the last `buckets` buckets before `now`. */
export interface MetricsQuery {
  now: Temporal.Instant;
  bucketMs: number;
  buckets: number;
  /** A page origin; null: every instance. */
  instance: string | null;
  /** A request name ("GET /api/x/:id"); null: every request. */
  name: string | null;
  failure: MetricFailure;
}

export interface MetricsCounts {
  requests: number;
  /** Failures of the query's kind. */
  failed: number;
  /** Distinct clients with such a failure. */
  failingClients: number;
}

export interface MetricsBucket extends MetricsCounts {
  start: Temporal.Instant;
}

/** An instance's buckets, oldest first, every bucket present. */
export interface InstanceMetrics {
  /** The page origin, or null for events without one. */
  instance: string | null;
  buckets: MetricsBucket[];
}

export interface RequestMetrics extends MetricsCounts {
  name: string;
  /** The latest failure of the kind; null: none. */
  lastFailure: Temporal.Instant | null;
  /** 95th percentile of the duration (nearest rank); null: none known. */
  p95Ms: number | null;
  /**
   * The most clients with such a failure within one 5 minutes: many at
   * once is an outage, many spread over a day is not.
   */
  peakClients: number;
}

export interface MetricsOverview {
  /** Every instance with events in the range, whatever the filter. */
  instanceOptions: string[];
  totals: MetricsCounts & { clients: number };
  instances: InstanceMetrics[];
  /** One per request name, unordered. */
  requests: RequestMetrics[];
}

/** The window of `RequestMetrics.peakClients`. */
const PEAK_WINDOW_MS = 5 * 60_000;

/** The events in the query's range and filter, aggregated in SQL. */
export async function metricsOverview({
  now,
  bucketMs,
  buckets,
  instance,
  name,
  failure,
}: MetricsQuery): Promise<MetricsOverview> {
  const first = Math.floor(now.epochMilliseconds / bucketMs) - buckets + 1;
  const inRange = gte(metricEvents.atMs, first * bucketMs);
  const where = and(
    inRange,
    instance === null ? undefined : eq(metricEvents.instance, instance),
    name === null ? undefined : eq(metricEvents.name, name),
  );
  const failing = failingSql(failure);
  // Bound numbers are REAL in libSQL: cast back to whole buckets.
  const bucket =
    sql<number>`cast(${metricEvents.atMs} / ${bucketMs} as integer)`.mapWith(
      Number,
    );
  // Each name's durations ranked, for the nearest-rank p95.
  const ranked = db
    .select({
      name: metricEvents.name,
      durationMs: metricEvents.durationMs,
      rank: sql<number>`row_number() over (partition by ${metricEvents.name} order by ${metricEvents.durationMs})`.as(
        "rank",
      ),
      count: sql<number>`count(*) over (partition by ${metricEvents.name})`.as(
        "count",
      ),
    })
    .from(metricEvents)
    .where(and(where, isNotNull(metricEvents.durationMs)))
    .as("ranked");
  // Each name's failing clients per 5 minutes, for the peak.
  const windows = db
    .select({
      name: metricEvents.name,
      clients:
        sql<number>`count(distinct case when ${failing} then ${metricEvents.clientId} end)`.as(
          "clients",
        ),
    })
    .from(metricEvents)
    .where(where)
    .groupBy(
      metricEvents.name,
      sql`cast(${metricEvents.atMs} / ${PEAK_WINDOW_MS} as integer)`,
    )
    .as("windows");
  const [options, [totals], series, byName, p95s, peaks] = await Promise.all([
    db
      .selectDistinct({ instance: metricEvents.instance })
      .from(metricEvents)
      .where(and(inRange, isNotNull(metricEvents.instance)))
      .orderBy(metricEvents.instance),
    db
      .select({
        ...countsOf(failing),
        clients: sql<number>`count(distinct ${metricEvents.clientId})`.mapWith(
          Number,
        ),
      })
      .from(metricEvents)
      .where(where),
    db
      .select({ instance: metricEvents.instance, bucket, ...countsOf(failing) })
      .from(metricEvents)
      .where(where)
      .groupBy(metricEvents.instance, bucket)
      .orderBy(metricEvents.instance),
    db
      .select({
        name: metricEvents.name,
        ...countsOf(failing),
        lastFailureMs: sql<
          number | null
        >`max(case when ${failing} then ${metricEvents.atMs} end)`,
      })
      .from(metricEvents)
      .where(where)
      .groupBy(metricEvents.name),
    db
      .select({
        name: ranked.name,
        p95Ms: sql<number>`min(${ranked.durationMs})`.mapWith(Number),
      })
      .from(ranked)
      .where(sql`${ranked.rank} >= 0.95 * ${ranked.count}`)
      .groupBy(ranked.name),
    db
      .select({
        name: windows.name,
        peakClients: sql<number>`max(${windows.clients})`.mapWith(Number),
      })
      .from(windows)
      .groupBy(windows.name),
  ]);
  assert(totals !== undefined, "an aggregate without GROUP BY has one row");
  const p95ByName = new Map(p95s.map((row) => [row.name, row.p95Ms]));
  const peakByName = new Map(peaks.map((row) => [row.name, row.peakClients]));
  return {
    instanceOptions: options.flatMap((row) =>
      row.instance === null ? [] : [row.instance],
    ),
    totals,
    // Every bucket of the range per instance, empty ones zero.
    instances: [...Map.groupBy(series, (row) => row.instance)].map(
      ([rowsInstance, rows]) => ({
        instance: rowsInstance,
        buckets: Array.from({ length: buckets }, (_, index) => {
          const row = rows.find((each) => each.bucket === first + index);
          return {
            start: Temporal.Instant.fromEpochMilliseconds(
              (first + index) * bucketMs,
            ),
            requests: row?.requests ?? 0,
            failed: row?.failed ?? 0,
            failingClients: row?.failingClients ?? 0,
          };
        }),
      }),
    ),
    requests: byName.map(({ lastFailureMs, ...row }) => ({
      ...row,
      lastFailure:
        lastFailureMs === null
          ? null
          : Temporal.Instant.fromEpochMilliseconds(lastFailureMs),
      p95Ms: p95ByName.get(row.name) ?? null,
      peakClients: peakByName.get(row.name) ?? 0,
    })),
  };
}

/** A request that failed for several users around a report. */
export interface FailingAround {
  instance: string;
  name: string;
  failingClients: number;
}

/**
 * The request that failed for the most users on the report's instance in
 * the 10 minutes before it; null: none failed.
 */
export async function failingBeforeReport(
  report: Report,
): Promise<FailingAround | null> {
  const instance = URL.parse(report.pageUrl)?.origin;
  if (instance === undefined) {
    return null;
  }
  const end = report.createdAt.epochMilliseconds;
  const failingClients =
    sql<number>`count(distinct ${metricEvents.clientId})`.mapWith(Number);
  const [row] = await db
    .select({ name: metricEvents.name, failingClients })
    .from(metricEvents)
    .where(
      and(
        eq(metricEvents.instance, instance),
        eq(metricEvents.ok, false),
        between(metricEvents.atMs, end - 10 * 60_000, end),
      ),
    )
    .groupBy(metricEvents.name)
    .orderBy(desc(failingClients))
    .limit(1);
  return row === undefined
    ? null
    : { instance, name: row.name, failingClients: row.failingClients };
}

let cachedSettings: Promise<Settings> | null = null;

/**
 * Every setting (src/server/settings.ts): the saved ones, the defaults for
 * the rest. Call it at use time: a save applies without a restart. Cached
 * in memory until the next save.
 */
export function settings(): Promise<Settings> {
  if (cachedSettings === null) {
    const read = db
      .select()
      .from(settingsTable)
      .then((rows) =>
        settingsFrom(new Map(rows.map((row) => [row.key, row.value]))),
      );
    // A failed read is not kept: the next call tries again.
    read.catch(() => {
      cachedSettings = null;
    });
    cachedSettings = read;
  }
  return cachedSettings;
}

/**
 * Saves the given fields of a system (validated by `systemFormSchema`),
 * keeps the rest, and notifies. A value equal to its default is not
 * stored, so a changed default applies. A save of ALVAO's, the search's or IRIS's
 * settings retries the reports waiting for it at once.
 */
export async function saveSettings(
  system: SystemId,
  values: Record<string, SettingValue>,
): Promise<void> {
  // The old keys read as this system's (LEGACY_KEYS, e.g. `storage.s3` or
  // `model.apiKey`) go, now stored under their new keys; one also read as
  // another system's (`model.priorityModel`) has that system written too.
  const oldKeys = new Set(
    LEGACY_KEYS.filter(({ to }) => to.startsWith(`${system}.`)).map(
      ({ from }) => from,
    ),
  );
  const written = SYSTEM_IDS.filter(
    (id) =>
      id === system ||
      LEGACY_KEYS.some(
        ({ from, to }) => oldKeys.has(from) && to.startsWith(`${id}.`),
      ),
  );
  const current = await settings();
  await db.transaction(async (tx) => {
    // Each system's current values, given ones replaced, all written: what
    // is read from an old key is stored under its field's before the key goes.
    for (const each of written) {
      const fields = new Map(fieldsOf(each));
      const merged =
        each === system ? { ...current[each], ...values } : current[each];
      for (const [name, value] of Object.entries(merged)) {
        const key = `${each}.${name}`;
        if (value === fields.get(name)?.default) {
          await tx.delete(settingsTable).where(eq(settingsTable.key, key));
        } else {
          const row = { key, value: JSON.stringify(value) };
          await tx
            .insert(settingsTable)
            .values(row)
            .onConflictDoUpdate({ target: settingsTable.key, set: row });
        }
      }
    }
    // Keys no field has any more go too (but not an old key another
    // system still reads, e.g. `reports.hint`).
    await tx.delete(settingsTable).where(
      or(
        and(
          like(settingsTable.key, `${system}.%`),
          notInArray(settingsTable.key, [
            ...fieldsOf(system).map(([name]) => `${system}.${name}`),
            ...LEGACY_KEYS.map(({ from }) => from),
          ]),
        ),
        inArray(
          settingsTable.key,
          LEGACY_KEYS.filter(({ to }) =>
            written.some((each) => to.startsWith(`${each}.`)),
          ).map(({ from }) => from),
        ),
      ),
    );
  });
  cachedSettings = null;
  if (system === "alvao") {
    ticketPriorities.clear();
    // The connection may be fixed now: every report without a ticket is
    // tried in the pass below, whatever its backoff.
    await db
      .update(reports)
      .set({ ticketAttemptAtMs: null })
      .where(isNull(reports.ticketId));
  }
  notify();
  if (system === "alvao" || system === "search" || system === "iris") {
    void retryForever();
  }
}

/**
 * The saved model as triage/classify.ts calls it (read now, so a save
 * applies at once). It lives here, not there, so that classify.ts never
 * imports this module: this module runs the triage (`saveReport`), and
 * classify.ts stays a plain function of its endpoint, with no import cycle.
 */
export async function savedEndpoint(): Promise<ModelSettings> {
  const { model, tasks } = await settings();
  return { ...model, ...tasks };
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

// ---------------------------------------------------------------------------
// Manuals: rows with their file in the object store (read by documents.ts)
// ---------------------------------------------------------------------------

/** What an admin edits of a manual. */
export interface DocumentMeta {
  title: string;
  section: string;
  audience: string;
  screens: string;
}

/**
 * Where the chosen search backend stands with a manual's current version:
 * its chunks are written with the file, at upload, so what is left is
 * indexing them (failed: why the last pass did not; the next one retries).
 */
export type DocumentIndexing =
  | { state: "pending" | "indexed" }
  | { state: "failed"; reason: string };

/** A manual without its text, as lists show it. */
export interface DocumentInfo extends DocumentMeta {
  id: number;
  format: DocumentFormat | null;
  fileName: string | null;
  size: number | null;
  pages: number | null;
  uploadedBy: string | null;
  updatedAt: Temporal.Instant;
  /** Null: no file, nothing to index. */
  indexing: DocumentIndexing | null;
}

const DOCUMENT_INFO = {
  id: documents.id,
  title: documents.title,
  section: documents.section,
  audience: documents.audience,
  screens: documents.screens,
  format: documents.format,
  fileName: documents.fileName,
  size: documents.size,
  pages: documents.pages,
  uploadedBy: documents.uploadedBy,
  updatedAtMs: documents.updatedAtMs,
  indexed: documents.indexed,
  irisIndexed: documents.irisIndexed,
  indexError: documents.indexError,
  irisIndexError: documents.irisIndexError,
};

/** The columns a row turns into `updatedAt` and `indexing`. */
type IndexingColumns = Pick<
  typeof documents.$inferSelect,
  | "updatedAtMs"
  | "format"
  | "indexed"
  | "irisIndexed"
  | "indexError"
  | "irisIndexError"
>;

function toDocumentInfo<T extends IndexingColumns>(
  backend: SearchBackend,
  { updatedAtMs, indexed, irisIndexed, indexError, irisIndexError, ...row }: T,
): Omit<T, Exclude<keyof IndexingColumns, "format">> &
  Pick<DocumentInfo, "updatedAt" | "indexing"> {
  const flags = { indexed, irisIndexed, indexError, irisIndexError };
  const reason = flags[INDEXED[backend].documentError];
  let indexing: DocumentIndexing | null = null;
  if (row.format !== null) {
    if (flags[INDEXED[backend].document]) {
      indexing = { state: "indexed" };
    } else {
      indexing =
        reason === "" ? { state: "pending" } : { state: "failed", reason };
    }
  }
  return {
    ...row,
    updatedAt: Temporal.Instant.fromEpochMilliseconds(updatedAtMs),
    indexing,
  };
}

/** Every manual, in the order they were added. */
export async function listDocuments(): Promise<DocumentInfo[]> {
  const { search } = await settings();
  const rows = await db
    .select(DOCUMENT_INFO)
    .from(documents)
    .orderBy(asc(documents.id));
  return rows.map((row) => toDocumentInfo(search.backend, row));
}

/** A manual with its rendered Markdown; null: there is none. */
export async function findDocument(
  id: number,
): Promise<(DocumentInfo & { html: string | null }) | null> {
  const { search } = await settings();
  const [row] = await db
    .select({ ...DOCUMENT_INFO, html: documents.html })
    .from(documents)
    .where(eq(documents.id, id));
  return row === undefined ? null : toDocumentInfo(search.backend, row);
}

/**
 * The manuals' chunks with their facts, in reading order: one manual's, or
 * all (by manual). Search (src/server/manuals.ts) and indexers read them.
 */
export async function documentChunks(
  documentId?: number,
): Promise<DocumentChunk[]> {
  return db
    .select({
      id: documentChunksTable.id,
      documentId: documentChunksTable.documentId,
      position: documentChunksTable.position,
      anchor: documentChunksTable.anchor,
      label: documentChunksTable.label,
      text: documentChunksTable.text,
      title: documents.title,
      section: documents.section,
      audience: documents.audience,
      screens: documents.screens,
    })
    .from(documentChunksTable)
    .innerJoin(documents, eq(documents.id, documentChunksTable.documentId))
    .where(
      documentId === undefined
        ? undefined
        : eq(documentChunksTable.documentId, documentId),
    )
    .orderBy(
      asc(documentChunksTable.documentId),
      asc(documentChunksTable.position),
    );
}

// The change feed for each search backend, like reports' indexed flags:
// manuals whose current version it lacks, and deleted ones it has yet to
// remove.

/** A manual to (re)index: read its `documentChunks`, then mark it. */
export interface DocumentVersion {
  id: number;
  updatedAtMs: number;
}

export async function documentsToIndex(
  backend: SearchBackend,
): Promise<DocumentVersion[]> {
  return db
    .select({ id: documents.id, updatedAtMs: documents.updatedAtMs })
    .from(documents)
    .where(eq(documents[INDEXED[backend].document], false))
    .orderBy(asc(documents.id));
}

/** Marks that version indexed; a newer one (changed meanwhile) stays due. */
export async function markDocumentIndexed(
  backend: SearchBackend,
  { id, updatedAtMs }: DocumentVersion,
): Promise<void> {
  await db
    .update(documents)
    .set({
      [INDEXED[backend].document]: true,
      [INDEXED[backend].documentError]: "",
    })
    .where(and(eq(documents.id, id), eq(documents.updatedAtMs, updatedAtMs)));
}

/**
 * Leaves `reason` on every manual the backend has yet to index; true when
 * a manual's reason changed.
 */
async function markDocumentsFailed(
  backend: SearchBackend,
  reason: string,
): Promise<boolean> {
  const { document, documentError } = INDEXED[backend];
  const changed = await db
    .update(documents)
    .set({ [documentError]: reason })
    .where(
      and(eq(documents[document], false), ne(documents[documentError], reason)),
    )
    .returning({ id: documents.id });
  return changed.length > 0;
}

/** Ids of deleted manuals the backend has yet to remove. */
export async function documentDeletionsToIndex(
  backend: SearchBackend,
): Promise<number[]> {
  const rows = await db
    .select({ id: documentDeletions.documentId })
    .from(documentDeletions)
    .where(eq(documentDeletions[INDEXED[backend].deletion], false));
  return rows.map((row) => row.id);
}

/** The backend removed these. */
export async function clearDocumentDeletions(
  backend: SearchBackend,
  ids: number[],
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await db
    .update(documentDeletions)
    .set({ [INDEXED[backend].deletion]: true })
    .where(inArray(documentDeletions.documentId, ids));
}

/** A manual's file; null: none, or its object is missing. */
export async function readDocumentFile(
  id: number,
): Promise<{ format: DocumentFormat; name: string; data: Buffer } | null> {
  const [row] = await db
    .select({
      format: documents.format,
      objectKey: documents.objectKey,
      fileName: documents.fileName,
    })
    .from(documents)
    .where(eq(documents.id, id));
  if (row?.format == null || row.objectKey === null) {
    return null;
  }
  const data = await (await objects()).get(row.objectKey);
  return data === null
    ? null
    : { format: row.format, name: row.fileName ?? "", data };
}

export interface UploadedFile {
  name: string;
  bytes: Uint8Array;
}

/** What a stored file gives a manual. */
interface StoredFile {
  /** The title it suggests. */
  title: string;
  columns: Partial<typeof documents.$inferInsert>;
  chunks: ChunkText[];
}

/**
 * Reads an uploaded file (refused: why) and puts it into the store under a
 * new key.
 */
async function storeFile(
  file: UploadedFile,
  uploadedBy: string | null,
): Promise<Result<StoredFile, string>> {
  const read = await readDocument(file.name, file.bytes);
  if (!read.ok) {
    return read;
  }
  const { format, html, pages, chunks, title } = read.value;
  const objectKey = newDocumentKey(file.name);
  await (await objects()).put(objectKey, Buffer.from(file.bytes));
  return ok({
    title,
    chunks,
    columns: {
      format,
      objectKey,
      fileName: file.name,
      size: file.bytes.length,
      pages,
      html,
      uploadedBy,
    },
  });
}

/** Replaces a manual's chunks, in its transaction. */
async function writeChunks(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  documentId: number,
  chunks: ChunkText[],
): Promise<void> {
  await tx
    .delete(documentChunksTable)
    .where(eq(documentChunksTable.documentId, documentId));
  if (chunks.length > 0) {
    await tx
      .insert(documentChunksTable)
      .values(
        chunks.map((chunk, position) => ({ ...chunk, documentId, position })),
      );
  }
}

/** Removes a file no row points at any more; a failure leaves an orphan. */
async function dropObject(objectKey: string | null | undefined): Promise<void> {
  if (objectKey == null) {
    return;
  }
  try {
    await (await objects()).delete(objectKey);
  } catch (error) {
    console.warn("Could not delete the manual's file", objectKey, error);
  }
}

/**
 * Adds a manual, with a file or without one (then `meta.title` names it).
 * What `meta` leaves out is empty, the title the file's (the Markdown's
 * first heading, else its name).
 */
export async function addDocument(
  file: UploadedFile | null,
  meta: Partial<DocumentMeta>,
  uploadedBy: string | null,
): Promise<Result<number, string>> {
  const stored = file === null ? null : await storeFile(file, uploadedBy);
  if (stored?.ok === false) {
    return stored;
  }
  const now = Temporal.Now.instant().epochMilliseconds;
  try {
    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(documents)
        .values({
          title: meta.title ?? stored?.value.title ?? "",
          section: meta.section ?? "",
          audience: meta.audience ?? "",
          screens: meta.screens ?? "",
          ...stored?.value.columns,
          createdAtMs: now,
          updatedAtMs: now,
        })
        .returning({ id: documents.id });
      assert(row !== undefined, "an insert returns its row");
      await writeChunks(tx, row.id, stored?.value.chunks ?? []);
      return row.id;
    });
    notify();
    void indexDocumentsLogged();
    return ok(id);
  } catch (error) {
    await dropObject(stored?.value.columns.objectKey);
    throw error;
  }
}

export async function updateDocument(
  id: number,
  meta: DocumentMeta,
): Promise<void> {
  await db
    .update(documents)
    .set({
      ...meta,
      updatedAtMs: Temporal.Now.instant().epochMilliseconds,
      indexed: false,
      irisIndexed: false,
      indexError: "",
      irisIndexError: "",
    })
    .where(eq(documents.id, id));
  notify();
  void indexDocumentsLogged();
}

/** Gives a manual a new file (refused: why); its facts stay. */
export async function replaceDocumentFile(
  id: number,
  file: UploadedFile,
  uploadedBy: string,
): Promise<Result<null, string>> {
  const [before] = await db
    .select({ objectKey: documents.objectKey })
    .from(documents)
    .where(eq(documents.id, id));
  if (before === undefined) {
    return err("Návod už neexistuje.");
  }
  const stored = await storeFile(file, uploadedBy);
  if (!stored.ok) {
    return stored;
  }
  await db.transaction(async (tx) => {
    await tx
      .update(documents)
      .set({
        ...stored.value.columns,
        updatedAtMs: Temporal.Now.instant().epochMilliseconds,
        indexed: false,
        irisIndexed: false,
        indexError: "",
        irisIndexError: "",
      })
      .where(eq(documents.id, id));
    await writeChunks(tx, id, stored.value.chunks);
  });
  await dropObject(before.objectKey);
  notify();
  void indexDocumentsLogged();
  return ok(null);
}

/** Deletes a manual, its chunks and file; an indexer is told (tombstone). */
export async function deleteDocument(id: number): Promise<void> {
  const row = await db.transaction(async (tx) => {
    await writeChunks(tx, id, []);
    const [deleted] = await tx
      .delete(documents)
      .where(eq(documents.id, id))
      .returning({ objectKey: documents.objectKey });
    if (deleted !== undefined) {
      await tx
        .insert(documentDeletions)
        .values({
          documentId: id,
          deletedAtMs: Temporal.Now.instant().epochMilliseconds,
        })
        .onConflictDoNothing();
    }
    return deleted;
  });
  await dropObject(row?.objectKey);
  notify();
  void indexDocumentsLogged();
}

/**
 * Fills an empty manuals table with the manuals the app starts with
 * (documents.ts), so a new database lists them; once, at server start.
 */
export async function importStartingManuals(): Promise<void> {
  const [any] = await db.select({ id: documents.id }).from(documents).limit(1);
  if (any !== undefined) {
    return;
  }
  // The indexing passes each add starts wait in `documentIndexing` until
  // all are in: SQLite has one writer at a time, and a pass writing on
  // another connection next to an add's transaction made its commit fail.
  const imported = (async () => {
    for (const { file, ...meta } of await startingManuals()) {
      const added = await addDocument(file, meta, null);
      assert(added.ok, "the bundled manuals' files are valid");
    }
  })();
  documentIndexing = documentIndexing.then(() =>
    imported.catch(() => undefined),
  );
  await imported;
}

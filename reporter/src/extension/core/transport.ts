import { browser } from "wxt/browser";
import { z } from "zod/v4";

import { type ClientConfig, ClientConfigSchema } from "../../shared/config.ts";
import {
  type Manual,
  ManualHtmlSchema,
  ManualSchema,
  type SearchResult,
  SearchResultSchema,
} from "../../shared/manuals.ts";
import { type HintResponse, HintResponseSchema } from "../../shared/hint.ts";
import {
  ConsoleErrorSchema,
  FailedRequestSchema,
  type HintRequest,
  type ReportInput,
} from "../../shared/report.ts";
import { jsonParse } from "../../shared/std.ts";
import {
  CollectResponseSchema,
  collectRequest,
  holdRequest,
  METRICS_EVENT,
  MetricsMessageSchema,
  type RuntimeMessage,
  type SubmitResult,
  SubmitResultSchema,
  type TranscribeResult,
  TranscribeResultSchema,
} from "./messages.ts";

/** The recorder's buffer and what the report form tells the user about it. */
export interface Recording {
  events: ReportInput["events"];
  failedRequests: number;
  consoleErrors: number;
}

// Asks the page-world recorder for its buffer (a held one grows); an empty recording when it
// does not answer (the recorder is missing on this page). `settleMs`: once
// the page's requests in flight have ended, waiting at most that long.
export async function collectRecording(settleMs = 0): Promise<Recording> {
  const requestId = crypto.randomUUID();
  const events = await new Promise<ReportInput["events"]>((resolve) => {
    function onMessage(event: MessageEvent) {
      const parsed = CollectResponseSchema.safeParse(event.data);
      if (
        event.source !== window ||
        !parsed.success ||
        parsed.data.requestId !== requestId
      ) {
        return;
      }
      finish(parsed.data.events);
    }
    function finish(result: ReportInput["events"]) {
      window.removeEventListener("message", onMessage);
      clearTimeout(timeout);
      resolve(result);
    }
    const timeout = setTimeout(() => finish([]), 3000 + settleMs);
    window.addEventListener("message", onMessage);
    window.postMessage(collectRequest(requestId, settleMs));
  });
  return {
    events,
    failedRequests: events.filter(
      (event) => FailedRequestSchema.safeParse(event).success,
    ).length,
    consoleErrors: events.filter(
      (event) => ConsoleErrorSchema.safeParse(event).success,
    ).length,
  };
}

/** Holds the recorder's buffer while a report is open (config.ts), or releases it. */
export function holdRecording(on: boolean): void {
  window.postMessage(holdRequest(on));
}

/** What the user is told when the background or the server gives no answer. */
export const NOT_RESPONDING =
  "Rozšíření neodpovídá. Obnovte stránku a zkuste to znovu.";

// After the extension is reloaded or updated, this content script lives on
// in an open NIS tab without it: browser.runtime then throws "Extension
// context invalidated" (from the call, or its promise), and its id is gone.

/** False once the extension was reloaded or updated under this page. */
export function extensionAlive(): boolean {
  try {
    // SAFETY: typed as always there, but undefined once the extension is gone.
    return (browser.runtime.id as string | undefined) !== undefined;
  } catch {
    return false;
  }
}

/** How long a small request (manuals, search, config) waits for its answer. */
const ASK_MS = 10_000;
/** Report, ticket and transcription: past the worker's own limits (60-65 s). */
const LONG_ASK_MS = 70_000;
/** The hint: past the server's model limits (default 60 s, and the decision). */
const HINT_ASK_MS = 180_000;

/** How long a message no listener took waits before it is sent again. */
const RESEND_MS = 500;

// A message sent while the worker starts (just reloaded or woken) can find
// no listener yet: Chrome rejects it undelivered ("Receiving end does not
// exist"), so it is sent once more. Other failures were maybe delivered
// (a report must not go twice) and are thrown. The answer parsed with
// `schema`; undefined when it is something else.
async function send<T>(
  message: RuntimeMessage,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  let answer: unknown;
  try {
    answer = await browser.runtime.sendMessage<RuntimeMessage, unknown>(
      message,
    );
  } catch (error) {
    if (!String(error).includes("Receiving end does not exist")) {
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, RESEND_MS));
    answer = await browser.runtime.sendMessage<RuntimeMessage, unknown>(
      message,
    );
  }
  const parsed = schema.safeParse(answer);
  return parsed.success ? parsed.data : undefined;
}

// Every message to the background worker goes through here (the call is in
// the try, so its throw is caught too). Asks the worker, which calls the
// server; undefined when it does not answer within `deadlineMs`, answers
// something else than `schema`, or the extension is gone (then at once,
// without calling into it).
async function ask<T>(
  message: RuntimeMessage,
  schema: z.ZodType<T>,
  deadlineMs = ASK_MS,
): Promise<T | undefined> {
  if (!extensionAlive()) {
    return undefined;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      send(message, schema),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), deadlineMs);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// A message that needs no answer.
function post(message: RuntimeMessage): void {
  void ask(message, z.unknown());
}

export async function sendReport(input: ReportInput): Promise<SubmitResult> {
  return (
    (await ask(
      { kind: "report", report: input },
      SubmitResultSchema,
      LONG_ASK_MS,
    )) ?? {
      ok: false,
      message: NOT_RESPONDING,
    }
  );
}

/**
 * The ALVAO ticket number of sent report `id` ("T71SD"), once the server
 * has it (it waits a few seconds for it); null when it does not come.
 */
export async function waitForTicket(id: number): Promise<string | null> {
  return (
    (
      await ask(
        { kind: "ticket", id },
        z.object({ ticket: z.string().nullable() }),
        LONG_ASK_MS,
      )
    )?.ticket ?? null
  );
}

// The background worker sends it to the server, which has whisper-server
// turn it into text.
export async function transcribe(audio: Blob): Promise<TranscribeResult> {
  const base64 = new Uint8Array(await audio.arrayBuffer()).toBase64();
  return (
    (await ask(
      { kind: "transcribe", audio: base64, mimeType: audio.type },
      TranscribeResultSchema,
      LONG_ASK_MS,
    )) ?? {
      ok: false,
      message: NOT_RESPONDING,
    }
  );
}

/**
 * The server's help suggestion for the report so far; undefined when it
 * failed or `signal` aborted it (which aborts the server's work too).
 */
export async function requestHint(
  request: HintRequest,
  signal: AbortSignal,
): Promise<HintResponse | undefined> {
  signal.addEventListener("abort", () => post({ kind: "hintAbort" }));
  return ask({ kind: "hint", request }, HintResponseSchema, HINT_ASK_MS);
}

/** The server's config, or the last one it gave; undefined: never had one. */
export async function loadConfig(): Promise<ClientConfig | undefined> {
  return ask({ kind: "config" }, ClientConfigSchema);
}

export async function loadManuals(): Promise<Manual[] | undefined> {
  return ask({ kind: "manuals" }, z.array(ManualSchema));
}

/** A Markdown manual's HTML, rendered and made safe by the server. */
export async function loadManualHtml(id: number): Promise<string | undefined> {
  return (await ask({ kind: "manual", id }, ManualHtmlSchema))?.html;
}

/**
 * `screen`: the NIS screen's title, `audiences` the user's role's: their
 * manuals rank higher. By words (instant); with `meaning` also by meaning,
 * its extra manuals below.
 */
export async function searchManuals(
  query: string,
  screen: string,
  audiences: string[],
  meaning: boolean,
): Promise<SearchResult[] | undefined> {
  return ask(
    { kind: "search", query, screen, audiences, meaning },
    z.array(SearchResultSchema),
  );
}

// Forwards the recorder's metric events to the background worker, which
// sends them to the server; lost if either is not there. Stops once the
// extension is reloaded under the page.
export function forwardMetrics(): void {
  window.addEventListener(METRICS_EVENT, function onMetrics(event) {
    if (!extensionAlive()) {
      window.removeEventListener(METRICS_EVENT, onMetrics);
      return;
    }
    const detail = z
      .string()
      .safeParse(event instanceof CustomEvent ? event.detail : undefined);
    const json = detail.success ? jsonParse(detail.data) : undefined;
    const parsed = MetricsMessageSchema.safeParse(
      json?.ok === true ? json.value : undefined,
    );
    if (!parsed.success) {
      return;
    }
    post({ kind: "metrics", events: parsed.data.events });
  });
}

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
  seconds: number;
  failedRequests: number;
  consoleErrors: number;
}

// Asks the page-world recorder for its buffer (a held one grows); an empty recording when it
// does not answer (the recorder is missing on this page).
export async function collectRecording(): Promise<Recording> {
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
    const timeout = setTimeout(() => finish([]), 3000);
    window.addEventListener("message", onMessage);
    window.postMessage(collectRequest(requestId));
  });
  // The segments' spans added up (a held buffer may have dropped some
  // between them); each starts with rrweb's Meta event (type 4).
  let ms = 0;
  for (const [index, event] of events.entries()) {
    const previous = events[index - 1];
    if (previous !== undefined && event.type !== 4) {
      ms += event.timestamp - previous.timestamp;
    }
  }
  return {
    events,
    seconds: Math.round(ms / 1000),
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

// Asks the background worker, which calls the server; undefined when it does
// not answer or answers something else than `schema`.
async function ask<T>(
  message: RuntimeMessage,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  try {
    const parsed = schema.safeParse(await browser.runtime.sendMessage(message));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export async function sendReport(input: ReportInput): Promise<SubmitResult> {
  return (
    (await ask({ kind: "report", report: input }, SubmitResultSchema)) ?? {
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
  signal.addEventListener("abort", () => {
    browser.runtime
      .sendMessage({ kind: "hintAbort" } satisfies RuntimeMessage)
      .catch(() => undefined);
  });
  return ask({ kind: "hint", request }, HintResponseSchema);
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

/** `screen`: the NIS screen's title, `audiences` the user's role's: their manuals rank higher. */
export async function searchManuals(
  query: string,
  screen: string,
  audiences: string[],
): Promise<SearchResult[] | undefined> {
  return ask(
    { kind: "search", query, screen, audiences },
    z.array(SearchResultSchema),
  );
}

// Forwards the recorder's metric events to the background worker, which
// sends them to the server; lost if either is not there.
export function forwardMetrics(): void {
  window.addEventListener(METRICS_EVENT, (event) => {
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
    browser.runtime
      .sendMessage({
        kind: "metrics",
        events: parsed.data.events,
      } satisfies RuntimeMessage)
      .catch(() => undefined);
  });
}

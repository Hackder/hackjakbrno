import { browser } from "wxt/browser";
import { z } from "zod/v4";

import {
  type Manual,
  ManualSchema,
  type SearchResult,
  SearchResultSchema,
} from "../../shared/manuals.ts";
import type { ReportInput } from "../../shared/report.ts";
import {
  CollectResponseSchema,
  collectRequest,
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

// rrweb event types: 5 is a custom event (our network log), 6 a plugin event
// (the console plugin). Imported as numbers to keep rrweb out of this bundle.
// Status 0 is a request without an answer; an opaque (no-cors) fetch also
// logs 0 and counts as failed here and in the portal's replay viewer.
const FailedRequestSchema = z.object({
  type: z.literal(5),
  data: z.object({
    tag: z.literal("network"),
    payload: z.object({
      status: z.number().refine((status) => status === 0 || status >= 400),
    }),
  }),
});
const ConsoleErrorSchema = z.object({
  type: z.literal(6),
  data: z.object({
    plugin: z.literal("rrweb/console@1"),
    payload: z.object({ level: z.literal("error") }),
  }),
});

// Asks the page-world recorder for its buffer; an empty recording when it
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
  const first = events[0]?.timestamp ?? 0;
  const last = events.at(-1)?.timestamp ?? 0;
  return {
    events,
    seconds: Math.round((last - first) / 1000),
    failedRequests: events.filter(
      (event) => FailedRequestSchema.safeParse(event).success,
    ).length,
    consoleErrors: events.filter(
      (event) => ConsoleErrorSchema.safeParse(event).success,
    ).length,
  };
}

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
      message: "Rozšíření neodpovídá. Obnovte stránku a zkuste to znovu.",
    }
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
      message: "Rozšíření neodpovídá. Obnovte stránku a zkuste to znovu.",
    }
  );
}

export async function loadManuals(): Promise<Manual[] | undefined> {
  return ask({ kind: "manuals" }, z.array(ManualSchema));
}

export async function searchManuals(
  query: string,
): Promise<SearchResult[] | undefined> {
  return ask({ kind: "search", query }, z.array(SearchResultSchema));
}

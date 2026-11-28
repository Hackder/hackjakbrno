import { z } from "zod/v4";

import { type MetricEvent, MetricEventSchema } from "../../shared/metrics.ts";
import { ReportInputSchema, RrwebEventSchema } from "../../shared/report.ts";

// The isolated content script and the page-world recorder talk over
// window.postMessage, which the page can also see; tag every message.
const SOURCE = "hack-reporter";

export const CollectRequestSchema = z.object({
  source: z.literal(SOURCE),
  kind: z.literal("collect"),
  requestId: z.string(),
});
export type CollectRequest = z.infer<typeof CollectRequestSchema>;

export const CollectResponseSchema = z.object({
  source: z.literal(SOURCE),
  kind: z.literal("events"),
  requestId: z.string(),
  events: z.array(RrwebEventSchema),
});
export type CollectResponse = z.infer<typeof CollectResponseSchema>;

export function collectRequest(requestId: string): CollectRequest {
  return { source: SOURCE, kind: "collect", requestId };
}

export function collectResponse(
  requestId: string,
  events: CollectResponse["events"],
): CollectResponse {
  return { source: SOURCE, kind: "events", requestId, events };
}

// Recorder -> content script, unasked: metric events to send to the server.
// Not a postMessage but a CustomEvent of this type on window, its detail the
// message as JSON (an object detail does not cross worlds): dispatch is
// synchronous, so a flush at `pagehide` reaches the content script before
// the page is gone, where a posted message would be dropped.
export const METRICS_EVENT = `${SOURCE}:metrics`;
export const MetricsMessageSchema = z.object({
  source: z.literal(SOURCE),
  kind: z.literal("metrics"),
  events: z.array(MetricEventSchema),
});
export type MetricsMessage = z.infer<typeof MetricsMessageSchema>;

export function metricsMessage(events: MetricEvent[]): MetricsMessage {
  return { source: SOURCE, kind: "metrics", events };
}

// Content script -> background worker, over browser.runtime.sendMessage.
// One variant per kind; the background answers each with its own result
// (the manuals' kinds with the server's JSON, or null when it failed;
// "config" with the server's, else the last one it gave; "metrics" with
// nothing: it is fire-and-forget).
export const RuntimeMessageSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("report"), report: ReportInputSchema }),
  z.object({ kind: z.literal("config") }),
  z.object({ kind: z.literal("manuals") }),
  z.object({ kind: z.literal("search"), query: z.string() }),
  z.object({ kind: z.literal("metrics"), events: z.array(MetricEventSchema) }),
  // Runtime messages carry JSON only: the dictation's audio as base64.
  z.object({
    kind: z.literal("transcribe"),
    audio: z.string(),
    mimeType: z.string(),
  }),
]);
export type RuntimeMessage = z.infer<typeof RuntimeMessageSchema>;

// Answer of the background worker to a "report" message.
export const SubmitResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), id: z.number() }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type SubmitResult = z.infer<typeof SubmitResultSchema>;

// Answer of the background worker to a "transcribe" message.
export const TranscribeResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), text: z.string() }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type TranscribeResult = z.infer<typeof TranscribeResultSchema>;

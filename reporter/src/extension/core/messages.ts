import { z } from "zod/v4";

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

// Content script -> background worker, over browser.runtime.sendMessage.
// One variant per kind; the background answers each with its own result
// (the manuals' kinds with the server's JSON, or null when it failed;
// "screenshot" with a data URL, or null).
export const RuntimeMessageSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("report"), report: ReportInputSchema }),
  z.object({ kind: z.literal("manuals") }),
  z.object({ kind: z.literal("search"), query: z.string() }),
  z.object({ kind: z.literal("screenshot") }),
]);
export type RuntimeMessage = z.infer<typeof RuntimeMessageSchema>;

// Answer of the background worker to a "report" message.
export const SubmitResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), id: z.number() }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type SubmitResult = z.infer<typeof SubmitResultSchema>;

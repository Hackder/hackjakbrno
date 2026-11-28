import { z } from "zod/v4";

// The contract of passive metrics: the extension records the outcome of
// what the user's NIS does (today every HTTP request) and sends them in
// batches to `POST /api/metrics` (src/server/api.ts). Each event becomes a
// row of `metric_events` (src/server/schema.ts), its context copied onto
// it, so SQL can slice by any of it. Optional fields are absent when the
// source or the context does not know them.

/** Longest text a field takes; the recorder cuts longer ones. */
export const METRIC_TEXT_MAX = 2_000;
const text = z.string().max(METRIC_TEXT_MAX);

export const MetricEventSchema = z.object({
  /** When it ended (or, pending, when it was seen), epoch milliseconds. */
  atMs: z.number().int(),
  /** What recorded it, e.g. "http". */
  source: z.string().max(50),
  /** The action, grouped: e.g. "GET /api/patients/:id". */
  name: text,
  /** Success, as the source defines it. */
  ok: z.boolean(),
  durationMs: z.number().int().nonnegative().optional(),
  status: z.number().int().optional(),
  method: z.string().max(20).optional(),
  /** The request's URL; may be another host than the page. */
  url: text.optional(),
  error: text.optional(),
  /**
   * Still without an answer when the report was collected (status 0,
   * durationMs so far, atMs then). Only in a report's replay, never in a
   * metrics batch: it is no outcome yet.
   */
  pending: z.literal(true).optional(),
  /** The NIS instance the page runs on: the page's origin. */
  instance: text.optional(),
  /** The page (screen) the user was on. */
  pageUrl: text.optional(),
  pageTitle: text.optional(),
});
export type MetricEvent = z.infer<typeof MetricEventSchema>;

/** One browser's events since its last batch, oldest first. */
export const MetricBatchSchema = z.object({
  /** Random, one per browser profile: how distinct users are counted. */
  clientId: z.string().min(1).max(100),
  extensionVersion: z.string().max(50),
  userAgent: z.string().max(1_000),
  events: z.array(MetricEventSchema).min(1).max(1_000),
});
export type MetricBatch = z.infer<typeof MetricBatchSchema>;

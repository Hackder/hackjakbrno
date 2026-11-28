import { z } from "zod/v4";

// The contract between the extension and the server: what one problem
// report carries. The server validates it on `POST /api/report`
// (src/server/api.ts); the extension builds it. Every field but `events`
// is a column of the same name in src/server/schema.ts.

/**
 * One rrweb event. Only the fields every event has are checked; the rest
 * (its `data`) is kept as sent, for the replay player.
 */
export const RrwebEventSchema = z.looseObject({
  type: z.number(),
  timestamp: z.number(),
});
export type RrwebEvent = z.infer<typeof RrwebEventSchema>;

// rrweb event types: 5 is a custom event (the recorder's network log), 6 a
// plugin event (the console plugin). Status 0 is a request without an
// answer; an opaque (no-cors) fetch also logs 0 and counts as failed.
export const FailedRequestSchema = z.object({
  type: z.literal(5),
  data: z.object({
    tag: z.literal("network"),
    payload: z.object({
      method: z.string(),
      url: z.string(),
      status: z.number().refine((status) => status === 0 || status >= 400),
    }),
  }),
});
export const ConsoleErrorSchema = z.object({
  type: z.literal(6),
  data: z.object({
    plugin: z.literal("rrweb/console@1"),
    payload: z.object({
      level: z.literal("error"),
      /** The logged values, each serialized by the plugin. */
      payload: z.array(z.string()),
    }),
  }),
});

export const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";

/** The visible tab as a JPEG data URL; empty when it could not be taken. */
export const ScreenshotSchema = z.union([
  z.literal(""),
  z.string().max(20_000_000).startsWith(JPEG_DATA_URL_PREFIX),
]);

export const ReportInputSchema = z.object({
  /** What the user wrote; may be empty. */
  message: z.string().max(10_000),
  pageUrl: z.url().max(4_000),
  pageTitle: z.string().max(1_000),
  userAgent: z.string().max(1_000),
  screenshot: ScreenshotSchema,
  /** The recorded session replay, oldest first; empty if the recorder failed. */
  events: z.array(RrwebEventSchema),
});
export type ReportInput = z.infer<typeof ReportInputSchema>;

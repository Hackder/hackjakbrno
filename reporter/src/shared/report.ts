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

export const ReportInputSchema = z.object({
  /** What the user wrote; may be empty. */
  message: z.string().max(10_000),
  pageUrl: z.url().max(4_000),
  pageTitle: z.string().max(1_000),
  userAgent: z.string().max(1_000),
  /** The recorded session replay, oldest first; empty if the recorder failed. */
  events: z.array(RrwebEventSchema),
});
export type ReportInput = z.infer<typeof ReportInputSchema>;

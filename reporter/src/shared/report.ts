import { z } from "zod/v4";

// The contract between the extension and the server: what one problem
// report carries. The server validates it on `POST /api/report`
// (src/server/api.ts); the extension builds it.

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
  message: z.string(),
  pageUrl: z.string(),
  pageTitle: z.string(),
  userAgent: z.string(),
  /** The recorded session replay, oldest first. */
  events: z.array(RrwebEventSchema),
});
export type ReportInput = z.infer<typeof ReportInputSchema>;

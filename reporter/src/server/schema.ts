import { blob, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Instants are epoch milliseconds, which keeps `Date` out of the way.

/**
 * Problem reports sent by the extension (src/shared/report.ts). The rrweb
 * events are large and only read by the replay, so they are one gzipped
 * JSON blob, written and read only by src/server/state.ts. The screenshot
 * (a JPEG data URL) goes to the ALVAO ticket.
 */
export const reports = sqliteTable("reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  createdAtMs: integer("created_at_ms").notNull(),
  message: text("message").notNull(),
  pageUrl: text("page_url").notNull(),
  pageTitle: text("page_title").notNull(),
  userAgent: text("user_agent").notNull(),
  screenshot: text("screenshot").notNull(),
  /** The report's ticket in ALVAO; null until it is created, or when that failed. */
  ticketId: integer("ticket_id"),
  eventsGzip: blob("events_gzip", { mode: "buffer" }).notNull(),
});

/**
 * Signed-in browsers ("device sessions", see src/server/auth/devices.ts),
 * not to be confused with the per-tab view sessions in
 * src/server/web/session.ts. Used only when the password gate is on. The
 * cookie holds a random token; only its SHA-256 is stored, so a leaked
 * database cannot be replayed as a login.
 */
export const devices = sqliteTable("devices", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAtMs: integer("created_at_ms").notNull(),
  lastSeenAtMs: integer("last_seen_at_ms").notNull(),
  lastIp: text("last_ip").notNull(),
  userAgent: text("user_agent").notNull(),
});

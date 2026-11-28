import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { DOCUMENT_FORMATS } from "../shared/manuals.ts";
import { ATTACHMENT_TYPES } from "../shared/report.ts";
import { PRIORITIES } from "./triage/decision.ts";

// Instants are epoch milliseconds, which keeps `Date` out of the way.

/**
 * The default of NOT NULL number and boolean columns (`false` reads back as
 * false). Never a falsy literal like `.default(0)` or `.default(false)`:
 * drizzle-kit's push takes those for "no default" and empties the table to
 * add such a column (see AGENTS.md, Database). Written `(+0)` rather than
 * `0` so that the push reads the database's default back as the same text
 * and sees no change.
 */
const zero = sql`(+0)`;

/**
 * Problem reports sent by the extension (src/shared/report.ts). The rrweb
 * events are large and only read by the replay, so they are one gzipped
 * JSON object in the object store (src/server/storage.ts), stored before
 * the row; the row holds its key.
 */
export const reports = sqliteTable(
  "reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    createdAtMs: integer("created_at_ms").notNull(),
    message: text("message").notNull(),
    /**
     * A short title the model wrote (src/server/triage/title.ts); null until
     * then, when it failed, or on reports from before.
     */
    title: text("title"),
    pageUrl: text("page_url").notNull(),
    pageTitle: text("page_title").notNull(),
    userAgent: text("user_agent").notNull(),
    /** The NIS user the page showed (ReportInput); "": unknown, or from before. */
    nisUser: text("nis_user")
      .notNull()
      .default(sql`''`),
    /** The NIS department shown with that user (ReportInput); "": unknown. */
    nisDepartment: text("nis_department")
      .notNull()
      .default(sql`''`),
    /** The user's role shown with that user (ReportInput); "": unknown. */
    nisRole: text("nis_role")
      .notNull()
      .default(sql`''`),
    /** The NIS's version the page showed (ReportInput); "": unknown. */
    nisVersion: text("nis_page_version")
      .notNull()
      .default(sql`''`),
    // The patient open in the NIS (ReportInput); "": none, unknown, or from before.
    patientName: text("patient_name")
      .notNull()
      .default(sql`''`),
    patientBirthNumber: text("patient_birth_number")
      .notNull()
      .default(sql`''`),
    patientId: text("patient_id")
      .notNull()
      .default(sql`''`),
    /** JSON: the help suggestion the user saw (HintResponseSchema); null: none. */
    hint: text("hint"),
    /** The report's ticket in ALVAO; null until it is created, or when that failed. */
    ticketId: integer("ticket_id"),
    /**
     * Calls made to create the ticket, each counted before it is made: after
     * one, ALVAO may have the ticket although the call failed (a timeout),
     * so the next looks for it first (alvao.tsx).
     */
    ticketAttempts: integer("ticket_attempts").notNull().default(zero),
    /** When the last of those began; null: none, or retry at the next pass. */
    ticketAttemptAtMs: integer("ticket_attempt_at_ms"),
    /** The replay's object (gzipped JSON of the rrweb events). */
    replayKey: text("replay_key").notNull(),
    // Read off the events once, at ingest (`saveReport`), for the list.
    durationMs: integer("duration_ms").notNull().default(zero),
    consoleErrors: integer("console_errors").notNull().default(zero),
    failedRequests: integer("failed_requests").notNull().default(zero),

    // Unused: a fixed test identity and version once stood here. The
    // reporter is the NIS user (nisUser, nisRole, nisDepartment), the
    // version nisVersion.
    reporterName: text("reporter_name"),
    reporterLogin: text("reporter_login"),
    reporterRole: text("reporter_role"),
    reporterDepartment: text("reporter_department"),
    reporterWorkstation: text("reporter_workstation"),
    fixedNisVersion: text("nis_version"),

    // The model's suggestion (src/server/triage/). Null status: a report from
    // before triage; the rest is set once the status is "done".
    triageStatus: text("triage_status", {
      enum: ["pending", "done", "unavailable"],
    }),
    suggestedPriority: text("suggested_priority", { enum: PRIORITIES }),
    /** JSON: a probability per level (ProbabilitiesSchema). */
    triageProbabilities: text("triage_probabilities"),
    triageOutsideMass: real("triage_outside_mass"),
    triageModel: text("triage_model"),
    triageLatencyMs: integer("triage_latency_ms"),
    /**
     * The suggestion on the ALVAO ticket: null not yet (no suggestion or no
     * ticket yet, or ALVAO failed), "pushed", or "leftToOnis" (someone had
     * changed the ticket's priority in ALVAO first, so we keep out).
     */
    priorityPush: text("priority_push", { enum: ["pushed", "leftToOnis"] }),

    /** In IRIS's search (src/server/search/iris.ts) yet. */
    similarityIndexed: integer("similarity_indexed", { mode: "boolean" })
      .notNull()
      .default(zero),
    /** In the built-in search (src/server/search/builtin.ts) yet. */
    searchIndexed: integer("search_indexed", { mode: "boolean" })
      .notNull()
      .default(zero),

    /**
     * The attachments are on the ALVAO ticket (a log item of it); set at
     * ingest when there are none.
     */
    attachmentsPushed: integer("attachments_pushed", { mode: "boolean" })
      .notNull()
      .default(zero),
    /**
     * The title is the ticket's name in ALVAO, or was left to ONIS (someone
     * had renamed the ticket first); set when the ticket is created with it.
     */
    titlePushed: integer("title_pushed", { mode: "boolean" })
      .notNull()
      .default(zero),
  },
  (table) => [index("reports_created_at_ms").on(table.createdAtMs)],
);

/**
 * The images a report came with (src/shared/report.ts), stored with it in
 * one transaction, each image's bytes in the object store under its key;
 * read by the report detail and sent to ALVAO.
 */
export const reportAttachments = sqliteTable(
  "report_attachments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    reportId: integer("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type", { enum: ATTACHMENT_TYPES }).notNull(),
    objectKey: text("object_key").notNull(),
  },
  (table) => [index("report_attachments_report_id").on(table.reportId)],
);

/**
 * Passive metrics (src/shared/metrics.ts): one row per event, its batch's
 * context copied onto it, plain columns so SQL (or Grafana on this file)
 * can slice by any of them. `ok` is 0/1; the optional fields are NULL.
 */
export const metricEvents = sqliteTable(
  "metric_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    receivedAtMs: integer("received_at_ms").notNull(),
    clientId: text("client_id").notNull(),
    extensionVersion: text("extension_version").notNull(),
    userAgent: text("user_agent").notNull(),
    instance: text("instance"),
    pageUrl: text("page_url"),
    pageTitle: text("page_title"),
    atMs: integer("at_ms").notNull(),
    source: text("source").notNull(),
    name: text("name").notNull(),
    ok: integer("ok", { mode: "boolean" }).notNull(),
    durationMs: integer("duration_ms"),
    status: integer("status"),
    method: text("method"),
    url: text("url"),
    error: text("error"),
  },
  (table) => [index("metric_events_at_ms").on(table.atMs)],
);

/**
 * Portal accounts, besides the built-in admin of AUTH_PASSWORD_HASH (which
 * is not stored here; see src/server/state.ts). `username` is stored
 * lowercased, so it is unique case-insensitively; `passwordHash` is scrypt
 * (src/server/auth/password.ts).
 */
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  role: text("role", { enum: ["viewer", "admin"] }).notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAtMs: integer("created_at_ms").notNull(),
});

/**
 * Signed-in browsers ("device sessions", see src/server/auth/devices.ts),
 * not to be confused with the per-tab view sessions in
 * src/server/web/session.ts. Used only when the password gate is on. The
 * cookie holds a random token; only its SHA-256 is stored, so a leaked
 * database cannot be replayed as a login. `userId` is the signed-in user,
 * NULL for the built-in admin.
 */
export const devices = sqliteTable("devices", {
  id: text("id").primaryKey(),
  userId: integer("user_id"),
  tokenHash: text("token_hash").notNull().unique(),
  createdAtMs: integer("created_at_ms").notNull(),
  lastSeenAtMs: integer("last_seen_at_ms").notNull(),
  lastIp: text("last_ip").notNull(),
  userAgent: text("user_agent").notNull(),
});

/**
 * The settings edited in Nastavení (src/server/settings.ts declares them):
 * key `section.field`, value its JSON. Only those that differ from their
 * default are stored; written and read only by src/server/state.ts.
 */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * The manuals of the extension's Návody tab and the portal's Návody page,
 * managed by admins (src/server/documents.ts reads an upload). The file is
 * an object in the object store (src/server/storage.ts) under `objectKey`;
 * a listed manual may have none yet (then `format` is null too). Its text
 * is in `document_chunks`; `html` is a Markdown file's, rendered once, at
 * upload.
 */
export const documents = sqliteTable("documents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  section: text("section").notNull(),
  /** "Určeno pro": Obecné, Lékař, Sestra… */
  audience: text("audience").notNull(),
  /** The NIS screens it is for, free text, for "Pro tuto obrazovku". */
  screens: text("screens")
    .notNull()
    .default(sql`''`),
  format: text("format", { enum: DOCUMENT_FORMATS }),
  objectKey: text("object_key"),
  /** The uploaded file's name. */
  fileName: text("file_name"),
  size: integer("size"),
  /** A PDF's pages; null for other formats. */
  pages: integer("pages"),
  html: text("html"),
  /** Who uploaded the file (a portal account's name); null: imported. */
  uploadedBy: text("uploaded_by"),
  createdAtMs: integer("created_at_ms").notNull(),
  updatedAtMs: integer("updated_at_ms").notNull(),
  /**
   * The built-in search (src/server/search/builtin.ts) has this version
   * (`updatedAtMs`) of its chunks; every change resets it.
   */
  indexed: integer("indexed", { mode: "boolean" }).notNull().default(zero),
  /** The same for IRIS's search (src/server/search/iris.ts). */
  irisIndexed: integer("iris_indexed", { mode: "boolean" })
    .notNull()
    .default(zero),
  /** Why the built-in search's last pass did not index it; "": no failure. */
  indexError: text("index_error")
    .notNull()
    .default(sql`''`),
  /** The same for IRIS's search. */
  irisIndexError: text("iris_index_error")
    .notNull()
    .default(sql`''`),
});

/** A manual's text in chunks (src/shared/manuals.ts `ChunkText`). */
export const documentChunks = sqliteTable(
  "document_chunks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    documentId: integer("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    anchor: text("anchor").notNull(),
    label: text("label").notNull(),
    text: text("text").notNull(),
  },
  (table) => [index("document_chunks_document_id").on(table.documentId)],
);

/**
 * Deleted manuals, for the search backends to remove their chunks; each
 * sets its own flag once it has.
 */
export const documentDeletions = sqliteTable("document_deletions", {
  documentId: integer("document_id").primaryKey(),
  deletedAtMs: integer("deleted_at_ms").notNull(),
  /** The built-in search removed them. */
  removed: integer("removed", { mode: "boolean" }).notNull().default(zero),
  /** IRIS's search removed them. */
  irisRemoved: integer("iris_removed", { mode: "boolean" })
    .notNull()
    .default(zero),
});

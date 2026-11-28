import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";
import { type ClientConfig, roleAudiencesFrom } from "../shared/config.ts";
import { MetricBatchSchema } from "../shared/metrics.ts";
import { HintRequestSchema, ReportInputSchema } from "../shared/report.ts";
import type { ManualHtmlSchema } from "../shared/manuals.ts";
import { ticketTag } from "./alvao.tsx";
import { CONTENT_TYPES } from "./documents.ts";
import { suggestHint } from "./hint.ts";
import { listManuals, searchManuals } from "./manuals.ts";
import {
  findDocument,
  readDocumentFile,
  saveMetrics,
  saveReport,
  settings,
  waitForTicket,
} from "./state.ts";
import { transcribe } from "./transcribe.ts";
import { llmEndpoint } from "./triage/classify.ts";

// The extension's API, called from its background service worker through
// the typed client (`hc<Api>(serverUrl)`). Mounted before the portal's
// password gate (src/server/web/web.tsx): the extension has no portal
// login. Errors answer `{ error, message }`, the message in Czech.
//
// A report is stored (which starts its triage, see `saveReport`) and
// answered at once; the model's priority suggestion follows in the
// background and reaches the portal over its stream. Reporting never waits
// for, or fails with, the model (D9).

/**
 * A report's replay is a few MB of JSON at most; its images (shared/report.ts)
 * up to 5 x 5 MB, ~34 MB as base64. Room for both.
 */
const REPORT_BODY_LIMIT = 50 * 1024 * 1024;
/** A dictation part (at most 20 s of webm/opus) is under 400 KB. */
const AUDIO_LIMIT = 1024 * 1024;

/** What a validator hook gets: the issues of a failed validation. */
type Validation =
  | { success: true }
  | {
      success: false;
      error: readonly { message: string; path?: readonly unknown[] }[];
    };

/** A validator hook answering 400 with what was wrong, prefixed by `what`. */
function rejectInvalid(what: string) {
  return (result: Validation) => {
    if (!result.success) {
      const detail = result.error
        .map(
          (issue) =>
            `${(issue.path ?? []).map(String).join(".")}: ${issue.message}`,
        )
        .join("; ");
      throw new HTTPException(400, { message: `${what} (${detail}).` });
    }
  };
}

export const api = new Hono()
  .use(
    "/api/*",
    cors({
      origin: (origin) =>
        origin.startsWith("chrome-extension://") ? origin : null,
      allowMethods: ["POST"],
    }),
  )
  .post(
    "/api/report",
    bodyLimit({
      maxSize: REPORT_BODY_LIMIT,
      onError: (context) =>
        context.json(
          { error: "too_large", message: "Hlášení je příliš velké." },
          413,
        ),
    }),
    sValidator("json", ReportInputSchema, rejectInvalid("Neplatné hlášení")),
    async (context) => {
      const input = context.req.valid("json");
      if (
        input.attachments.length > 0 &&
        !(await settings()).reports.attachments
      ) {
        throw new HTTPException(400, {
          message: "Přílohy jsou vypnuté. Odešlete hlášení bez obrázků.",
        });
      }
      const id = await saveReport(input);
      return context.json({ id }, 201);
    },
  )
  // A sent report's ALVAO ticket number ("T71SD"), once it is filed: waits
  // for it up to the setting (waitForTicket), then null.
  .get(
    "/api/report/:id/ticket",
    sValidator(
      "param",
      z.object({ id: z.coerce.number().int() }),
      rejectInvalid("Neplatné hlášení"),
    ),
    async (context) => {
      const ticketId = await waitForTicket(context.req.valid("param").id);
      return context.json({
        ticket: ticketId === null ? null : ticketTag(ticketId),
      });
    },
  )
  .post(
    "/api/metrics",
    sValidator("json", MetricBatchSchema, rejectInvalid("Neplatné metriky")),
    async (context) => {
      await saveMetrics(context.req.valid("json"));
      return context.body(null, 204);
    },
  )
  // The report window's help suggestion (hint.ts); aborted with the request.
  .post(
    "/api/hint",
    bodyLimit({
      maxSize: REPORT_BODY_LIMIT,
      onError: (context) =>
        context.json(
          { error: "too_large", message: "Záznam je příliš velký." },
          413,
        ),
    }),
    sValidator("json", HintRequestSchema, rejectInvalid("Neplatný dotaz")),
    async (context) =>
      context.json(
        await suggestHint(context.req.valid("json"), context.req.raw.signal),
      ),
  )
  // What the extension follows of the settings; public, read-only.
  .get("/api/config", async (context) => {
    const { dictation, reports, model } = await settings();
    return context.json({
      dictation: { google: dictation.google, whisper: dictation.whisper },
      attachments: reports.attachments,
      // Only the language model writes it.
      hint: llmEndpoint(model) === null ? "off" : model.hint,
      nisUser: {
        selector: reports.nisUserSelector,
        pattern: reports.nisUserPattern,
      },
      roleAudiences: roleAudiencesFrom(reports.roleAudiences),
      nisVersion: {
        selector: reports.nisVersionSelector,
        pattern: reports.nisVersionPattern,
      },
      patient: {
        name: {
          selector: reports.patientNameSelector,
          pattern: reports.patientNamePattern,
        },
        birthNumber: {
          selector: reports.patientBirthNumberSelector,
          pattern: reports.patientBirthNumberPattern,
        },
        id: {
          selector: reports.patientIdSelector,
          pattern: reports.patientIdPattern,
        },
      },
    } satisfies ClientConfig);
  })
  // Dictation's Whisper engine: one part of a recording in, its text out.
  .post(
    "/api/transcribe",
    bodyLimit({
      maxSize: AUDIO_LIMIT,
      onError: (context) =>
        context.json(
          { error: "too_large", message: "Nahrávka je příliš dlouhá." },
          413,
        ),
    }),
    sValidator(
      "form",
      z.object({ audio: z.file() }),
      rejectInvalid("Neplatná nahrávka"),
    ),
    async (context) => {
      const { whisper, whisperUrl } = (await settings()).dictation;
      if (!whisper) {
        throw new HTTPException(403, {
          message: "Diktování přes Whisper je vypnuté. Napište text ručně.",
        });
      }
      return context.json({
        text: await transcribe(context.req.valid("form").audio, whisperUrl),
      });
    },
  )
  // The Návody tab: the list, full-text search, a Markdown manual's HTML,
  // and a manual's file (a PDF is shown in an iframe on the NIS page and
  // in the portal, so it may be framed).
  .get("/api/manuals", async (context) => context.json(await listManuals()))
  .get(
    "/api/manuals/search",
    sValidator(
      "query",
      // `screen`: the user's NIS screen, `audiences` (comma-separated)
      // those of the user's role (ClientConfig), whose manuals rank higher.
      z.object({
        q: z.string().max(200),
        screen: z.string().max(200).optional(),
        audiences: z.string().max(1000).optional(),
      }),
      rejectInvalid("Neplatné hledání"),
    ),
    async (context) => {
      const { q, screen, audiences = "" } = context.req.valid("query");
      return context.json(
        await searchManuals(
          q,
          screen,
          audiences.split(",").filter((audience) => audience !== ""),
        ),
      );
    },
  )
  .get(
    "/api/manuals/:id/html",
    sValidator(
      "param",
      z.object({ id: z.coerce.number().int() }),
      rejectInvalid("Neplatný návod"),
    ),
    async (context) => {
      const html = (await findDocument(context.req.valid("param").id))?.html;
      if (html == null) {
        throw new HTTPException(404, { message: "Návod není v Markdownu." });
      }
      return context.json({ html } satisfies z.infer<typeof ManualHtmlSchema>);
    },
  )
  .get(
    "/api/manuals/:id/file",
    sValidator(
      "param",
      z.object({ id: z.coerce.number().int() }),
      rejectInvalid("Neplatný návod"),
    ),
    async (context) => {
      const file = await readDocumentFile(context.req.valid("param").id);
      if (file === null) {
        throw new HTTPException(404, { message: "Návod nemá soubor." });
      }
      return context.body(new Uint8Array(file.data), 200, {
        "Content-Type": CONTENT_TYPES[file.format],
        // Its name in the viewer's title and when saved.
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        // Replaces the app's CSP (web.tsx keeps a route's own), which
        // forbids framing and plugins.
        "Content-Security-Policy": "frame-ancestors *",
        "Cache-Control": "no-cache",
      });
    },
  )
  .onError((error, context) => {
    if (error instanceof HTTPException) {
      return context.json(
        { error: "invalid", message: error.message },
        error.status,
      );
    }
    console.error("Report API failed", error);
    return context.json(
      { error: "internal", message: "Interní chyba serveru." },
      500,
    );
  });

export type Api = typeof api;

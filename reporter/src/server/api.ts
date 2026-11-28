import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { ReportInputSchema } from "../shared/report.ts";
import { saveReport } from "./state.ts";

// The extension's API, called from its background service worker through
// the typed client (`hc<Api>(serverUrl)`). Mounted before the portal's
// password gate (src/server/web/web.tsx): the extension has no portal
// login. Errors answer `{ error, message }`, the message in Czech.

/** A report is under 1 MB of JSON (10-20 s of replay); ample headroom. */
const REPORT_BODY_LIMIT = 50 * 1024 * 1024;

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
    sValidator("json", ReportInputSchema, (result) => {
      if (!result.success) {
        const detail = result.error
          .map(
            (issue) =>
              `${(issue.path ?? []).map(String).join(".")}: ${issue.message}`,
          )
          .join("; ");
        throw new HTTPException(400, {
          message: `Neplatné hlášení (${detail}).`,
        });
      }
    }),
    async (context) => {
      const id = await saveReport(context.req.valid("json"));
      return context.json({ id }, 201);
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

import assert from "node:assert/strict";
import { type Context, Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { bodyLimit } from "hono/body-limit";
import { etag } from "hono/etag";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";
import { staticCacheControl } from "../assets.ts";
import { listDevices, signedInDevice } from "../auth/devices.ts";
import { gzipCompress } from "../compress.ts";
import { datastarSse, readSignals, readSignalsRequired } from "../datastar.tsx";
import { db } from "../db.ts";
import { devModeApp } from "../dev-mode.tsx";
import { env } from "../env.ts";
import { api } from "../api.ts";
import { searchManuals } from "../manuals.ts";
import { METRIC_TEXT_MAX } from "../../shared/metrics.ts";
import { reports } from "../schema.ts";
import {
  type Account,
  BUILT_IN_ADMIN,
  addDocument,
  deleteDocument,
  findAccount,
  failingBeforeReport,
  findDocument,
  listDocuments,
  replaceDocumentFile,
  updateDocument,
  findReport,
  similarReports,
  alvaoTicketPriority,
  listAttachments,
  listReports,
  listUsers,
  METRIC_FAILURES,
  metricsOverview,
  readAttachment,
  readReportEventsGzip,
  saveSettings,
  settings,
} from "../state.ts";
import {
  SYSTEM_IDS,
  type SettingValue,
  type SystemId,
  fieldsOf,
  groupsOf,
  optionFields,
  systemFormSchema,
} from "../settings.ts";
import { testTask } from "../model-test.ts";
import { exhaustiveCheck } from "../utils.ts";
import { type AppEnv, authGate, canManageDevice, mountAuth } from "./auth.tsx";
import { busyActions } from "./busy.ts";
import { DocPage, DocsPage, openedFor } from "./docs.tsx";
import { ReloadTab } from "./connection.tsx";
import { Layout } from "./layout.tsx";
import { METRICS_RANGES, METRICS_RANGE_KEYS, MetricsPage } from "./metrics.tsx";
import { ComponentsPage } from "./components-page.tsx";
import {
  PAGE_SIZE,
  REPORT_RANGES,
  ReportPage,
  ReportsPage,
  rangeStart,
} from "./reports.tsx";
import { SettingsView, SignedOutView } from "./settings.tsx";
import {
  type Page,
  type ViewState,
  invalidForm,
  openView,
  savedForm,
  sessionOf,
  mutateView,
  setForm,
  viewSessionOf,
} from "./session.ts";
import { streamUpdates } from "./updates.ts";

// The web layer reads state and renders it; it changes nothing itself
// except per-session view state. Shared changes go through
// src/server/state.ts's writers (the extension's reports, via ../api.ts).
// Every action answers 204 and the change reaches the browser through the
// tab's /updates stream, like every other change; so does the end of its
// control's busy state (./busy).

/**
 * Datastar evaluates its data-* expressions with `Function`, hence
 * 'unsafe-eval'. Datastar 1.0.3+ has a nonce-based CSP mode, deliberately not
 * used: it does not protect against injected data-* attributes, which run
 * anyway. Escaping and sanitizing output is the real XSS protection. The dev
 * overlay keeps its box in style attributes. Every script, stylesheet and
 * font is our own.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  // The replay shows the recorded page, whose images and fonts come from
  // the hospital system's own server.
  "img-src 'self' data: blob: http: https:",
  "font-src 'self' data: http: https:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

/**
 * /favicon.ico and robots.txt keep a fixed URL, so they are cached for a day
 * rather than forever: a change still lands.
 */
const FIXED_URL_CACHE = "public, max-age=86400";

/** An attachment's tile when its image is not there (colors: input.css). */
const MISSING_ATTACHMENT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="#eff1f4"/><text x="80" y="76" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#6f7a87">Příloha není</text><text x="80" y="96" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#6f7a87">k dispozici</text></svg>`;

// ---------------------------------------------------------------------------
// Pages and the stream
// ---------------------------------------------------------------------------

/**
 * The tab's page, or the signed-out page once its device is gone.
 * `deviceId` is null while the password gate is off. The account is read
 * on every render, so a new name or role shows at once.
 */
async function View({
  sessionId,
  view,
  deviceId,
}: {
  sessionId: string;
  view: ViewState;
  deviceId: string | null;
}) {
  const now = Temporal.Now.instant();
  let account: Account | null = BUILT_IN_ADMIN;
  if (deviceId !== null) {
    const device = signedInDevice(deviceId, now);
    account = device === null ? null : await findAccount(device.userId);
  }
  if (account === null) {
    return <SignedOutView />;
  }
  // Who is signed in, for the header; none while the gate is off.
  const shown = deviceId === null ? null : account;
  switch (view.page.kind) {
    case "reports": {
      const { kind: _kind, ...filter } = view.page;
      const list = await listReports({
        since: rangeStart(filter.range, now),
        onlyErrors: filter.onlyErrors,
        offset: (filter.page - 1) * PAGE_SIZE,
        limit: PAGE_SIZE,
      });
      return (
        <ReportsPage
          account={shown}
          filter={filter}
          {...list}
          alvaoWebUrl={(await settings()).alvao.webUrl}
        />
      );
    }
    case "report": {
      const report = await findReport(view.page.id);
      return (
        <ReportPage
          account={shown}
          report={report}
          alvaoPriority={
            report === null || report.ticketId === null
              ? undefined
              : await alvaoTicketPriority(report.ticketId)
          }
          similar={await similarReports(view.page.id)}
          attachments={await listAttachments(view.page.id)}
          alvaoWebUrl={(await settings()).alvao.webUrl}
          failingBefore={
            report === null || report.failedRequests === 0
              ? null
              : await failingBeforeReport(report)
          }
        />
      );
    }
    case "metrics": {
      const { kind: _kind, ...filter } = view.page;
      const { bucketMs, buckets } = METRICS_RANGES[filter.range];
      return (
        <MetricsPage
          account={shown}
          filter={filter}
          overview={await metricsOverview({
            now,
            bucketMs,
            buckets,
            instance: filter.instance,
            name: filter.name,
            failure: filter.failure,
          })}
        />
      );
    }
    case "settings": {
      const admin = account.role === "admin";
      const users = await listUsers();
      // Everyone sees their own devices; an admin also everyone else's,
      // by user (the built-in admin's are a user's too).
      const devices = listDevices(now).filter((device) =>
        canManageDevice(account, device),
      );
      const owners: Account[] = [BUILT_IN_ADMIN, ...users];
      return (
        <SettingsView
          sessionId={sessionId}
          account={account}
          forms={view.page.forms}
          settings={admin ? await settings() : null}
          tests={view.page.tests ?? {}}
          gate={
            deviceId === null
              ? null
              : {
                  currentDeviceId: deviceId,
                  users: admin ? users : null,
                  // This device first.
                  mine: devices
                    .filter((device) => device.userId === account.userId)
                    .toSorted(
                      (a, b) =>
                        Number(b.id === deviceId) - Number(a.id === deviceId),
                    ),
                  others: admin
                    ? owners.flatMap((owner) => {
                        const owned = devices.filter(
                          (device) =>
                            device.userId === owner.userId &&
                            owner.userId !== account.userId,
                        );
                        return owned.length === 0
                          ? []
                          : [{ owner, devices: owned }];
                      })
                    : null,
                }
          }
        />
      );
    }
    case "docs": {
      const query = view.page.query.trim();
      return (
        <DocsPage
          sessionId={sessionId}
          account={shown}
          admin={account.role === "admin"}
          manuals={await listDocuments()}
          query={query}
          results={
            query === "" ? null : await searchManuals(query, { meaning: true })
          }
          uploaded={view.page.uploaded}
          expanded={view.page.expanded ?? {}}
          searchExpanded={view.page.searchExpanded ?? {}}
          editing={view.page.editing ?? []}
          forms={view.page.forms ?? {}}
        />
      );
    }
    case "doc":
      return (
        <DocPage
          sessionId={sessionId}
          account={shown}
          admin={account.role === "admin"}
          manual={await findDocument(view.page.id)}
          page={view.page.page}
          form={view.page.form}
          fileError={view.page.fileError}
        />
      );
    case "components":
      return <ComponentsPage account={shown} />;
    default:
      return exhaustiveCheck(view.page);
  }
}

/**
 * The request's device on a private route; null while the gate is off.
 */
function deviceIdOf(context: Context<AppEnv>, gate: boolean): string | null {
  const device = context.get("device");
  assert(
    !gate || device !== null,
    "with the gate on, authGate turns away requests without a device before any private route",
  );
  return device?.id ?? null;
}

/** A report id from the URL; anything else is a 404. */
function reportId(raw: string): number {
  const id = z.coerce.number().int().positive().safeParse(raw);
  if (!id.success) {
    throw new HTTPException(404, { message: "Hlášení neexistuje." });
  }
  return id.data;
}

/**
 * A page load: a new view session showing `page`. The only place a view
 * session starts, so a tab the server forgot reloads to get here (see
 * `streamUpdates`).
 */
async function pageResponse(
  context: Context<AppEnv>,
  page: Page,
  deviceId: string | null,
): Promise<Response> {
  const session = openView({ page });
  return await context.html(
    <Layout sessionId={session.id} replay={page.kind === "report"}>
      <View sessionId={session.id} view={session.view} deviceId={deviceId} />
    </Layout>,
  );
}

/** A manual's id from the URL or a query; anything else is a 404. */
function documentId(raw: string | undefined): number {
  const id = z.coerce.number().int().positive().safeParse(raw);
  if (!id.success) {
    throw new HTTPException(404, { message: "Návod neexistuje." });
  }
  return id.data;
}

/** Several files at the upload's 20 MB each. */
const UPLOAD_LIMIT = 100 * 1024 * 1024;

/** A manual's facts' form. */
const DocumentFormSchema = z.object({
  title: z.string().trim().min(1, "Vyplňte název.").max(200),
  section: z.string().trim().max(100),
  audience: z.string().trim().max(100),
  screens: z.string().trim().max(300),
});

/** A manuals' tree branch (its key, ./docs.tsx) to open or close. */
const TreeToggleSchema = z.object({
  node: z.string().max(1000),
  open: z.enum(["0", "1"]),
});

/** The manuals' search, typed; the URL's is cut the same. */
const DocsSearchSchema = z.object({
  q: z.string().transform((q) => q.trim().slice(0, 200)),
});

/** An upload's facts: the tree branch it went into (none: Nezařazené). */
const UploadPlaceSchema = DocumentFormSchema.omit({ title: true })
  .partial()
  .transform(({ section = "", audience = "", screens = "" }) => ({
    section,
    audience,
    screens,
  }));

/** The report list's URL; anything off falls back to the default. */
const ReportsQuerySchema = z
  .object({
    range: z.enum(REPORT_RANGES).catch("7"),
    errors: z.literal("1").optional().catch(undefined),
    page: z.coerce.number().int().min(1).max(100_000).catch(1),
  })
  .transform(({ errors, ...rest }) => ({
    ...rest,
    onlyErrors: errors !== undefined,
  }));

/** The metrics page's URL; anything off falls back to the default. */
const MetricsQuerySchema = z.object({
  range: z.enum(METRICS_RANGE_KEYS).catch("1h"),
  instance: z.string().min(1).max(METRIC_TEXT_MAX).nullable().catch(null),
  name: z.string().min(1).max(METRIC_TEXT_MAX).nullable().catch(null),
  failure: z.enum(METRIC_FAILURES).catch("all"),
});

/** Which system a settings form saves, from its URL; else a 400. */
function systemOf(context: Context<AppEnv>): SystemId {
  const query = z.enum(SYSTEM_IDS).safeParse(context.req.query("system"));
  if (!query.success) {
    throw new HTTPException(400, { message: "Neznámá část nastavení." });
  }
  return query.data;
}

/** What the app is built with; src/server/main.ts passes the environment's. */
export interface AppOptions {
  /**
   * AUTH_PASSWORD_HASH: with it the password gate is on, without it the
   * app is open (src/server/auth/password.ts).
   */
  passwordHash: string | undefined;
}

export function createApp({ passwordHash }: AppOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const gate = passwordHash !== undefined;

  // First, so every response gets these headers, the gate's 401s and
  // redirects, errors and 404s included.
  app.use("*", async (context, next) => {
    await next();
    // A route may set its own (the manuals' PDF, which is framed).
    if (!context.res.headers.has("Content-Security-Policy")) {
      context.header("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    }
    context.header("X-Content-Type-Options", "nosniff");
    // Not "no-referrer": with it browsers send `Origin: null` on a form post,
    // which breaks any same-origin check on writes.
    context.header("Referrer-Policy", "same-origin");
    if (env.NODE_ENV === "production") {
      context.header("Strict-Transport-Security", "max-age=31536000");
    }
  });

  // The extension's API, before the gate: the extension has no portal
  // login. Registered first, its routes answer without reaching the
  // middleware below.
  app.route("/", api);

  // Deny by default while the password gate is on: before every other route
  // and middleware, so nothing is served to a request without a signed-in
  // device unless ./auth lists it as public (the login page and what it
  // loads). Off, it lets everything through.
  app.use("*", authGate(gate));

  app.use("/static/*", etag());
  app.use("*", gzipCompress());
  app.use("/static/*", async (context, next) => {
    await next();
    if (context.res.status === 200) {
      context.header(
        "Cache-Control",
        staticCacheControl(
          context.req.path.replace(/^\//, ""),
          context.req.query("v"),
        ),
      );
    }
  });
  app.use("/static/*", serveStatic({ root: "./" }));

  // Old browsers and crawlers request /favicon.ico unprompted; serve the real
  // icon there instead of rendering a 404 page.
  app.use(
    "/favicon.ico",
    serveStatic({
      path: "./static/favicon.ico",
      onFound: (_path, context) => {
        context.header("Cache-Control", FIXED_URL_CACHE);
      },
    }),
  );

  app.get("/robots.txt", (context) => {
    context.header("Cache-Control", FIXED_URL_CACHE);
    return context.text("User-agent: *\nAllow: /\n");
  });
  app.get("/health", async (context) => {
    context.header("Cache-Control", "no-store");
    try {
      await db.select({ id: reports.id }).from(reports).limit(1);
      return context.text("OK");
    } catch {
      return context.text("Service Unavailable", 503);
    }
  });

  app.get("/", async (context) => {
    const filter = ReportsQuerySchema.parse(context.req.query());
    return await pageResponse(
      context,
      { kind: "reports", ...filter },
      deviceIdOf(context, gate),
    );
  });
  app.get("/reports/:id", async (context) => {
    const id = reportId(context.req.param("id"));
    return await pageResponse(
      context,
      { kind: "report", id },
      deviceIdOf(context, gate),
    );
  });
  /**
   * The report's rrweb events for the replay player, a JSON array stored
   * gzipped and sent as it is: every browser accepts gzip. The browser
   * counts decoded bytes, so for its progress bar it gets the decoded size
   * too: gzip's trailer holds it (ISIZE, the last 4 bytes, little-endian,
   * modulo 4 GiB), so the blob is never inflated here. 404: no such
   * report, or its object is missing (the player says so).
   */
  app.get("/reports/:id/events", async (context) => {
    const events = await readReportEventsGzip(
      reportId(context.req.param("id")),
    );
    if (events === null) {
      return context.text("Záznam není k dispozici.", 404);
    }
    return context.body(new Uint8Array(events), 200, {
      "Content-Type": "application/json",
      "Content-Encoding": "gzip",
      "X-Uncompressed-Length": String(events.readUInt32LE(events.length - 4)),
    });
  });
  /**
   * An image the report came with, for its thumbnail and full view. When
   * there is none, or its object is missing, a 404 that is still an image
   * (the browser shows it): a tile saying so instead of a broken image.
   */
  app.get("/reports/:id/attachments/:attachmentId", async (context) => {
    const attachment = await readAttachment(
      reportId(context.req.param("id")),
      reportId(context.req.param("attachmentId")),
    );
    if (attachment === null) {
      return context.body(MISSING_ATTACHMENT, 404, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "no-store",
      });
    }
    return context.body(new Uint8Array(attachment.data), 200, {
      "Content-Type": attachment.type,
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  });
  app.get("/metrics", async (context) => {
    const filter = MetricsQuerySchema.parse(context.req.query());
    return await pageResponse(
      context,
      { kind: "metrics", ...filter },
      deviceIdOf(context, gate),
    );
  });
  // Every shared component, as a reference while building pages.
  if (env.NODE_ENV === "development") {
    app.get(
      "/components",
      async (context) =>
        await pageResponse(
          context,
          { kind: "components" },
          deviceIdOf(context, gate),
        ),
    );
  }
  app.get(
    "/docs",
    async (context) =>
      await pageResponse(
        context,
        { kind: "docs", query: (context.req.query("q") ?? "").slice(0, 200) },
        deviceIdOf(context, gate),
      ),
  );
  app.get("/docs/:id", async (context) => {
    const id = documentId(context.req.param("id"));
    if ((await findDocument(id)) === null) {
      throw new HTTPException(404, { message: "Návod neexistuje." });
    }
    const doc: Page = { kind: "doc", id };
    // A search hit's PDF page (`?page=N`, its anchor).
    const page = context.req.query("page") ?? "";
    if (/^\d{1,5}$/.test(page)) {
      doc.page = `page=${page}`;
    }
    return await pageResponse(context, doc, deviceIdOf(context, gate));
  });
  app.get(
    "/settings",
    async (context) =>
      await pageResponse(
        context,
        { kind: "settings", forms: {} },
        deviceIdOf(context, gate),
      ),
  );

  /** The tab's stream of page renders; see `streamUpdates`. */
  app.get("/updates", async (context) => {
    const sessionId = await sessionOf(context.req);
    const deviceId = deviceIdOf(context, gate);
    return datastarSse(context, async (sender) => {
      await streamUpdates(sessionId, sender, {
        render: (view) => (
          <View sessionId={sessionId} view={view} deviceId={deviceId} />
        ),
        signedIn: () =>
          deviceId === null ||
          signedInDevice(deviceId, Temporal.Now.instant()) !== null,
        reload: () => <ReloadTab />,
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Actions: validate, then change the state or the view state, and
  // answer 204.
  // ---------------------------------------------------------------------------

  // Every action, the ones ./auth mounts below included: one sent from a
  // busy control ends its busy state on the tab's stream when it is done,
  // and a retry of it (same request id) is not run again.
  // Uploads are refused by their size before anything reads them.
  app.use(
    "/actions/documents/*",
    bodyLimit({
      maxSize: UPLOAD_LIMIT,
      onError: (context) => context.text("Soubory jsou příliš velké.", 413),
    }),
  );
  app.use("/actions/*", busyActions());

  // A settings system's form (`?system=`); an empty secret keeps the
  // stored one.
  app.post("/actions/settings", async (context) => {
    const session = await viewSessionOf(context.req);
    const system = systemOf(context);
    const form = systemFormSchema(system).safeParse(
      await readSignals(context.req),
    );
    if (form.success) {
      await saveSettings(system, form.data);
    }
    setForm(
      session,
      system,
      form.success ? savedForm() : invalidForm(form.error),
    );
    return context.body(null, 204);
  });

  app.post("/actions/settings/remove-secret", async (context) => {
    const system = systemOf(context);
    const field = context.req.query("field");
    const isSecret = fieldsOf(system).some(
      ([name, definition]) => name === field && definition.kind === "secret",
    );
    if (field === undefined || !isSecret) {
      throw new HTTPException(400, { message: "Neznámé pole." });
    }
    await saveSettings(system, { [field]: "" });
    return context.body(null, 204);
  });

  // Puts back the defaults of an option not in use (`?group=&option=`):
  // what it had stored goes. The chosen option's are not cleared here.
  app.post("/actions/settings/clear-option", async (context) => {
    const system = systemOf(context);
    const group = context.req.query("group") ?? "";
    const option = context.req.query("option") ?? "";
    const choice = Object.entries(
      groupsOf(system).find(([name]) => name === group)?.[1].fields ?? {},
    ).find(([, field]) => field.kind === "choice");
    const fields = optionFields({ system, group, option });
    const values: Record<string, SettingValue> = (await settings())[system];
    if (
      choice === undefined ||
      fields.length === 0 ||
      values[choice[0]] === option
    ) {
      throw new HTTPException(400, { message: "Nelze smazat." });
    }
    await saveSettings(
      system,
      Object.fromEntries(fields.map(([name, field]) => [name, field.default])),
    );
    return context.body(null, 204);
  });

  // Runs a task group's test (`?system=tasks&group=`) with the saved
  // settings; the result shows in that group on this tab.
  app.post("/actions/settings/test", async (context) => {
    const session = await viewSessionOf(context.req);
    const system = systemOf(context);
    const group = z
      .enum(["priority", "title", "hint"])
      .safeParse(context.req.query("group"));
    if (system !== "tasks" || !group.success) {
      throw new HTTPException(400, { message: "Neznámý test." });
    }
    const result = await testTask(group.data);
    mutateView(session, (view) => {
      if (view.page.kind === "settings") {
        view.page.tests = {
          ...view.page.tests,
          [`${system}.${group.data}`]: result,
        };
      }
    });
    return context.body(null, 204);
  });

  // Manuals (admins only, ADMIN_ROUTES in ./auth). Each uploaded file is
  // a new manual titled by it, with the facts of the tree branch it was
  // uploaded into; on this tab its branch opens with its facts' form, and
  // what was refused shows.
  app.post("/actions/documents/upload", async (context) => {
    const session = await viewSessionOf(context.req);
    const uploadedBy = context.get("account")?.displayName ?? null;
    const form = await context.req.formData();
    const place = UploadPlaceSchema.safeParse(Object.fromEntries(form));
    if (!place.success) {
      throw new HTTPException(400, { message: "Neplatné zařazení." });
    }
    const ids: number[] = [];
    const errors: string[] = [];
    for (const file of form.getAll("files")) {
      if (!(file instanceof File) || file.name === "") {
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await addDocument(
        { name: file.name, bytes },
        place.data,
        uploadedBy,
      );
      if (result.ok) {
        ids.push(result.value);
      } else {
        errors.push(result.error);
      }
    }
    mutateView(session, (view) => {
      if (view.page.kind === "docs") {
        view.page.uploaded = {
          at: Temporal.Now.instant().epochMilliseconds,
          added: ids.length,
          errors,
        };
        view.page.editing = [...(view.page.editing ?? []), ...ids];
        if (ids.length > 0) {
          view.page.expanded = openedFor(view.page.expanded, place.data);
        }
      }
    });
    return context.body(null, 204);
  });

  // A manual's facts, from its page or its form in the tree (where its
  // new branch opens).
  app.post("/actions/documents/update", async (context) => {
    const session = await viewSessionOf(context.req);
    const id = documentId(context.req.query("id"));
    const form = DocumentFormSchema.safeParse(await readSignals(context.req));
    if (form.success) {
      await updateDocument(id, form.data);
    }
    const state = form.success ? savedForm() : invalidForm(form.error);
    mutateView(session, (view) => {
      if (view.page.kind === "doc") {
        view.page.form = state;
      }
      if (view.page.kind === "docs") {
        view.page.forms = { ...view.page.forms, [id]: state };
        if (form.success) {
          view.page.expanded = openedFor(view.page.expanded, form.data);
        }
      }
    });
    return context.body(null, 204);
  });

  // The tree's view state on this tab: the search's query (a new one opens
  // all it shows), a branch opened or closed (while searching, for this
  // query only: clearing it brings back the tab's own), a manual's form
  // closed (Hotovo).
  app.post("/actions/documents/search", async (context) => {
    const session = await viewSessionOf(context.req);
    const { q } = await readSignalsRequired(context.req, DocsSearchSchema);
    mutateView(session, (view) => {
      if (view.page.kind === "docs" && view.page.query !== q) {
        view.page.query = q;
        view.page.searchExpanded = {};
      }
    });
    return context.body(null, 204);
  });

  app.post("/actions/documents/toggle", async (context) => {
    const session = await viewSessionOf(context.req);
    const query = TreeToggleSchema.safeParse(context.req.query());
    if (!query.success) {
      throw new HTTPException(400, { message: "Neplatná skupina." });
    }
    const { node, open } = query.data;
    mutateView(session, (view) => {
      if (view.page.kind !== "docs") {
        return;
      }
      if (view.page.query.trim() === "") {
        view.page.expanded = { ...view.page.expanded, [node]: open === "1" };
      } else {
        view.page.searchExpanded = {
          ...view.page.searchExpanded,
          [node]: open === "1",
        };
      }
    });
    return context.body(null, 204);
  });

  app.post("/actions/documents/done", async (context) => {
    const session = await viewSessionOf(context.req);
    const id = documentId(context.req.query("id"));
    mutateView(session, (view) => {
      if (view.page.kind === "docs") {
        view.page.editing = view.page.editing?.filter((each) => each !== id);
      }
    });
    return context.body(null, 204);
  });

  app.post("/actions/documents/replace", async (context) => {
    const session = await viewSessionOf(context.req);
    const id = documentId(context.req.query("id"));
    const file = (await context.req.formData()).get("file");
    if (!(file instanceof File)) {
      throw new HTTPException(400, { message: "Chybí soubor." });
    }
    const result = await replaceDocumentFile(
      id,
      { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) },
      context.get("account")?.displayName ?? "",
    );
    mutateView(session, (view) => {
      if (view.page.kind === "doc") {
        view.page.fileError = result.ok ? undefined : result.error;
      }
    });
    return context.body(null, 204);
  });

  app.post("/actions/documents/delete", async (context) => {
    await deleteDocument(documentId(context.req.query("id")));
    return context.body(null, 204);
  });

  if (passwordHash !== undefined) {
    mountAuth(app, passwordHash);
  }

  if (env.NODE_ENV === "development") {
    app.route("/", devModeApp);
  }

  app.notFound((context) => context.text("Not found", 404));
  app.onError((error, context) => {
    const status = error instanceof HTTPException ? error.status : 500;
    const message =
      error instanceof HTTPException ? error.message : "Internal server error";

    if (status >= 500) {
      console.error("Request failed", error);
    }
    return context.text(message, status);
  });

  return app;
}

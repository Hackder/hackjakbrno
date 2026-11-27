import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";

import { ensureDatabase } from "./db/seed.ts";
import { env } from "./env.ts";
import { faultMiddleware } from "./faults.ts";
import { handleError } from "./http.ts";
import { adminRoutes } from "./routes/admin.ts";
import { apiRoutes } from "./routes/api.ts";

// Errors thrown outside a request and unhandled rejections: log the stack and
// exit (a half-broken server is worse); in dev, src/server/dev.ts restarts it.
process.on("uncaughtException", (error, origin) => {
  console.error(`Fatal ${origin}:`, error);
  process.exit(1);
});

ensureDatabase();

const app = new Hono();
app.onError(handleError);
app.use(
  "/api/*",
  faultMiddleware((request) => app.fetch(request)),
);
app.route("/api", apiRoutes);
app.route("/admin-api", adminRoutes);
app.all("/api/*", (c) =>
  c.json({ error: "not_found", message: "Neznámý požadavek." }, 404),
);

// Production serves the built client; in dev Vite serves it and proxies here.
if (env.isProduction) {
  app.use("/*", serveStatic({ root: env.clientDist }));
}

serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(`Chameleon server on http://localhost:${String(info.port)}`);
});

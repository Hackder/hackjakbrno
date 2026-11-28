import { serve } from "@hono/node-server";
import { flushDeviceWrites, loadDevices } from "./auth/devices.ts";
import { closeDb, db } from "./db.ts";
import { ensureDotEnv, env } from "./env.ts";
import { importStartingManuals, startRetries } from "./state.ts";
import { createApp } from "./web/web.tsx";

// Process start: `.env`, the signed-in devices, the manuals, the server,
// and shutdown.

if (env.NODE_ENV === "development") {
  ensureDotEnv();
}

if (env.AUTH_PASSWORD_HASH !== undefined) {
  // Signed-in devices, before serving: the gate looks them up in memory.
  await loadDevices(db);
} else if (env.NODE_ENV === "production") {
  console.warn(
    "AUTH_PASSWORD_HASH is not set: the portal is public, anyone who can reach it can use it",
  );
}

// A new database starts with the manuals we had.
await importStartingManuals();

const app = createApp({ passwordHash: env.AUTH_PASSWORD_HASH });

const server = serve(
  { fetch: app.fetch, hostname: env.HOST, port: env.PORT },
  (info) => {
    console.log(`\n  Reporter   http://${env.HOST}:${String(info.port)}\n`);
  },
);

startRetries();

// `tsx watch` restarts with SIGTERM, Ctrl+C is SIGINT. First the server
// stops, closing the /updates streams (they never end on their own), so no
// request changes anything any more; then the queued device writes finish,
// and only then the database closes.
async function shutdown(): Promise<void> {
  await new Promise((resolve) => {
    server.close(resolve);
    if ("closeAllConnections" in server) {
      server.closeAllConnections();
    }
  });
  await flushDeviceWrites();
  closeDb();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());

// `pnpm db:push` runs drizzle-kit under `node --env-file-if-exists=.env`, so
// this file (and src/server/env.ts) read .env the way the server does.
import { defineConfig } from "drizzle-kit";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { env } from "./src/server/env.ts";

if (env.DATABASE_URL.startsWith("file:")) {
  mkdirSync(dirname(env.DATABASE_URL.slice("file:".length)), {
    recursive: true,
  });
}

export default defineConfig({
  schema: "./src/server/schema.ts",
  dialect: "turso",
  dbCredentials: { url: env.DATABASE_URL },
});

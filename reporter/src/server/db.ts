import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { env } from "./env.ts";
import * as schema from "./schema.ts";

// The tables come from `pnpm db:push` (drizzle.config.ts, which also makes
// the database file's folder); `pnpm dev` runs it before the server.
const client = createClient({ url: env.DATABASE_URL });

export const db = drizzle(client, { schema });
export type Db = typeof db;

/** Releases the libSQL connection, on shutdown. */
export function closeDb(): void {
  client.close();
}

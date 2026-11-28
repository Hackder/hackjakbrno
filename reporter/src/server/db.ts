import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { env } from "./env.ts";
import * as schema from "./schema.ts";

// The tables come from `pnpm db:push` (drizzle.config.ts, which also makes
// the database file's folder); `pnpm dev` runs it before the server.
const client = createClient({ url: env.DATABASE_URL });
// WAL (kept in the file once set): a write that fails with SQLITE_BUSY on
// one pooled connection (the search indexer) no longer makes another
// connection's transaction fail at COMMIT (a report lost). No busy_timeout:
// everything runs on one thread, so waiting only blocks the other writer.
await client.execute("PRAGMA journal_mode = WAL");

export const db = drizzle(client, { schema });
export type Db = typeof db;

/** Releases the libSQL connection, on shutdown. */
export function closeDb(): void {
  client.close();
}

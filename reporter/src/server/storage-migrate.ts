import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { z } from "zod/v4";
import { env } from "./env.ts";

// One-time upgrade (`pnpm storage:migrate`; `pnpm db:push` runs it first):
// moves the replays and images that older versions kept in SQLite blobs
// (reports.events_gzip, report_attachments.data) into the object store
// (settings: storage) and their keys into the new columns, then drops the
// blob columns, so the push that follows only adds columns. Idempotent:
// only rows without a key are moved, one report at a time, and a database
// without the blob columns is left alone. Also drops reports.final_priority
// (the portal's priority before ALVAO was connected) for the same reason.
// Remove once every database is migrated.

// No database yet (a fresh checkout): nothing to move. Checked before db.ts
// opens the file, which would create it.
if (
  env.DATABASE_URL.startsWith("file:") &&
  !existsSync(env.DATABASE_URL.slice("file:".length))
) {
  process.exit(0);
}
const { sql } = await import("drizzle-orm");
const { db } = await import("./db.ts");
const { settings } = await import("./state.ts");
const { newReportKeys, objectStore } = await import("./storage.ts");

async function columnsOf(table: string): Promise<string[]> {
  const rows = await db.all(sql.raw(`pragma table_info(${table})`));
  return z
    .array(z.object({ name: z.string() }))
    .parse(rows)
    .map((row) => row.name);
}

const reportColumns = await columnsOf("reports");
if (reportColumns.includes("final_priority")) {
  await db.run(sql`alter table reports drop column final_priority`);
}

// A blob column left: a run to finish. (The images' table may predate
// attachments: then there are none to move.)
const withReplays = reportColumns.includes("events_gzip");
const withImages = (await columnsOf("report_attachments")).includes("data");
if (!withReplays && !withImages) {
  process.exit(0);
}
if (!reportColumns.includes("replay_key")) {
  await db.run(sql`alter table reports add column replay_key text`);
}
if (
  withImages &&
  !(await columnsOf("report_attachments")).includes("object_key")
) {
  await db.run(sql`alter table report_attachments add column object_key text`);
}

if (withImages) {
  // Images of reports deleted without the cascade (SQLite's foreign keys
  // are off unless asked for) belong to nothing, and would get no key.
  await db.run(
    sql`delete from report_attachments where report_id not in (select id from reports)`,
  );
}
const store = objectStore((await settings()).storage);
const pending = z
  .array(z.object({ id: z.number() }))
  .parse(
    await db.all(
      sql`select id from reports where replay_key is null order by id`,
    ),
  );
for (const { id } of pending) {
  const [report] = z
    .array(z.object({ events: z.instanceof(ArrayBuffer) }))
    .parse(
      await db.all(
        sql`select events_gzip as events from reports where id = ${id}`,
      ),
    );
  assert(report !== undefined, "the id was just read from the table");
  const images = withImages
    ? z
        .array(
          z.object({
            id: z.number(),
            name: z.string(),
            data: z.instanceof(ArrayBuffer),
          }),
        )
        .parse(
          await db.all(
            sql`select id, name, data from report_attachments where report_id = ${id} order by id`,
          ),
        )
    : [];
  // The objects first, then the keys: a key never points at nothing.
  const keys = newReportKeys();
  const moved = images.map((image, at) => ({
    ...image,
    key: keys.attachment(at, image.name),
  }));
  await store.put(keys.replay, Buffer.from(report.events));
  for (const { key, data } of moved) {
    await store.put(key, Buffer.from(data));
  }
  await db.transaction(async (tx) => {
    await tx.run(
      sql`update reports set replay_key = ${keys.replay} where id = ${id}`,
    );
    for (const { id: imageId, key } of moved) {
      await tx.run(
        sql`update report_attachments set object_key = ${key} where id = ${imageId}`,
      );
    }
  });
}
// Every row has its key now: the key columns as schema.ts declares them,
// and no blob columns, so the push that follows only adds what is new.
// Left to the push, adding NOT NULL to a column with values makes
// drizzle-kit empty the table first, and a column added where one is
// dropped makes it ask whether it is a rename (a prompt, so no TTY fails).
await db.run(
  sql`alter table reports alter column replay_key to replay_key text not null`,
);
if (withImages) {
  await db.run(
    sql`alter table report_attachments alter column object_key to object_key text not null`,
  );
  await db.run(sql`alter table report_attachments drop column data`);
}
if (withReplays) {
  await db.run(sql`alter table reports drop column events_gzip`);
}
console.log(
  `Moved ${String(pending.length)} reports' replays and images to the object store`,
);

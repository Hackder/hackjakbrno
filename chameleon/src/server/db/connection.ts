import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { type z } from "zod/v4";

import { jsonParse } from "../../shared/std.ts";
import { env } from "../env.ts";

let database: DatabaseSync | null = null;

/** The process-wide SQLite connection, opened (and its folder created) on first use. */
export function db(): DatabaseSync {
  if (database === null) {
    mkdirSync(dirname(env.dbPath), { recursive: true });
    // Wait for a lock held by another process (`pnpm db:reset`, a second
    // server) instead of failing at once with "database is locked".
    database = new DatabaseSync(env.dbPath, { timeout: 5000 });
    database.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  }
  return database;
}

/**
 * Runs a SELECT and parses every row with the schema (usually a shared API
 * entity, so rows go straight to the client). Alias conventions decode
 * columns SQLite cannot type: `"doctor:json"` holds json_object(...) text
 * (see staffJson), `"acute:bool"` holds 0/1. The suffix is dropped.
 */
export function select<Row extends z.ZodType>(
  schema: Row,
  sql: string,
  ...params: SQLInputValue[]
): z.output<Row>[] {
  return db()
    .prepare(sql)
    .all(...params)
    .map((raw) => {
      const row = Object.entries(raw).map(([column, value]) => {
        if (column.endsWith(":json")) {
          const parsed = value === null ? null : jsonParse(String(value));
          return [
            column.slice(0, -5),
            parsed?.ok === true ? parsed.value : null,
          ];
        }
        if (column.endsWith(":bool")) {
          return [column.slice(0, -5), value === 1];
        }
        return [column, value];
      });
      return schema.parse(Object.fromEntries(row));
    });
}

/** Runs an INSERT/UPDATE/DELETE; returns the change count and last row id. */
export function execute(sql: string, ...params: SQLInputValue[]) {
  return transaction(() => {
    const result = db()
      .prepare(sql)
      .run(...params);
    return {
      changes: Number(result.changes),
      lastId: Number(result.lastInsertRowid),
    };
  });
}

const discardWrites = new AsyncLocalStorage<true>();
let depth = 0;

/**
 * Runs a request handler whose writes are all thrown away (the
 * silent_save_loss fault): each outermost transaction rolls back as soon as
 * it finishes, so concurrent requests are never affected.
 */
export async function withWritesDiscarded<T>(
  work: () => Promise<T>,
): Promise<T> {
  return discardWrites.run(true, work);
}

/** Runs the callback atomically (nests). Group dependent writes in one. */
export function transaction<T>(work: () => T): T {
  const connection = db();
  connection.exec("SAVEPOINT tx");
  depth += 1;
  try {
    const result = work();
    const discard = depth === 1 && discardWrites.getStore() === true;
    connection.exec(discard ? "ROLLBACK TO tx; RELEASE tx" : "RELEASE tx");
    return result;
  } catch (cause) {
    connection.exec("ROLLBACK TO tx; RELEASE tx");
    throw cause;
  } finally {
    depth -= 1;
  }
}

/** SQL for a StaffRef column from a joined `staff` alias: `${staffJson("d")} AS "doctor:json"`. */
export function staffJson(alias: string): string {
  return `CASE WHEN ${alias}.id IS NULL THEN NULL ELSE json_object('id', ${alias}.id, 'title', ${alias}.title, 'surname', ${alias}.surname, 'firstName', ${alias}.first_name) END`;
}

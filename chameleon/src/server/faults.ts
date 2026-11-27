import { setTimeout as sleep } from "node:timers/promises";

import { createMiddleware } from "hono/factory";
import { z } from "zod/v4";

import {
  type Fault,
  FaultSchema,
  type FaultInput,
  type FaultKind,
  type FaultPatch,
  type FaultStreamEvent,
  isServerFault,
  matchesGlob,
  rollFault,
  SCREEN_HEADER,
} from "../shared/faults.ts";
import { jsonParse } from "../shared/std.ts";
import { execute, select, withWritesDiscarded } from "./db/connection.ts";

/**
 * Fault store + broadcast + HTTP middleware. Every change goes to SQLite
 * first and is then pushed to all SSE subscribers (app tabs and admin pages),
 * so the stream is the single source of fault state for browsers.
 */

const faultColumns = `id, kind, label, enabled AS "enabled:bool", mode, probability, method,
  route_pattern AS routePattern, screen_id AS screenId, action_id AS actionId,
  status, message, delay_ms AS delayMs, variant, hits`;

export function listFaults(): Fault[] {
  return select(FaultSchema, `SELECT ${faultColumns} FROM faults ORDER BY id`);
}

const subscribers = new Set<(event: FaultStreamEvent) => void>();

/** Registers an SSE listener; returns the unsubscribe function. */
export function subscribe(
  listener: (event: FaultStreamEvent) => void,
): () => void {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

export function broadcast(event: FaultStreamEvent): void {
  for (const listener of subscribers) {
    listener(event);
  }
}

/** Applies a change to the faults table and broadcasts the new list. */
export function changeFault(
  change:
    | { type: "create"; input: FaultInput }
    | { type: "update"; id: number; patch: FaultPatch }
    | { type: "delete"; id: number }
    | { type: "hit"; id: number },
): void {
  switch (change.type) {
    case "create": {
      const input = change.input;
      execute(
        `INSERT INTO faults (kind, label, enabled, mode, probability, method, route_pattern,
          screen_id, action_id, status, message, delay_ms, variant)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.kind,
        input.label,
        input.enabled ? 1 : 0,
        input.mode,
        input.probability,
        input.method,
        input.routePattern,
        input.screenId,
        input.actionId,
        input.status,
        input.message,
        input.delayMs,
        input.variant,
      );
      break;
    }
    case "update": {
      const current = listFaults().find((fault) => fault.id === change.id);
      if (current === undefined) {
        return;
      }
      const next = { ...current, ...change.patch };
      execute(
        `UPDATE faults SET kind = ?, label = ?, enabled = ?, mode = ?, probability = ?, method = ?,
          route_pattern = ?, screen_id = ?, action_id = ?, status = ?, message = ?, delay_ms = ?,
          variant = ? WHERE id = ?`,
        next.kind,
        next.label,
        next.enabled ? 1 : 0,
        next.mode,
        next.probability,
        next.method,
        next.routePattern,
        next.screenId,
        next.actionId,
        next.status,
        next.message,
        next.delayMs,
        next.variant,
        change.id,
      );
      break;
    }
    case "delete": {
      execute("DELETE FROM faults WHERE id = ?", change.id);
      break;
    }
    case "hit": {
      // A "once" fault disables itself after firing.
      execute(
        "UPDATE faults SET hits = hits + 1, enabled = CASE mode WHEN 'once' THEN 0 ELSE enabled END WHERE id = ?",
        change.id,
      );
      break;
    }
  }
  broadcast({ type: "faults", faults: listFaults() });
}

/** Rolls the enabled faults of a kind the server checks itself; a hit is recorded. */
export function faultFires(kind: FaultKind): boolean {
  const fault = listFaults().find(
    (candidate) => candidate.kind === kind && rollFault(candidate),
  );
  if (fault !== undefined) {
    changeFault({ type: "hit", id: fault.id });
  }
  return fault !== undefined;
}

/** Marks an internally re-dispatched request so faults are not applied twice. */
const REDISPATCH_HEADER = "x-chameleon-fault-redispatch";

/**
 * Applies the enabled server-side faults that match the request. `dispatch`
 * re-runs a rewritten request through the app (wrong_data/other_patient).
 */
export function faultMiddleware(
  dispatch: (request: Request) => Response | Promise<Response>,
) {
  return createMiddleware(async (c, next) => {
    if (c.req.header(REDISPATCH_HEADER) !== undefined) {
      await next();
      return undefined;
    }
    const method = c.req.method;
    const isWrite = method !== "GET";
    const screen = c.req.header(SCREEN_HEADER) ?? null;
    const firing = listFaults().filter((fault) => {
      const methodMatches = fault.method === null || fault.method === method;
      const routeMatches =
        fault.routePattern === null ||
        matchesGlob(fault.routePattern, c.req.path);
      const screenMatches =
        fault.screenId === null || fault.screenId === screen;
      const writeOnly =
        fault.kind === "silent_save_loss" || fault.kind === "validation_error";
      if (
        !isServerFault(fault.kind) ||
        !methodMatches ||
        !routeMatches ||
        !screenMatches
      ) {
        return false;
      }
      return (isWrite || !writeOnly) && rollFault(fault);
    });
    for (const fault of firing) {
      changeFault({ type: "hit", id: fault.id });
    }

    // Delays first, then the faults that replace the response, in order.
    for (const fault of firing) {
      if (fault.kind === "latency") {
        await sleep(fault.delayMs ?? 3000);
      }
    }
    for (const fault of firing) {
      if (fault.kind === "hang") {
        await sleep(fault.delayMs ?? 120_000);
        return c.json(
          {
            error: "timeout",
            message: "Vypršel časový limit požadavku na server.",
          },
          504,
        );
      }
      if (fault.kind === "http_error") {
        // SAFETY: the admin API validates status as an integer 400..599.
        const status = (fault.status ?? 500) as 500;
        return c.json(
          {
            error: "server_error",
            message: fault.message ?? "Interní chyba serveru.",
          },
          status,
        );
      }
      if (fault.kind === "validation_error") {
        return c.json(
          {
            error: "validation",
            message: fault.message ?? "Neplatná data formuláře.",
          },
          // SAFETY: the admin API validates status as an integer 400..599.
          (fault.status ?? 422) as 422,
        );
      }
    }

    // Wrong patient: re-run the request with another patient's id in the path.
    const wrongData = firing.find((fault) => fault.kind === "wrong_data");
    const patientMatch = /\/patients\/(\d+)/u.exec(c.req.path);
    if (wrongData?.variant === "other_patient" && patientMatch !== null) {
      const ids = select(
        z.object({ id: z.number() }),
        "SELECT id FROM patients ORDER BY id",
      ).map((row) => row.id);
      const current = Number(patientMatch[1]);
      const other = ids[(ids.indexOf(current) + 1) % ids.length] ?? current;
      const url = new URL(c.req.url);
      url.pathname = url.pathname.replace(
        `/patients/${String(current)}`,
        `/patients/${String(other)}`,
      );
      const headers = new Headers(c.req.raw.headers);
      headers.set(REDISPATCH_HEADER, "1");
      return dispatch(
        new Request(url, {
          method,
          headers,
          body: isWrite ? await c.req.text() : null,
        }),
      );
    }

    // Silent save loss: the handler runs and answers, its writes are rolled back.
    if (firing.some((fault) => fault.kind === "silent_save_loss")) {
      await withWritesDiscarded(next);
    } else {
      await next();
    }
    // Garbled values: rotate strings between rows and skew numbers.
    if (
      wrongData?.variant === "garble" &&
      c.res.headers.get("content-type")?.startsWith("application/json") === true
    ) {
      const parsed = jsonParse(await c.res.clone().text());
      const body = z.json().safeParse(parsed.ok ? parsed.value : null);
      if (body.success) {
        c.res = new Response(JSON.stringify(garble(body.data)), c.res);
      }
    }
    return undefined;
  });
}

type Json = z.infer<ReturnType<typeof z.json>>;

/** Keeps ids and structure; swaps string fields between sibling rows, skews numbers. */
function garble(value: Json): Json {
  if (Array.isArray(value)) {
    const rows = value.map(garble);
    return rows.map((row, index) => {
      const next = rows[(index + 1) % rows.length];
      if (!isJsonObject(row) || !isJsonObject(next)) {
        return row;
      }
      return Object.fromEntries(
        Object.entries(row).map(([key, field]) => {
          const swap =
            z.string().safeParse(next[key]).success &&
            !key.toLowerCase().endsWith("id");
          return [key, swap ? (next[key] ?? field) : field];
        }),
      );
    });
  }
  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => {
        const number = z.number().safeParse(field);
        const isId = key === "id" || key.endsWith("Id");
        return [
          key,
          number.success && !isId
            ? Math.round(number.data * 1.7 * 100) / 100
            : garble(field),
        ];
      }),
    );
  }
  return value;
}

function isJsonObject(value: Json | undefined): value is Record<string, Json> {
  return (
    value !== null &&
    value !== undefined &&
    !Array.isArray(value) &&
    z.record(z.string(), z.json()).safeParse(value).success
  );
}

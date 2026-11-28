import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod/v4";

import { IdParams } from "../../shared/api/common.ts";
import {
  FaultInputSchema,
  FaultPatchSchema,
  TriggerBodySchema,
} from "../../shared/faults.ts";
import { resetDatabase } from "../db/seed.ts";
import { broadcast, changeFault, listFaults, subscribe } from "../faults.ts";
import { rejectInvalid } from "../http.ts";
import { listUsers, loggedUserId, setLoggedUser } from "./session.ts";

/** /admin-api: fault management for admin.html, and the fault stream for the app. */
export const adminRoutes = new Hono()
  .get("/faults", (c) => c.json({ faults: listFaults() }))
  .post("/faults", sValidator("json", FaultInputSchema, rejectInvalid), (c) => {
    changeFault({ type: "create", input: c.req.valid("json") });
    return c.json({ ok: true });
  })
  .patch(
    "/faults/:id",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", FaultPatchSchema, rejectInvalid),
    (c) => {
      changeFault({
        type: "update",
        id: c.req.valid("param").id,
        patch: c.req.valid("json"),
      });
      return c.json({ ok: true });
    },
  )
  .delete("/faults/:id", sValidator("param", IdParams, rejectInvalid), (c) => {
    changeFault({ type: "delete", id: c.req.valid("param").id });
    return c.json({ ok: true });
  })
  // The app reports a client-side fault that fired (counts hits, ends "once").
  .post(
    "/faults/:id/hit",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      changeFault({ type: "hit", id: c.req.valid("param").id });
      return c.json({ ok: true });
    },
  )
  .post(
    "/trigger",
    sValidator("json", TriggerBodySchema, rejectInvalid),
    (c) => {
      broadcast({ type: "trigger", trigger: c.req.valid("json") });
      return c.json({ ok: true });
    },
  )
  // Who is logged in to the app (its header); every app tab follows.
  .get("/users", (c) =>
    c.json({ users: listUsers(), loggedUserId: loggedUserId() }),
  )
  .put(
    "/logged-user",
    sValidator("json", z.object({ id: z.number().int() }), rejectInvalid),
    (c) => {
      const { id } = c.req.valid("json");
      if (!listUsers().some((user) => user.id === id)) {
        return c.json({ error: "unknown user" }, 400);
      }
      setLoggedUser(id);
      broadcast({ type: "user_changed" });
      return c.json({ ok: true });
    },
  )
  .post("/reset-db", (c) => {
    resetDatabase("keep-faults");
    broadcast({ type: "db_reset" });
    return c.json({ ok: true });
  })
  // One SSE stream per tab: current faults on connect, then every change.
  .get("/fault-stream", (c) =>
    streamSSE(c, async (stream) => {
      const unsubscribe = subscribe((event) => {
        void stream.writeSSE({ data: JSON.stringify(event) });
      });
      stream.onAbort(unsubscribe);
      await stream.writeSSE({
        data: JSON.stringify({ type: "faults", faults: listFaults() }),
      });
      while (!stream.aborted) {
        await stream.sleep(25_000);
        await stream.write(": keep-alive\n\n");
      }
    }),
  );
export type AdminRoutes = typeof adminRoutes;

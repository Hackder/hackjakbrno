import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { now } from "../../shared/clock.ts";
import { IdParams } from "../../shared/api/common.ts";
import {
  ChangeWaitingStateBodySchema,
  MoveWaitingEntryBodySchema,
  UpdateWaitingEntryBodySchema,
  type WaitingEntry,
  WaitingEntrySchema,
  WaitingListQuerySchema,
} from "../../shared/api/waiting-room.ts";
import { execute, select, staffJson } from "../db/connection.ts";
import { loggedUser } from "../db/seed-data.ts";
import { rejectInvalid } from "../http.ts";

const entrySelect = `
  SELECT w.id, w.date, w.planned, w.arrival, w.departure, w.department_code AS departmentCode,
    w.room, w.call_id AS callId, w.acute AS "acute:bool", w.note, w.workplace, w.state,
    json_object('id', p.id, 'cardNo', p.card_no, 'surname', p.surname, 'firstName', p.first_name,
      'birthNumber', p.birth_number) AS "patient:json",
    ${staffJson("d")} AS "doctor:json"
  FROM waiting_entries w
  JOIN patients p ON p.id = w.patient_id
  LEFT JOIN staff d ON d.id = w.doctor_id`;

function loadEntry(id: number): WaitingEntry {
  const [entry] = select(
    WaitingEntrySchema,
    `${entrySelect} WHERE w.id = ?`,
    id,
  );
  if (entry === undefined) {
    throw new HTTPException(404, {
      message: "Záznam v čekárně nebyl nalezen.",
    });
  }
  return entry;
}

export const waitingRoomRoutes = new Hono()
  // The day's list for the chosen scope (Oddělení / Moje čekárna / Pracoviště / Jiná).
  .get(
    "/waiting-room",
    sValidator("query", WaitingListQuerySchema, rejectInvalid),
    (c) => {
      const query = c.req.valid("query");
      const departmentCode =
        query.scope === "jina"
          ? (query.department ?? loggedUser.departmentCode)
          : loggedUser.departmentCode;
      let filter = "w.department_code = ?";
      let value: string | number = departmentCode;
      if (query.scope === "moje") {
        filter = "w.doctor_id = ?";
        value = loggedUser.staffId;
      } else if (query.scope === "pracoviste") {
        filter = "w.workplace = ?";
        value = loggedUser.workplace;
      }
      const entries = select(
        WaitingEntrySchema,
        `${entrySelect} WHERE w.date = ? AND ${filter} ORDER BY w.planned`,
        query.date,
        value,
      );
      return c.json({ date: query.date, departmentCode, entries });
    },
  )
  // Right-panel state buttons; arrival/departure times follow the state.
  .put(
    "/waiting-room/:id/state",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", ChangeWaitingStateBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const { state } = c.req.valid("json");
      const time = now().toString().slice(0, 16);
      const leaves = state === "ukonceno" || state === "odbaveni";
      const arrives = state !== "objednan" && state !== "storno";
      execute(
        `UPDATE waiting_entries SET state = ?, updated_at = ?,
           arrival = CASE WHEN ? THEN COALESCE(arrival, ?) ELSE arrival END,
           departure = CASE WHEN ? THEN COALESCE(departure, ?) ELSE NULL END
         WHERE id = ?`,
        state,
        time,
        arrives ? 1 : 0,
        time,
        leaves ? 1 : 0,
        time,
        id,
      );
      return c.json({ entry: loadEntry(id) });
    },
  )
  // F3-Opravit
  .patch(
    "/waiting-room/:id",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", UpdateWaitingEntryBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      execute(
        "UPDATE waiting_entries SET note = ?, room = ?, acute = ? WHERE id = ?",
        body.note,
        body.room,
        body.acute ? 1 : 0,
        id,
      );
      return c.json({ entry: loadEntry(id) });
    },
  )
  // Na jiné oddělení
  .put(
    "/waiting-room/:id/department",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", MoveWaitingEntryBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      execute(
        "UPDATE waiting_entries SET department_code = ? WHERE id = ?",
        c.req.valid("json").departmentCode,
        id,
      );
      return c.json({ entry: loadEntry(id) });
    },
  );

import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";

import { now, today } from "../../shared/clock.ts";
import { IdParams } from "../../shared/api/common.ts";
import {
  AddBillingBodySchema,
  autoBilledCodes,
  billingCodes,
  ChangeBillingQuantityBodySchema,
  CreateRtCourseBodySchema,
  CreateRtRequestBodySchema,
  missingRequired,
  OWN_ICP,
  recordForms,
  requestSections,
  RtBillingItemSchema,
  RtCourseSchema,
  RtListQuerySchema,
  type RtRecord,
  RtRecordSchema,
  RtRequestSchema,
  type RtSeries,
  RtSeriesSchema,
  SaveRtRecordBodySchema,
} from "../../shared/api/radiotherapy.ts";
import { execute, select, staffJson, transaction } from "../db/connection.ts";
import { loggedUser } from "../db/seed-data.ts";
import { rejectInvalid } from "../http.ts";

const patientJson = `json_object('id', p.id, 'cardNo', p.card_no, 'surname', p.surname,
  'firstName', p.first_name, 'birthNumber', p.birth_number, 'birthDate', p.birth_date, 'city', p.city)`;

const requestSelect = `
  SELECT r.id, r.created_at AS createdAt, r.state, r.data AS "data:json",
    ${patientJson} AS "patient:json", ${staffJson("a")} AS "author:json"
  FROM rt_requests r
  JOIN patients p ON p.id = r.patient_id
  JOIN staff a ON a.id = r.author_id`;

const seriesSelect = `
  SELECT s.id, s.number, s.started_at AS startedAt, s.closed_at AS closedAt,
    ${patientJson} AS "patient:json",
    json_object('id', r.id, 'createdAt', r.created_at, 'state', r.state, 'data', json(r.data),
      'author', json(${staffJson("a")})) AS "request:json"
  FROM rt_series s
  JOIN patients p ON p.id = s.patient_id
  JOIN rt_requests r ON r.id = s.request_id
  JOIN staff a ON a.id = r.author_id`;

const recordSelect = `
  SELECT x.id, x.kind, x.course_id AS courseId, x.created_at AS createdAt,
    x.signed AS "signed:bool", x.billed AS "billed:bool", x.data AS "data:json",
    ${staffJson("a")} AS "author:json"
  FROM rt_records x
  JOIN staff a ON a.id = x.author_id`;

/** "V čekárně": the patient is in today's waiting room. */
const inWaitingRoom = `(?1 = '0' OR EXISTS (SELECT 1 FROM waiting_entries w
  WHERE w.patient_id = p.id AND w.date = ?2 AND w.state != 'storno'))`;

function stamp(): string {
  return now().toString().slice(0, 16);
}

function loadSeries(id: number): RtSeries {
  const [series] = select(RtSeriesSchema, `${seriesSelect} WHERE s.id = ?`, id);
  if (series === undefined) {
    throw new HTTPException(404, {
      message: "Série radioterapie nebyla nalezena.",
    });
  }
  return series;
}

function loadRecord(id: number): RtRecord {
  const [record] = select(RtRecordSchema, `${recordSelect} WHERE x.id = ?`, id);
  if (record === undefined) {
    throw new HTTPException(404, { message: "Záznam nebyl nalezen." });
  }
  return record;
}

function requireFilled(missing: readonly string[]): void {
  if (missing.length > 0) {
    throw new HTTPException(422, {
      message: `Vyplňte povinné položky: ${missing.join(", ")}.`,
    });
  }
}

function requireUnsigned(record: RtRecord): void {
  if (record.signed) {
    throw new HTTPException(409, {
      message: "Záznam je podepsán (OK + Souhlas) a nelze jej měnit.",
    });
  }
}

function requireUnbilled(record: RtRecord): void {
  if (record.billed) {
    throw new HTTPException(409, { message: "Účet je již vyúčtován." });
  }
}

function billingItems(recordId: number) {
  return select(
    RtBillingItemSchema,
    "SELECT id, date, code, quantity FROM rt_billing_items WHERE record_id = ? ORDER BY id",
    recordId,
  );
}

function addBillingItems(
  recordId: number,
  codes: readonly string[],
  date: string,
  quantity: number,
): void {
  for (const code of codes) {
    if (!billingCodes.has(code)) {
      throw new HTTPException(422, {
        message: `Neznámý kód výkonu „${code}“.`,
      });
    }
    execute(
      "INSERT INTO rt_billing_items (record_id, date, code, quantity) VALUES (?, ?, ?, ?)",
      recordId,
      date,
      code,
      quantity,
    );
  }
}

/** The record a billing item belongs to. */
function itemRecordId(itemId: number): number {
  const [row] = select(
    z.object({ recordId: z.number() }),
    "SELECT record_id AS recordId FROM rt_billing_items WHERE id = ?",
    itemId,
  );
  if (row === undefined) {
    throw new HTTPException(404, { message: "Položka účtu nebyla nalezena." });
  }
  return row.recordId;
}

/** IČP of the request a record's series came from. */
function requesterIcp(recordId: number): string | null {
  const [row] = select(
    z.object({ icp: z.string().nullable() }),
    `SELECT json_extract(r.data, '$.icp') AS icp
     FROM rt_records x JOIN rt_series s ON s.id = x.series_id JOIN rt_requests r ON r.id = s.request_id
     WHERE x.id = ?`,
    recordId,
  );
  if (row === undefined) {
    throw new HTTPException(404, { message: "Záznam nebyl nalezen." });
  }
  return row.icp;
}

export const radiotherapyRoutes = new Hono()
  // Radioterapie a požadavky: request tabs (pending/done) and series tabs (active/closed).
  .get(
    "/rt/requests",
    sValidator("query", RtListQuerySchema, rejectInvalid),
    (c) => {
      const { state, waiting } = c.req.valid("query");
      const requests = select(
        RtRequestSchema,
        `${requestSelect} WHERE r.state = ?3 AND ${inWaitingRoom} ORDER BY r.created_at DESC`,
        waiting,
        today().toString(),
        state,
      );
      return c.json({ requests });
    },
  )
  .get(
    "/rt/series",
    sValidator("query", RtListQuerySchema, rejectInvalid),
    (c) => {
      const { state, waiting } = c.req.valid("query");
      const series = select(
        RtSeriesSchema,
        `${seriesSelect} WHERE (s.closed_at IS NULL) = ?3 AND ${inWaitingRoom} ORDER BY s.started_at DESC`,
        waiting,
        today().toString(),
        state === "active" ? 1 : 0,
      );
      return c.json({ series });
    },
  )
  // Nová žádanka RT: OK saves and sends the request.
  .post(
    "/patients/:id/rt-requests",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", CreateRtRequestBodySchema, rejectInvalid),
    (c) => {
      const { data } = c.req.valid("json");
      requireFilled(missingRequired(requestSections, data));
      const { lastId } = execute(
        "INSERT INTO rt_requests (patient_id, created_at, author_id, state, data) VALUES (?, ?, ?, 'pending', ?)",
        c.req.valid("param").id,
        stamp(),
        loggedUser.staffId,
        JSON.stringify(data),
      );
      const [request] = select(
        RtRequestSchema,
        `${requestSelect} WHERE r.id = ?`,
        lastId,
      );
      return c.json({ request });
    },
  )
  // Nová radioterapie: opens a series from a pending request.
  .post(
    "/rt/requests/:id/series",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const seriesId = transaction(() => {
        const [request] = select(
          RtRequestSchema,
          `${requestSelect} WHERE r.id = ?`,
          id,
        );
        if (request === undefined) {
          throw new HTTPException(404, { message: "Žádanka nebyla nalezena." });
        }
        if (request.state !== "pending") {
          throw new HTTPException(409, {
            message: "Žádanka již byla vyřízena.",
          });
        }
        execute("UPDATE rt_requests SET state = 'done' WHERE id = ?", id);
        const { lastId } = execute(
          "INSERT INTO rt_series (number, patient_id, request_id, started_at) VALUES (0, ?, ?, ?)",
          request.patient.id,
          id,
          stamp(),
        );
        execute(
          "UPDATE rt_series SET number = 13700 + id WHERE id = ?",
          lastId,
        );
        return lastId;
      });
      return c.json({ series: loadSeries(seriesId) });
    },
  )
  // Karta radioterapie: the series with all its records and simulation courses.
  .get("/rt/series/:id", sValidator("param", IdParams, rejectInvalid), (c) => {
    const { id } = c.req.valid("param");
    const series = loadSeries(id);
    const records = select(
      RtRecordSchema,
      `${recordSelect} WHERE x.series_id = ? ORDER BY x.created_at DESC, x.id DESC`,
      id,
    );
    const courses = select(
      RtCourseSchema,
      "SELECT id, kind, name, created_at AS createdAt FROM rt_courses WHERE series_id = ? ORDER BY id",
      id,
    );
    return c.json({ series, records, courses });
  })
  // F4-Nový (OK / OK + Souhlas); Ukončení closes the series, kontroly get their výkon.
  .post(
    "/rt/series/:id/records",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", SaveRtRecordBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      // Chronic toxicity is still recorded after the end (the Ukončení flow ends with it).
      if (loadSeries(id).closedAt !== null && body.kind !== "toxicita") {
        throw new HTTPException(409, {
          message:
            "Radioterapie je ukončena, do série nelze přidávat další záznamy.",
        });
      }
      requireFilled(
        missingRequired(recordForms[body.kind].sections, body.data),
      );
      const recordId = transaction(() => {
        const created = stamp();
        const { lastId } = execute(
          `INSERT INTO rt_records (series_id, course_id, kind, created_at, author_id, signed, data)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          id,
          body.courseId,
          body.kind,
          created,
          loggedUser.staffId,
          body.sign ? 1 : 0,
          JSON.stringify(body.data),
        );
        addBillingItems(
          lastId,
          autoBilledCodes.get(body.kind) ?? [],
          created.slice(0, 10),
          1,
        );
        if (body.kind === "ukonceni") {
          execute(
            "UPDATE rt_series SET closed_at = ? WHERE id = ?",
            created,
            id,
          );
        }
        return lastId;
      });
      return c.json({ record: loadRecord(recordId) });
    },
  )
  // F3-Opravit
  .put(
    "/rt/records/:id",
    sValidator("param", IdParams, rejectInvalid),
    sValidator(
      "json",
      SaveRtRecordBodySchema.pick({ data: true, sign: true }),
      rejectInvalid,
    ),
    (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const record = loadRecord(id);
      requireUnsigned(record);
      requireFilled(
        missingRequired(recordForms[record.kind].sections, body.data),
      );
      execute(
        "UPDATE rt_records SET data = ?, signed = ? WHERE id = ?",
        JSON.stringify(body.data),
        body.sign ? 1 : 0,
        id,
      );
      return c.json({ record: loadRecord(id) });
    },
  )
  // F5-Smazat
  .delete(
    "/rt/records/:id",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      requireUnsigned(loadRecord(id));
      transaction(() => {
        execute("DELETE FROM rt_billing_items WHERE record_id = ?", id);
        execute("DELETE FROM rt_records WHERE id = ?", id);
      });
      return c.json({ deleted: id });
    },
  )
  // Simulace: Nový kurz / Nový BRT
  .post(
    "/rt/series/:id/courses",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", CreateRtCourseBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const { kind } = c.req.valid("json");
      loadSeries(id);
      // One statement: the name numbers the courses of this kind ("Kurz 2").
      execute(
        `INSERT INTO rt_courses (series_id, kind, name, created_at)
         SELECT ?1, ?2, ?3 || ' ' || (count(*) + 1), ?4 FROM rt_courses WHERE series_id = ?1 AND kind = ?2`,
        id,
        kind,
        kind === "kurz" ? "Kurz" : "BRT",
        stamp(),
      );
      return c.json({ ok: true });
    },
  )
  // Položky účtování of one record.
  .get(
    "/rt/records/:id/billing",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      return c.json({ record: loadRecord(id), items: billingItems(id) });
    },
  )
  // Zpracuj (one code) or a package from Seznamy.
  .post(
    "/rt/records/:id/billing",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", AddBillingBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      requireUnbilled(loadRecord(id));
      transaction(() =>
        addBillingItems(id, body.codes, body.date, body.quantity),
      );
      return c.json({ items: billingItems(id) });
    },
  )
  // +1 / -1
  .put(
    "/rt/billing-items/:id",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", ChangeBillingQuantityBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      requireUnbilled(loadRecord(itemRecordId(id)));
      execute(
        "UPDATE rt_billing_items SET quantity = ? WHERE id = ?",
        c.req.valid("json").quantity,
        id,
      );
      return c.json({ ok: true });
    },
  )
  .delete(
    "/rt/billing-items/:id",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      requireUnbilled(loadRecord(itemRecordId(id)));
      execute("DELETE FROM rt_billing_items WHERE id = ?", id);
      return c.json({ ok: true });
    },
  )
  // Vyúčtovat: closes the account and sends it to the insurer.
  .post(
    "/rt/records/:id/bill",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const record = loadRecord(id);
      requireUnbilled(record);
      if (billingItems(id).length === 0) {
        throw new HTTPException(422, {
          message: "Účet neobsahuje žádné výkony.",
        });
      }
      if (record.kind === "konzilium" && requesterIcp(id) === OWN_ICP) {
        throw new HTTPException(422, {
          message: `Chyba při účtování: žadatel je shodný s provádějícím (IČP ${OWN_ICP}).`,
        });
      }
      execute("UPDATE rt_records SET billed = 1 WHERE id = ?", id);
      return c.json({ record: loadRecord(id) });
    },
  );

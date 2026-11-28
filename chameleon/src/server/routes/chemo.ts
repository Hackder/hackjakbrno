import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";

import { now } from "../../shared/clock.ts";
import { IdParams } from "../../shared/api/common.ts";
import {
  ChemoPlanItemSchema,
  ChemoPlanParams,
  ChemoPlanSchema,
  ChemoRegimenItemSchema,
  ChemoRegimenSchema,
  MeasurementSchema,
  NewMeasurementBodySchema,
  PatientAlertSchema,
  type SaveChemoPlanBody,
  SaveChemoPlanBodySchema,
  VerifyAdministrationBodySchema,
  bodySurface,
} from "../../shared/api/chemo.ts";
import { execute, select, staffJson, transaction } from "../db/connection.ts";
import { loggedUser, regimenOrderCutoffs } from "../db/seed-data.ts";
import { faultFires } from "../faults.ts";
import { rejectInvalid } from "../http.ts";

/**
 * Chemoterapie, regimen picker, chemo plan. Tables: chemo_regimens,
 * chemo_regimen_items, chemo_plans, chemo_plan_items, measurements,
 * patient_alerts. Schemas: shared/api/chemo.ts.
 * Keep patient-scoped paths under /patients/:id/... (wrong_data relies on it).
 */

/** Writes the plan header and replaces its items (one transaction: all or nothing). */
function savePlan(
  patientId: number,
  planId: number | null,
  body: SaveChemoPlanBody,
): number {
  return transaction(() => {
    const verified = new Set(
      select(
        z.object({ date: z.string() }),
        "SELECT DISTINCT date FROM chemo_plan_items WHERE plan_id = ? AND administered = 1",
        planId,
      ).map((row) => row.date),
    );
    // Only an explicit status change (Schválit, Ukončit plán) survives a save:
    // any other save of an existing plan returns it to návrh, approved or not.
    const [stored] = select(
      z.object({ status: z.string() }),
      "SELECT status FROM chemo_plans WHERE id = ? AND patient_id = ?",
      planId,
      patientId,
    );
    const status =
      stored === undefined || stored.status !== body.status
        ? body.status
        : "navrh";
    const approvedBy = status === "schvaleny" ? loggedUser.staffId : null;
    let id = planId;
    if (id === null) {
      id = execute(
        `INSERT INTO chemo_plans (patient_id, regimen_id, name, code, kind, date_from, date_to,
           cycle, line, diagnosis, approved_by_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        patientId,
        body.regimenId,
        body.name,
        body.code,
        body.kind,
        body.dateFrom,
        body.dateTo,
        body.cycle,
        body.line,
        body.diagnosis,
        approvedBy,
        status,
        now().toString().slice(0, 16),
      ).lastId;
    } else {
      const { changes } = execute(
        `UPDATE chemo_plans SET regimen_id = ?, name = ?, code = ?, kind = ?, date_from = ?,
           date_to = ?, cycle = ?, line = ?, diagnosis = ?, status = ?,
           approved_by_id = COALESCE(?, approved_by_id)
         WHERE id = ? AND patient_id = ?`,
        body.regimenId,
        body.name,
        body.code,
        body.kind,
        body.dateFrom,
        body.dateTo,
        body.cycle,
        body.line,
        body.diagnosis,
        status,
        approvedBy,
        id,
        patientId,
      );
      if (changes === 0) {
        throw new HTTPException(404, {
          message: "Plán chemoterapie nebyl nalezen.",
        });
      }
      execute("DELETE FROM chemo_plan_items WHERE plan_id = ?", id);
    }
    // Verified days stay verified: only POST …/verify sets `administered`.
    for (const item of body.items) {
      execute(
        `INSERT INTO chemo_plan_items (plan_id, day, date, ord, type, time, duration, medication1,
           unit_dose1, reduction1, total_dose1, medication2, unit_dose2, reduction2, total_dose2,
           administered)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        item.day,
        item.date,
        item.order,
        item.type,
        item.time,
        item.duration,
        item.medication1,
        item.unitDose1,
        item.reduction1,
        item.totalDose1,
        item.medication2,
        item.unitDose2,
        item.reduction2,
        item.totalDose2,
        verified.has(item.date) ? 1 : 0,
      );
    }
    return id;
  });
}

export const chemoRoutes = new Hono()
  // Regimen catalogue of the picker (Výběr režimu chemoterapie).
  .get("/chemo/regimens", (c) =>
    c.json({
      regimens: select(
        ChemoRegimenSchema,
        `SELECT id, name, kind, diagnosis_range AS diagnosisRange, cycle_days AS cycleDays, remark
         FROM chemo_regimens ORDER BY id`,
      ),
    }),
  )
  // The selected regimen's items (Medikace tab).
  .get(
    "/chemo/regimens/:id/items",
    sValidator("param", IdParams, rejectInvalid),
    (c) =>
      c.json({
        items: select(
          ChemoRegimenItemSchema,
          `SELECT id, regimen_id AS regimenId, day_in_cycle AS dayInCycle,
             relative_time AS relativeTime, duration, phase, medication, dose,
             dose_unit AS doseUnit
           FROM chemo_regimen_items WHERE regimen_id = ? ORDER BY day_in_cycle, relative_time`,
          c.req.valid("param").id,
        ),
      }),
  )
  // Seznam chemoterapií with each plan's Plánované léky.
  .get(
    "/patients/:id/chemo-plans",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const plans = select(
        ChemoPlanSchema,
        `SELECT p.id, p.patient_id AS patientId, p.regimen_id AS regimenId, p.name, p.code, p.kind,
           p.date_from AS dateFrom, p.date_to AS dateTo, p.cycle, p.line, p.diagnosis,
           ${staffJson("s")} AS "approvedBy:json", p.status, p.created_at AS createdAt
         FROM chemo_plans p LEFT JOIN staff s ON s.id = p.approved_by_id
         WHERE p.patient_id = ? ORDER BY p.date_from DESC`,
        id,
      );
      const items = select(
        ChemoPlanItemSchema,
        `SELECT i.id, i.plan_id AS planId, i.day, i.date, i.ord AS "order", i.type, i.time,
           i.duration, i.medication1, i.unit_dose1 AS unitDose1, i.reduction1,
           i.total_dose1 AS totalDose1, i.medication2, i.unit_dose2 AS unitDose2, i.reduction2,
           i.total_dose2 AS totalDose2, i.administered AS "administered:bool"
         FROM chemo_plan_items i JOIN chemo_plans p ON p.id = i.plan_id
         WHERE p.patient_id = ? ORDER BY i.date, i.ord, i.time`,
        id,
      );
      return c.json({
        plans: plans.map((plan) => ({
          ...plan,
          items: items.filter((item) => item.planId === plan.id),
        })),
      });
    },
  )
  // OK (uložit) of a new plan.
  .post(
    "/patients/:id/chemo-plans",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", SaveChemoPlanBodySchema, rejectInvalid),
    (c) =>
      c.json({
        planId: savePlan(c.req.valid("param").id, null, c.req.valid("json")),
      }),
  )
  // OK (uložit) of a plan opened with F3-Opravit.
  .put(
    "/patients/:id/chemo-plans/:planId",
    sValidator("param", ChemoPlanParams, rejectInvalid),
    sValidator("json", SaveChemoPlanBodySchema, rejectInvalid),
    (c) => {
      const { id, planId } = c.req.valid("param");
      return c.json({ planId: savePlan(id, planId, c.req.valid("json")) });
    },
  )
  // F5-Smazat
  .delete(
    "/patients/:id/chemo-plans/:planId",
    sValidator("param", ChemoPlanParams, rejectInvalid),
    (c) => {
      const { id, planId } = c.req.valid("param");
      transaction(() => {
        execute(
          `DELETE FROM chemo_plan_items
           WHERE plan_id IN (SELECT id FROM chemo_plans WHERE id = ? AND patient_id = ?)`,
          planId,
          id,
        );
        const { changes } = execute(
          "DELETE FROM chemo_plans WHERE id = ? AND patient_id = ?",
          planId,
          id,
        );
        if (changes === 0) {
          throw new HTTPException(404, {
            message: "Plán chemoterapie nebyl nalezen.",
          });
        }
      });
      return c.json({ ok: true });
    },
  )
  // Verifikovat: the pharmacy accepts the day's order only before the regimen's
  // cutoff, unless a pharmacy note justifies the exception.
  .post(
    "/patients/:id/chemo-plans/:planId/verify",
    sValidator("param", ChemoPlanParams, rejectInvalid),
    sValidator("json", VerifyAdministrationBodySchema, rejectInvalid),
    (c) => {
      const { id, planId } = c.req.valid("param");
      const { date, pharmacyNote } = c.req.valid("json");
      const [plan] = select(
        z.object({ name: z.string(), status: z.string() }),
        "SELECT name, status FROM chemo_plans WHERE id = ? AND patient_id = ?",
        planId,
        id,
      );
      if (plan === undefined) {
        throw new HTTPException(404, {
          message: "Plán chemoterapie nebyl nalezen.",
        });
      }
      if (plan.status !== "schvaleny") {
        throw new HTTPException(422, {
          message:
            "Nepodařilo se provést verifikaci podání!\nPlán není schválen.",
        });
      }
      const cutoff = regimenOrderCutoffs.get(plan.name);
      const current = now();
      const orderedToday = date === current.toPlainDate().toString();
      const afterCutoff =
        orderedToday &&
        current.toPlainTime().toString().slice(0, 5) > (cutoff ?? "24:00");
      // Without a pharmacy note a late order is refused; the order_cutoff fault makes every order late.
      if (cutoff !== undefined && pharmacyNote === "") {
        if (afterCutoff || faultFires("order_cutoff")) {
          throw new HTTPException(422, {
            message: `Nepodařilo se provést verifikaci podání!\nRežim "${plan.name}" bylo možné objednat pouze do ${cutoff}.\nPro schválení výjimky musíte vyplnit poznámku pro lékárnu.`,
          });
        }
      }
      execute(
        "UPDATE chemo_plan_items SET administered = 1 WHERE plan_id = ? AND date = ?",
        planId,
        date,
      );
      return c.json({ ok: true });
    },
  )
  // Přehled měření
  .get(
    "/patients/:id/measurements",
    sValidator("param", IdParams, rejectInvalid),
    (c) =>
      c.json({
        measurements: select(
          MeasurementSchema,
          `SELECT m.id, m.patient_id AS patientId, m.kind, m.value, m.unit,
             m.measured_at AS measuredAt, ${staffJson("s")} AS "measuredBy:json"
           FROM measurements m LEFT JOIN staff s ON s.id = m.measured_by_id
           WHERE m.patient_id = ? ORDER BY m.measured_at DESC, m.id DESC`,
          c.req.valid("param").id,
        ),
      }),
  )
  // Nový záznam měření: height + weight, and the BSA derived from them.
  .post(
    "/patients/:id/measurements",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", NewMeasurementBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const { height, weight } = c.req.valid("json");
      const at = now().toString().slice(0, 16);
      transaction(() => {
        for (const [kind, value, unit] of [
          ["height", height, "cm"],
          ["weight", weight, "kg"],
          ["bsa", bodySurface(height, weight), "m2"],
        ] as const) {
          execute(
            `INSERT INTO measurements (patient_id, kind, value, unit, measured_at, measured_by_id)
             VALUES (?, ?, ?, ?, ?, ?)`,
            id,
            kind,
            value,
            unit,
            at,
            loggedUser.staffId,
          );
        }
      });
      return c.json({ ok: true });
    },
  )
  // Extravazát / Senzitivní reakce lines.
  .get(
    "/patients/:id/alerts",
    sValidator("param", IdParams, rejectInvalid),
    (c) =>
      c.json({
        alerts: select(
          PatientAlertSchema,
          `SELECT id, patient_id AS patientId, kind, title, recorded_at AS recordedAt, atc, hvlp,
             description, medication
           FROM patient_alerts WHERE patient_id = ? ORDER BY recorded_at`,
          c.req.valid("param").id,
        ),
      }),
  );

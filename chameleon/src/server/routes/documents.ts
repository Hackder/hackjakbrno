import assert from "node:assert/strict";

import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";

import { formatDateTime, now } from "../../shared/clock.ts";
import {
  IdParams,
  StaffRefSchema,
  staffFormalName,
} from "../../shared/api/common.ts";
import {
  CreateDocumentBodySchema,
  diagnoses,
  DocumentDetailSchema,
  DocumentParams,
  RecordTypeSchema,
  UpdateDocumentBodySchema,
} from "../../shared/api/documents.ts";
import { execute, select, staffJson } from "../db/connection.ts";
import { loggedUser } from "../db/seed-data.ts";
import { rejectInvalid } from "../http.ts";

const documentSelect = `
  SELECT d.id, d.record_type_id AS recordTypeId, d.title,
    d.created_at AS createdAt, ${staffJson("a")} AS "author:json",
    d.approved_at AS approvedAt, ${staffJson("o")} AS "approvedBy:json", d.status,
    d.department_code AS departmentCode, d.continuous AS "continuous:bool",
    d.billed AS "billed:bool", d.body
  FROM documents d
  JOIN staff a ON a.id = d.author_id
  LEFT JOIN staff o ON o.id = d.approved_by_id`;

/** "ZN - prs NS [C509]", or "[X99]" for a code outside the list. */
function diagnosisText(code: string): string {
  const name = diagnoses.find(([known]) => known === code)?.[1];
  return name === undefined ? `[${code}]` : `${name} [${code}]`;
}

const notFound = new HTTPException(404, {
  message: "Záznam dokumentace nebyl nalezen.",
});

/**
 * Kompletní dokumentace + Nová událost Ambulance.
 * Tables: record_types, documents. Schemas: shared/api/documents.ts.
 */
export const documentRoutes = new Hono()
  // Record types for the left list and the Dokumentace 2 summary.
  .get("/record-types", (c) => {
    const recordTypes = select(
      RecordTypeSchema,
      'SELECT id, name, grp AS "group", color, category FROM record_types ORDER BY sort',
    );
    return c.json({ recordTypes });
  })
  // All documents of the patient, newest first (the screens filter them).
  .get(
    "/patients/:id/documents",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      const documents = select(
        DocumentDetailSchema,
        `${documentSelect} WHERE d.patient_id = ? ORDER BY d.created_at DESC, d.id DESC`,
        c.req.valid("param").id,
      );
      return c.json({ documents });
    },
  )
  // Nová událost Ambulance: uložit; composes the report text like the real system.
  .post(
    "/patients/:id/documents",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", CreateDocumentBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const input = c.req.valid("json");
      const created = now();
      const createdAt = created.toString({ smallestUnit: "minute" });
      const [context] = select(
        z.object({
          typeId: z.number(),
          department: z.string(),
          doctor: StaffRefSchema,
        }),
        `SELECT t.id AS typeId, dep.name AS department, ${staffJson("s")} AS "doctor:json"
         FROM record_types t, departments dep, staff s
         WHERE t.name = 'Ambulance' AND dep.code = ? AND s.id = ?`,
        loggedUser.departmentCode,
        loggedUser.staffId,
      );
      assert(
        context !== undefined,
        "the seed always has the Ambulance type, the user's department and staff",
      );
      const [main, ...others] = input.diagnoses;
      const body = [
        `Ambulance: ${formatDateTime(created)}, odd.: ${context.department}, lékař: ${staffFormalName(context.doctor)}`,
        main === undefined ? null : `hlavní DG: ${diagnosisText(main)}`,
        others.length === 0
          ? null
          : `další DG: ${others.map(diagnosisText).join("; ")}`,
        "vyšetření:",
        input.examination.trim(),
        ...(input.conclusion.trim() === ""
          ? []
          : ["závěr:", input.conclusion.trim()]),
      ]
        .filter((line) => line !== null)
        .join("\n");
      const signed = input.status === "podepsany";
      const { lastId } = execute(
        `INSERT INTO documents (patient_id, record_type_id, title, created_at, author_id,
           approved_at, approved_by_id, status, department_code, continuous, billed, diagnosis, body)
         VALUES (?, ?, 'Ambulantní zpráva (402)', ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
        id,
        context.typeId,
        createdAt,
        loggedUser.staffId,
        signed ? createdAt : null,
        signed ? loggedUser.staffId : null,
        input.status,
        loggedUser.departmentCode,
        main ?? null,
        body,
      );
      return c.json({ id: lastId }, 201);
    },
  )
  // F3-Opravit: the record's text.
  .patch(
    "/patients/:id/documents/:documentId",
    sValidator("param", DocumentParams, rejectInvalid),
    sValidator("json", UpdateDocumentBodySchema, rejectInvalid),
    (c) => {
      const { id, documentId } = c.req.valid("param");
      const { changes } = execute(
        "UPDATE documents SET body = ? WHERE id = ? AND patient_id = ?",
        c.req.valid("json").body,
        documentId,
        id,
      );
      if (changes === 0) {
        throw notFound;
      }
      return c.json({ id: documentId });
    },
  )
  // F5-Smazat
  .delete(
    "/patients/:id/documents/:documentId",
    sValidator("param", DocumentParams, rejectInvalid),
    (c) => {
      const { id, documentId } = c.req.valid("param");
      const { changes } = execute(
        "DELETE FROM documents WHERE id = ? AND patient_id = ?",
        documentId,
        id,
      );
      if (changes === 0) {
        throw notFound;
      }
      return c.json({ id: documentId });
    },
  );

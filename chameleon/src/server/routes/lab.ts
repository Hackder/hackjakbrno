import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";

import { IdParams } from "../../shared/api/common.ts";
import {
  LabResultSchema,
  LabResultsQuerySchema,
} from "../../shared/api/lab.ts";
import { select } from "../db/connection.ts";
import { rejectInvalid } from "../http.ts";

/**
 * Laboratorní výsledky. Table: lab_results. Schemas: shared/api/lab.ts.
 * Keep patient-scoped paths under /patients/:id/... (wrong_data relies on it).
 */
export const labRoutes = new Hono()
  // The patient's results of one laboratory within the chosen time range, newest sample first.
  .get(
    "/patients/:id/lab-results",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("query", LabResultsQuerySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const { source, from } = c.req.valid("query");
      const results = select(
        LabResultSchema,
        `SELECT id, patient_id AS patientId, source, sampled_at AS sampledAt, method, profile,
           lab_date AS labDate, unit, value_text AS valueText, value_number AS valueNumber,
           range, note, evaluation, product_id AS productId
         FROM lab_results
         WHERE patient_id = ? AND source = ? AND sampled_at >= ?
         ORDER BY sampled_at DESC, id`,
        id,
        source,
        from ?? "",
      );
      return c.json({ results });
    },
  );

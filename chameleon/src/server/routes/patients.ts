import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { IdParams } from "../../shared/api/common.ts";
import { PatientSchema, PatientSearch } from "../../shared/api/patients.ts";
import { select } from "../db/connection.ts";
import { rejectInvalid } from "../http.ts";

const patientColumns = `id, card_no AS cardNo, title, surname, first_name AS firstName,
  birth_number AS birthNumber, birth_date AS birthDate, sex, insurer_code AS insurerCode,
  blood_group AS bloodGroup, flag, phone, city`;

export const patientRoutes = new Hono()
  // Patient picker: search by surname/first name or RČ prefix.
  .get("/patients", sValidator("query", PatientSearch, rejectInvalid), (c) => {
    const { q } = c.req.valid("query");
    const like = `${q.trim()}%`;
    const patients = select(
      PatientSchema,
      `SELECT ${patientColumns} FROM patients
       WHERE surname LIKE ?1 OR first_name LIKE ?1 OR birth_number LIKE ?1 OR (surname || ' ' || first_name) LIKE ?1
       ORDER BY surname, first_name`,
      like,
    );
    return c.json({ patients });
  })
  .get("/patients/:id", sValidator("param", IdParams, rejectInvalid), (c) => {
    const [patient] = select(
      PatientSchema,
      `SELECT ${patientColumns} FROM patients WHERE id = ?`,
      c.req.valid("param").id,
    );
    if (patient === undefined) {
      throw new HTTPException(404, { message: "Pacient nebyl nalezen." });
    }
    return c.json({ patient });
  });

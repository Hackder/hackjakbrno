import { z } from "zod/v4";

import { IsoDateTime } from "./common.ts";

/** Laboratory source, the LAB / PAT predikce / PAT biopsie buttons. */
const LabSourceSchema = z.enum(["LAB", "PAT_PREDIKCE", "PAT_BIOPSIE"]);
export type LabSource = z.infer<typeof LabSourceSchema>;

/** Hodnocení: normal, high, low, pathological. */
const LabEvaluationSchema = z.enum(["N", "H", "L", "P"]);
export type LabEvaluation = z.infer<typeof LabEvaluationSchema>;

export const LabResultSchema = z.object({
  id: z.number().int(),
  patientId: z.number().int(),
  source: LabSourceSchema,
  /** Odběr: when the sample was taken (groups results into "listy"). */
  sampledAt: IsoDateTime,
  /** Metoda: "S_Kreatinin" */
  method: z.string(),
  /** Profil: "Biochemie", "Krevní obraz" */
  profile: z.string(),
  /** Datum lab. */
  labDate: IsoDateTime,
  /** Jednotky */
  unit: z.string().nullable(),
  /** Výsledek text */
  valueText: z.string().nullable(),
  /** Výsledek čís. */
  valueNumber: z.number().nullable(),
  /** Meze: "62 - 106" */
  range: z.string().nullable(),
  /** Poznámka 1 */
  note: z.string().nullable(),
  evaluation: LabEvaluationSchema,
  productId: z.string().nullable(),
});
export type LabResult = z.infer<typeof LabResultSchema>;

/** GET /api/patients/:id/lab-results: one laboratory, optionally from a moment on (the time-range buttons). */
export const LabResultsQuerySchema = z.object({
  source: LabSourceSchema,
  from: IsoDateTime.optional(),
});

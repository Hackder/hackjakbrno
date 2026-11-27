import { z } from "zod/v4";

import { IsoDate, IsoDateTime, StaffRefSchema } from "./common.ts";

const ChemoKindSchema = z.enum(["chemo", "nechemo"]);
export type ChemoKind = z.infer<typeof ChemoKindSchema>;

/** A regimen template from the picker ("Abraxane á 3 týdny"). */
export const ChemoRegimenSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  kind: ChemoKindSchema,
  /** Diagnosis range the regimen is approved for: "C500-C509". */
  diagnosisRange: z.string().nullable(),
  cycleDays: z.number().int(),
  /** Free-text remark shown under the name. */
  remark: z.string().nullable(),
});
export type ChemoRegimen = z.infer<typeof ChemoRegimenSchema>;

/** One row of the regimen detail grid (Dny v cyklu, Relat. čas…). */
export const ChemoRegimenItemSchema = z.object({
  id: z.number().int(),
  regimenId: z.number().int(),
  dayInCycle: z.number().int(),
  relativeTime: z.string(),
  duration: z.string(),
  /** x_Txt: "premedikace" / "medikace" */
  phase: z.string(),
  /** Drug name: "ABRAXANE". */
  medication: z.string(),
  dose: z.number().nullable(),
  doseUnit: z.string().nullable(),
});
export type ChemoRegimenItem = z.infer<typeof ChemoRegimenItemSchema>;

const ChemoPlanStatusSchema = z.enum([
  "navrh",
  "schvaleny",
  "ukonceny",
  "zruseny",
]);
type ChemoPlanStatus = z.infer<typeof ChemoPlanStatusSchema>;

/** A patient's chemotherapy (Seznam chemoterapií row). */
export const ChemoPlanSchema = z.object({
  id: z.number().int(),
  patientId: z.number().int(),
  regimenId: z.number().int().nullable(),
  /** Název režimu (may be empty for an ad-hoc plan). */
  name: z.string(),
  /** Short code shown in quotes: Chemoterapie "abrax1". */
  code: z.string().nullable(),
  kind: ChemoKindSchema,
  dateFrom: IsoDate,
  dateTo: IsoDate.nullable(),
  cycle: z.number().int(),
  line: z.number().int(),
  diagnosis: z.string().nullable(),
  approvedBy: StaffRefSchema.nullable(),
  status: ChemoPlanStatusSchema,
  createdAt: IsoDateTime,
});
export type ChemoPlan = z.infer<typeof ChemoPlanSchema>;

/** Plánované léky row. */
export const ChemoPlanItemSchema = z.object({
  id: z.number().int(),
  planId: z.number().int(),
  day: z.number().int(),
  date: IsoDate,
  order: z.number().int(),
  /** Typ: "M" medikace, "P" premedikace */
  type: z.string(),
  time: z.string(),
  duration: z.string(),
  medication1: z.string(),
  unitDose1: z.string().nullable(),
  reduction1: z.number().int(),
  totalDose1: z.string().nullable(),
  medication2: z.string().nullable(),
  unitDose2: z.string().nullable(),
  reduction2: z.number().int().nullable(),
  totalDose2: z.string().nullable(),
  administered: z.boolean(),
});

const MeasurementKindSchema = z.enum(["weight", "height", "bsa", "gfr"]);
export type MeasurementKind = z.infer<typeof MeasurementKindSchema>;

export const MeasurementSchema = z.object({
  id: z.number().int(),
  patientId: z.number().int(),
  kind: MeasurementKindSchema,
  value: z.number(),
  unit: z.string(),
  measuredAt: IsoDateTime,
  measuredBy: StaffRefSchema.nullable(),
});
export type Measurement = z.infer<typeof MeasurementSchema>;

/** Extravazát / Senzitivní reakce banners on the chemo screens. */
export const PatientAlertSchema = z.object({
  id: z.number().int(),
  patientId: z.number().int(),
  kind: z.enum(["extravazat", "senzitivni_reakce"]),
  title: z.string(),
  recordedAt: IsoDateTime,
  atc: z.string().nullable(),
  hvlp: z.string().nullable(),
  description: z.string().nullable(),
  medication: z.string().nullable(),
});
export type PatientAlert = z.infer<typeof PatientAlertSchema>;

export const chemoPlanStatusLabels = {
  navrh: "návrh",
  schvaleny: "schválený",
  ukonceny: "ukončený",
  zruseny: "zrušený",
} satisfies Record<ChemoPlanStatus, string>;

/** One planned dose as the plan editor sends it; `id` is the editor's row key, `administered` is ignored (only verify sets it). */
const ChemoPlanItemInputSchema = ChemoPlanItemSchema.omit({
  planId: true,
});
export type ChemoPlanItemInput = z.infer<typeof ChemoPlanItemInputSchema>;

/** POST /api/patients/:id/chemo-plans, PUT …/chemo-plans/:planId (OK (uložit)). */
export const SaveChemoPlanBodySchema = z.object({
  regimenId: z.number().int().nullable(),
  name: z.string().max(200),
  code: z.string().max(20).nullable(),
  kind: ChemoKindSchema,
  dateFrom: IsoDate,
  dateTo: IsoDate.nullable(),
  cycle: z.number().int().min(0),
  line: z.number().int().min(0),
  diagnosis: z.string().trim().min(1, "Chyba! Chybí diagnóza.").max(10),
  status: ChemoPlanStatusSchema,
  items: z
    .array(ChemoPlanItemInputSchema)
    .min(1, "Plán neobsahuje žádné podání."),
});
export type SaveChemoPlanBody = z.infer<typeof SaveChemoPlanBodySchema>;

/** Params of /api/patients/:id/chemo-plans/:planId routes. */
export const ChemoPlanParams = z.object({
  id: z.coerce.number().int().positive(),
  planId: z.coerce.number().int().positive(),
});

/** POST …/chemo-plans/:planId/verify (Verifikovat podání of one day). */
export const VerifyAdministrationBodySchema = z.object({
  date: IsoDate,
  /** Poznámka pro lékárnu; allows ordering after the regimen's cutoff. */
  pharmacyNote: z.string().trim().max(500),
});

/** POST /api/patients/:id/measurements (Nový záznam měření). */
export const NewMeasurementBodySchema = z.object({
  height: z.number().min(40).max(250),
  weight: z.number().min(2).max(300),
});

/** Body surface area (DuBois), rounded to 2 decimals like Chameleon: 167 cm, 65 kg → 1.73 m2. */
export function bodySurface(heightCm: number, weightKg: number): number {
  const bsa = 0.007_184 * heightCm ** 0.725 * weightKg ** 0.425;
  return Math.round(bsa * 100) / 100;
}

/**
 * Doses of one planned drug: "100.00 mg/m2" → "173.00 mg" at BSA 1.73.
 * mg/m2 scales with BSA, mg/kg with weight, AUC by Calvert (GFR in ml/s).
 */
export function planDose(
  dose: number,
  unit: string,
  body: { bsa: number; weight: number; gfr: number },
) {
  let total = dose;
  let totalUnit = unit;
  if (unit === "mg/m2") {
    total = dose * body.bsa;
    totalUnit = "mg";
  } else if (unit === "mg/kg") {
    total = dose * body.weight;
    totalUnit = "mg";
  } else if (unit === "AUC") {
    total = dose * (body.gfr * 60 + 25);
    totalUnit = "mg";
  }
  return {
    unitDose: `${dose.toFixed(2)} ${unit}`,
    totalDose: `${total.toFixed(2)} ${totalUnit}`,
  };
}

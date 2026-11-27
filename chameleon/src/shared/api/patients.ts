import { z } from "zod/v4";

import { ageInYears, displayDate, today } from "../clock.ts";
import { IsoDate } from "./common.ts";

export const DepartmentSchema = z.object({
  code: z.string(),
  name: z.string(),
});

export const PatientSchema = z.object({
  id: z.number().int(),
  /** Card number shown after the name: "Karta Hukill Jesus 61". */
  cardNo: z.number().int(),
  /** Academic title shown in the header ("MUDr."), null when none. */
  title: z.string().nullable(),
  surname: z.string(),
  firstName: z.string(),
  /** Rodné číslo without slash, e.g. "5609210882". */
  birthNumber: z.string(),
  birthDate: IsoDate,
  sex: z.enum(["M", "F"]),
  /** Insurance company code ("poj. 205"). */
  insurerCode: z.string(),
  /** null renders as "krevní skupina nevyšetřena". */
  bloodGroup: z.string().nullable(),
  /** Short flag shown after the RČ in the header ("5609210882 | B"). */
  flag: z.string().nullable(),
  phone: z.string().nullable(),
  city: z.string().nullable(),
});
export type Patient = z.infer<typeof PatientSchema>;

/** GET /api/patients?q= (name or RČ prefix; empty = all) */
export const PatientSearch = z.object({ q: z.string().default("") });

/** "Hukill Jesus" (any patient reference: Patient, WaitingPatient…) */
export function patientName(
  patient: Pick<Patient, "surname" | "firstName">,
): string {
  return `${patient.surname} ${patient.firstName}`;
}

/** "5609210882, 08.02.1961, (65 let), krevní skupina nevyšetřena, poj. 205" */
export function patientSummaryLine(patient: Patient): string {
  const birthDate = Temporal.PlainDate.from(patient.birthDate);
  const age = ageInYears(birthDate, today());
  const blood =
    patient.bloodGroup === null
      ? "krevní skupina nevyšetřena"
      : `krevní skupina ${patient.bloodGroup}`;
  return `${patient.birthNumber}, ${displayDate(patient.birthDate)}, (${String(age)} let), ${blood}, poj. ${patient.insurerCode}`;
}

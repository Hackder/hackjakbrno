import { z } from "zod/v4";

import { IsoDate, IsoDateTime, StaffRefSchema } from "./common.ts";

/** Čekárna entry state; the right-panel buttons switch between these. */
const WaitingStateSchema = z.enum([
  "objednan",
  "prisel",
  "osetreni",
  "ceka",
  "odbaveni",
  "ukonceno",
  "tel_konzultace",
  "storno",
]);
export type WaitingState = z.infer<typeof WaitingStateSchema>;

export const waitingStateLabels = {
  objednan: "objednán",
  prisel: "přišel",
  osetreni: "ošetření",
  ceka: "čeká",
  odbaveni: "odbavení",
  ukonceno: "ukončeno",
  tel_konzultace: "tel. konzultace",
  storno: "storno",
} satisfies Record<WaitingState, string>;

/** Which subset of the waiting room is shown (the filter buttons). */
const WaitingScopeSchema = z.enum(["oddeleni", "moje", "pracoviste", "jina"]);
export type WaitingScope = z.infer<typeof WaitingScopeSchema>;

export const WaitingPatientSchema = z.object({
  id: z.number().int(),
  cardNo: z.number().int(),
  surname: z.string(),
  firstName: z.string(),
  birthNumber: z.string(),
});
export type WaitingPatient = z.infer<typeof WaitingPatientSchema>;

export const WaitingEntrySchema = z.object({
  id: z.number().int(),
  date: IsoDate,
  patient: WaitingPatientSchema,
  /** Příchod; null while only booked. */
  arrival: IsoDateTime.nullable(),
  /** Odchod */
  departure: IsoDateTime.nullable(),
  /** Booked time of the visit. */
  planned: IsoDateTime,
  doctor: StaffRefSchema.nullable(),
  departmentCode: z.string(),
  room: z.string().nullable(),
  /** Vyvolávací ID (ticket number shown on the call display). */
  callId: z.string().nullable(),
  acute: z.boolean(),
  note: z.string().nullable(),
  workplace: z.string().nullable(),
  state: WaitingStateSchema,
});
export type WaitingEntry = z.infer<typeof WaitingEntrySchema>;

/** GET /api/waiting-room?date=&scope=&department= */
export const WaitingListQuerySchema = z.object({
  date: IsoDate,
  scope: WaitingScopeSchema.default("oddeleni"),
  /** Only for scope "jina": the other department's code. */
  department: z.string().optional(),
});

/** PUT /api/waiting-room/:id/state */
export const ChangeWaitingStateBodySchema = z.object({
  state: WaitingStateSchema,
});

/** PATCH /api/waiting-room/:id (F3-Opravit) */
export const UpdateWaitingEntryBodySchema = z.object({
  note: z.string().max(500).nullable(),
  room: z.string().max(20).nullable(),
  acute: z.boolean(),
});

/** PUT /api/waiting-room/:id/department (Na jiné oddělení) */
export const MoveWaitingEntryBodySchema = z.object({
  departmentCode: z.string(),
});

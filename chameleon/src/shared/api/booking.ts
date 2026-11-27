import { z } from "zod/v4";

import { IsoDate, IsoTime } from "./common.ts";
import { WaitingPatientSchema } from "./waiting-room.ts";

/** Kniha: an appointment book ("Ambulance č.2"). */
export const BookingBookSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  departmentCode: z.string(),
});

/** Vyšetření offered in a book. */
export const BookingExamSchema = z.object({
  id: z.number().int(),
  bookId: z.number().int(),
  name: z.string(),
});
export type BookingExam = z.infer<typeof BookingExamSchema>;

/** One slot of a book's day; free when patient is null and not blocked. */
export const BookingSlotSchema = z.object({
  id: z.number().int(),
  bookId: z.number().int(),
  date: IsoDate,
  timeFrom: IsoTime,
  timeTo: IsoTime,
  patient: WaitingPatientSchema.nullable(),
  /** Pacient column text for blocks ("blok"). */
  label: z.string().nullable(),
  /** Poznámka ("OBĚD") */
  note: z.string().nullable(),
  blocked: z.boolean(),
  examId: z.number().int().nullable(),
  insurerCode: z.string().nullable(),
  contact: z.string().nullable(),
});
export type BookingSlot = z.infer<typeof BookingSlotSchema>;

/** GET /api/booking/books/:id/slots?from=&to= (both days inclusive) */
export const SlotRangeQuerySchema = z.object({ from: IsoDate, to: IsoDate });

/** PUT /api/booking/slots/:id: Nová / Opravit; patientId null = Smazat. */
export const SaveBookingBodySchema = z.object({
  patientId: z.number().int().nullable(),
  examId: z.number().int().nullable(),
  note: z.string().max(500).nullable(),
  contact: z.string().max(100).nullable(),
});
export type SaveBookingBody = z.infer<typeof SaveBookingBodySchema>;

/** PUT /api/booking/block: Blok, Blok dne (blocked) and Uvolnit (not). */
export const BlockSlotsBodySchema = z.object({
  slotIds: z.array(z.number().int()).min(1),
  blocked: z.boolean(),
});

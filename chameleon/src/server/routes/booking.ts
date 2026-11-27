import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  BlockSlotsBodySchema,
  BookingBookSchema,
  BookingExamSchema,
  type BookingSlot,
  BookingSlotSchema,
  SaveBookingBodySchema,
  SlotRangeQuerySchema,
} from "../../shared/api/booking.ts";
import { IdParams } from "../../shared/api/common.ts";
import { execute, select, transaction } from "../db/connection.ts";
import { rejectInvalid } from "../http.ts";

/**
 * Objednávání (day view, free slots). Tables: booking_books, booking_exams,
 * booking_slots. Schemas: shared/api/booking.ts.
 */
const slotSelect = `
  SELECT s.id, s.book_id AS bookId, s.date, s.time_from AS timeFrom, s.time_to AS timeTo,
    CASE WHEN p.id IS NULL THEN NULL ELSE json_object('id', p.id, 'cardNo', p.card_no,
      'surname', p.surname, 'firstName', p.first_name, 'birthNumber', p.birth_number) END AS "patient:json",
    s.label, s.note, s.blocked AS "blocked:bool", s.exam_id AS examId,
    p.insurer_code AS insurerCode, s.contact
  FROM booking_slots s
  LEFT JOIN patients p ON p.id = s.patient_id`;

function loadSlot(id: number): BookingSlot {
  const [slot] = select(BookingSlotSchema, `${slotSelect} WHERE s.id = ?`, id);
  if (slot === undefined) {
    throw new HTTPException(404, { message: "Termín nebyl nalezen." });
  }
  return slot;
}

export const bookingRoutes = new Hono()
  // Kniha and Vyšetření pickers.
  .get("/booking/books", (c) => {
    const books = select(
      BookingBookSchema,
      "SELECT id, name, department_code AS departmentCode FROM booking_books ORDER BY id",
    );
    const exams = select(
      BookingExamSchema,
      "SELECT id, book_id AS bookId, name FROM booking_exams ORDER BY id",
    );
    return c.json({ books, exams });
  })
  // Slots of a book over a date range: the day view (1 den … 4 týdny) and the free-slot offer.
  .get(
    "/booking/books/:id/slots",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("query", SlotRangeQuerySchema, rejectInvalid),
    (c) => {
      const { from, to } = c.req.valid("query");
      const slots = select(
        BookingSlotSchema,
        `${slotSelect} WHERE s.book_id = ? AND s.date BETWEEN ? AND ? ORDER BY s.date, s.time_from`,
        c.req.valid("param").id,
        from,
        to,
      );
      return c.json({ slots });
    },
  )
  // Přehled pacienta: every booking of the patient.
  .get(
    "/patients/:id/bookings",
    sValidator("param", IdParams, rejectInvalid),
    (c) => {
      const slots = select(
        BookingSlotSchema,
        `${slotSelect} WHERE s.patient_id = ? ORDER BY s.date, s.time_from`,
        c.req.valid("param").id,
      );
      return c.json({ slots });
    },
  )
  // Nová / Opravit / Smazat (patientId null): a slot's booking.
  .put(
    "/booking/slots/:id",
    sValidator("param", IdParams, rejectInvalid),
    sValidator("json", SaveBookingBodySchema, rejectInvalid),
    (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const slot = loadSlot(id);
      if (slot.blocked) {
        throw new HTTPException(409, { message: "Termín je blokován." });
      }
      const taken = slot.patient !== null && slot.patient.id !== body.patientId;
      if (taken && body.patientId !== null) {
        throw new HTTPException(409, {
          message: "Termín je již obsazen jiným pacientem.",
        });
      }
      const booked = body.patientId !== null;
      execute(
        "UPDATE booking_slots SET patient_id = ?, exam_id = ?, note = ?, contact = ? WHERE id = ?",
        body.patientId,
        booked ? body.examId : null,
        booked ? body.note : null,
        booked ? body.contact : null,
        id,
      );
      return c.json({ slot: loadSlot(id) });
    },
  )
  // Blok / Blok dne block free slots; Uvolnit releases blocked ones.
  .put(
    "/booking/block",
    sValidator("json", BlockSlotsBodySchema, rejectInvalid),
    (c) => {
      const { slotIds, blocked } = c.req.valid("json");
      const changed = transaction(() =>
        slotIds.reduce(
          (sum, id) =>
            sum +
            execute(
              blocked
                ? "UPDATE booking_slots SET blocked = 1, label = 'blok', note = NULL WHERE id = ? AND patient_id IS NULL"
                : "UPDATE booking_slots SET blocked = 0, label = NULL, note = NULL WHERE id = ? AND blocked = 1",
              id,
            ).changes,
          0,
        ),
      );
      return c.json({ changed });
    },
  );

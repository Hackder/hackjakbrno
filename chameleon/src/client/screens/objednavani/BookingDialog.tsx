import { useState } from "react";

import {
  type BookingExam,
  type BookingSlot,
  type SaveBookingBody,
} from "../../../shared/api/booking.ts";
import { displayDate } from "../../../shared/clock.ts";
import { useFaultedAction } from "../../faults.tsx";
import { DialogButtons, Modal } from "../../kit/Modal.tsx";

type Values = Omit<SaveBookingBody, "patientId">;

/** Nová / Opravit: exam, note and contact of a slot's booking. */
export function BookingDialog({
  slot,
  patientLabel,
  exams,
  defaults,
  pending,
  onClose,
  onSave,
}: {
  slot: BookingSlot;
  patientLabel: string;
  exams: readonly BookingExam[];
  defaults: Values;
  pending: boolean;
  onClose: () => void;
  onSave: (values: Values) => void;
}) {
  const [examId, setExamId] = useState(defaults.examId);
  const [note, setNote] = useState(defaults.note ?? "");
  const [contact, setContact] = useState(defaults.contact ?? "");
  const save = useFaultedAction("termin-ulozit", () =>
    onSave({
      examId,
      note: note === "" ? null : note,
      contact: contact === "" ? null : contact,
    }),
  );
  return (
    <Modal
      title={`Termín ${displayDate(slot.date)} ${slot.timeFrom} - ${slot.timeTo} | ${patientLabel}`}
      onClose={onClose}
      className="modal--small"
    >
      <form
        className="objednavani__form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label>
          Vyšetření
          <select
            value={examId ?? ""}
            onChange={(event) =>
              setExamId(
                event.target.value === "" ? null : Number(event.target.value),
              )
            }
          >
            <option value="">-</option>
            {exams.map((exam) => (
              <option key={exam.id} value={exam.id}>
                {exam.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Poznámka
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <label>
          Kontakt
          <input
            value={contact}
            onChange={(event) => setContact(event.target.value)}
          />
        </label>
        <DialogButtons onCancel={onClose} pending={pending} />
      </form>
    </Modal>
  );
}

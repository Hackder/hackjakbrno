import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import {
  type BookingSlot,
  type SaveBookingBody,
} from "../../../shared/api/booking.ts";
import { patientName } from "../../../shared/api/patients.ts";
import {
  formatDate,
  formatDayMonth,
  now,
  parseDate,
  today,
  weekdayName,
} from "../../../shared/clock.ts";
import { api, call, queryClient } from "../../api.ts";
import { useFaultedAction } from "../../faults.tsx";
import { ActionButton } from "../../kit/ActionPanel.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { Icon } from "../../shell/icons.tsx";
import { PatientPicker } from "../../shell/PatientPicker.tsx";
import {
  useSession,
  useShell,
  useWindow,
  useWindowTitle,
} from "../../shell/state.tsx";
import { BookingDialog } from "./BookingDialog.tsx";
import { isFree, OfferView, slotsQuery } from "./OfferView.tsx";
import "./objednavani.css";

const offerIcon =
  "M3 4h18v16H3zM6 12s2.5-4 6-4 6 4 6 4-2.5 4-6 4-6-4-6-4zM12 10.5v3";
const rowsIcon = "M3 4h18v16H3zM3 10h18M12 10v10";
const tableIcon = "M3 4h18v16H3zM3 9h18M9 9v11M15 9v11";
const glassesIcon = "M2 8h20M4 8v6h6V8M14 8v6h6V8M10 11h4";

/** Day-view lengths: 1 Den / 7 dní / 14 dní / 4 týdny. */
const spans = [
  { days: 1, label: "1 Den" },
  { days: 7, label: "7 dní" },
  { days: 14, label: "14 dní" },
  { days: 28, label: "4 týdny" },
] as const;

/** Automatické vyhledání termínu: search direction and where the search starts. */
const searches = [
  { id: "predchozi-volno", label: "Předchozí volno", back: true, from: null },
  { id: "dalsi-volno", label: "Další volno", back: false, from: null },
  { id: "minus-tyden", label: "- Týden", back: false, from: { weeks: -1 } },
  { id: "plus-tyden", label: "+ Týden", back: false, from: { weeks: 1 } },
  { id: "plus-2-tydny", label: "+ 2 Týd.", back: false, from: { weeks: 2 } },
  { id: "minus-mesic", label: "- Měsíc", back: false, from: { months: -1 } },
  { id: "plus-mesic", label: "+ Měsíc", back: false, from: { months: 1 } },
  { id: "plus-3-mesice", label: "+ 3 Měs.", back: false, from: { months: 3 } },
] as const;

type Change =
  | { kind: "save"; slotId: number; body: SaveBookingBody }
  | { kind: "block"; slotIds: number[]; blocked: boolean };

/** Objednávání: a book's day grid (Den … 4 týdny) or the free-slot offer. */
export function Screen() {
  const shell = useShell();
  const { window, patient } = useWindow();
  const session = useSession();
  const [view, setView] = useState<"day" | "offer">("day");
  const [date, setDate] = useState(today);
  const [dateText, setDateText] = useState(() => formatDate(today()));
  const [span, setSpan] = useState(1);
  const [chosenBookId, setBookId] = useState<number | null>(null);
  const [examId, setExamId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<"booking" | "picker" | null>(null);

  // Data: books + exams, the visible range, the patient's bookings; one mutation for all writes.
  const catalogue = useQuery({
    queryKey: ["booking", "books"],
    queryFn: async () => call(api.booking.books.$get()),
  }).data;
  const books = catalogue?.books ?? [];
  const book =
    books.find((b) => b.id === chosenBookId) ??
    books.find((b) => b.departmentCode === session?.department?.code) ??
    books[0];
  const bookId = book?.id ?? 0;
  const exams = (catalogue?.exams ?? []).filter((e) => e.bookId === bookId);
  const to = date.add({ days: span - 1 });
  const slotList = useQuery({
    ...slotsQuery({ bookId, from: date, to }),
    enabled: book !== undefined && view === "day",
  });
  const slots = slotList.data?.slots ?? [];
  const patientBookings =
    useQuery({
      queryKey: ["booking", "patient", patient?.id],
      queryFn: async () =>
        call(
          api.patients[":id"].bookings.$get({
            param: { id: String(patient?.id) },
          }),
        ),
      enabled: patient !== null,
    }).data?.slots ?? [];
  const change = useMutation({
    mutationFn: async (input: Change) => {
      switch (input.kind) {
        case "save": {
          return call(
            api.booking.slots[":id"].$put({
              param: { id: String(input.slotId) },
              json: input.body,
            }),
          );
        }
        case "block": {
          return call(
            api.booking.block.$put({
              json: { slotIds: input.slotIds, blocked: input.blocked },
            }),
          );
        }
      }
    },
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: ["booking"] }),
  });

  const selected = slots.find((slot) => slot.id === selectedId) ?? null;
  const selectedIds = selected === null ? [] : [selected.id];
  const selectedFree = selected !== null && isFree(selected);
  const booked = selected?.patient ?? null;
  /** Opravit edits the booked patient's slot; Nová books the current patient. */
  const bookingPatient = booked ?? patient;
  useWindowTitle(book?.name ?? "");

  function block(slotIds: number[], blocked: boolean) {
    if (slotIds.length > 0) {
      change.mutate({ kind: "block", slotIds, blocked });
    }
  }
  function go(next: Temporal.PlainDate, slotId: number | null = null) {
    setDate(next);
    setDateText(formatDate(next));
    setSelectedId(slotId);
  }
  function showSlot(slot: BookingSlot) {
    setView("day");
    if (slot.bookId !== bookId) {
      setBookId(slot.bookId);
    }
    go(Temporal.PlainDate.from(slot.date), slot.id);
  }
  function bookPatient(slot: BookingSlot) {
    if (patient === null) {
      setDialog("picker");
      return;
    }
    change.mutate(
      {
        kind: "save",
        slotId: slot.id,
        body: {
          patientId: patient.id,
          examId,
          note: null,
          contact: patient.phone,
        },
      },
      { onSuccess: () => showSlot(slot) },
    );
  }
  // Automatické vyhledání: the nearest free slot after (before) the selected slot, or from a shifted day.
  async function searchFree(back: boolean, from: Temporal.DurationLike | null) {
    const start = from === null ? date : date.add(from);
    const first = back ? start.subtract({ days: 90 }) : start;
    const { slots: found } = await queryClient.query(
      slotsQuery({ bookId, from: first, to: first.add({ days: 90 }) }),
    );
    const anchor =
      from === null && selected !== null
        ? `${selected.date}T${selected.timeFrom}`
        : `${start.toString()}T${back ? "24:00" : "00:00"}`;
    const nowText = now().toString().slice(0, 16);
    const candidates = found.filter((slot) => {
      const at = `${slot.date}T${slot.timeFrom}`;
      return isFree(slot) && at > nowText && (back ? at < anchor : at > anchor);
    });
    const hit = back ? candidates.at(-1) : candidates[0];
    if (hit !== undefined) {
      showSlot(hit);
    }
  }
  // Double-click / Enter on a row: Nová on a free slot, Opravit on a booked one.
  const openSlot = useFaultedAction("otevrit-termin", (slot: BookingSlot) => {
    if (isFree(slot)) {
      setDialog(patient === null ? "picker" : "booking");
    } else if (slot.patient !== null) {
      setDialog("booking");
    }
  });
  // Předchozí / Další: the patient's neighbouring bookings.
  const anchorText =
    selected === null
      ? date.toString()
      : `${selected.date}T${selected.timeFrom}`;
  const own = patientBookings.filter((slot) => slot.bookId === bookId);
  const previousOwn = own.findLast(
    (s) => `${s.date}T${s.timeFrom}` < anchorText,
  );
  const nextOwn = own.find((s) => `${s.date}T${s.timeFrom}` > anchorText);

  return (
    <div className="objednavani">
      <div className="objednavani__crumbs">..</div>
      <div className="objednavani__toolbar">
        {view === "day" ? (
          <ActionButton
            id="minus-den"
            label="- Den"
            tone="lavender"
            onClick={() => go(date.subtract({ days: 1 }))}
          />
        ) : null}
        <input
          className="objednavani__date"
          aria-label="Datum"
          value={dateText}
          onChange={(event) => setDateText(event.target.value)}
          onBlur={() => {
            const parsed = parseDate(dateText);
            go(parsed ?? date);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
        />
        <label className="objednavani__question">
          ?
          <input
            type="date"
            aria-label="Vybrat datum z kalendáře"
            value={date.toString()}
            onClick={(event) => event.currentTarget.showPicker()}
            onChange={(event) => {
              if (event.target.value !== "") {
                go(Temporal.PlainDate.from(event.target.value));
              }
            }}
          />
        </label>
        {view === "day" ? (
          <>
            <ActionButton
              id="plus-den"
              label="+ Den"
              tone="lavender"
              onClick={() => go(date.add({ days: 1 }))}
            />
            <fieldset className="objednavani__spans" aria-label="Rozsah dnů">
              {spans.map((item) => (
                <button
                  key={item.days}
                  type="button"
                  aria-pressed={span === item.days}
                  onClick={() => setSpan(item.days)}
                >
                  {item.label}
                </button>
              ))}
            </fieldset>
          </>
        ) : (
          <fieldset className="objednavani__spans" aria-label="Posun nabídky">
            {(
              [
                ["+1 týden", { weeks: 1 }],
                ["-1 měsíc", { months: -1 }],
                ["+1 měsíc", { months: 1 }],
                ["+3 měsíce", { months: 3 }],
                ["+6 měsíců", { months: 6 }],
                ["+1 rok", { years: 1 }],
              ] as const
            ).map(([label, by]) => (
              <button
                key={label}
                type="button"
                onClick={() => go(date.add(by))}
              >
                {label}
              </button>
            ))}
          </fieldset>
        )}
        <fieldset className="objednavani__views" aria-label="Zobrazení">
          <button type="button" aria-label="Nastavení knihy">
            <Icon name="gear" />
          </button>
          <button
            type="button"
            aria-label="Nabídka volných termínů"
            aria-pressed={view === "offer"}
            onClick={() => setView("offer")}
          >
            <Icon name={offerIcon} />
          </button>
          <button type="button" aria-label="Rozvržení">
            <Icon name={rowsIcon} />
          </button>
          <button
            type="button"
            aria-label="Denní přehled"
            aria-pressed={view === "day"}
            onClick={() => setView("day")}
          >
            <Icon name={tableIcon} />
          </button>
        </fieldset>
      </div>

      <div className="objednavani__left">
        <div className="objednavani__filter-buttons">
          <ActionButton
            id="novy-filtr"
            label="Nový filtr"
            tone="green"
            onClick={() => {
              setBookId(null);
              setExamId(null);
            }}
          />
          <ActionButton
            id="vyhledat"
            label="Vyhledat"
            tone="state"
            onClick={() => void slotList.refetch()}
          />
        </div>
        <Picker
          label={`Kniha (zvolte si z ${String(books.length)} možností)`}
          value={bookId}
          options={books}
          onChange={(id) => {
            setBookId(id);
            setExamId(null);
            setSelectedId(null);
          }}
        />
        <Picker
          label={`Vyšetření (zvolte si ze ${String(exams.length)} možností)`}
          value={examId}
          options={exams}
          blank
          onChange={setExamId}
        />

        {view === "offer" ? (
          <section
            className="objednavani__overview"
            aria-label="Přehled pacienta"
          >
            <div className="objednavani__overview-head">
              Přehled pacienta | {patient === null ? "" : patientName(patient)}{" "}
              |
            </div>
            <DataGrid
              label="Objednávky pacienta"
              rows={patientBookings}
              selectedId={null}
              onSelect={showSlot}
              columns={[
                {
                  id: "date",
                  header: "DatePlanFr",
                  width: 134,
                  render: (s) =>
                    `${formatDate(Temporal.PlainDate.from(s.date))} ${s.timeFrom}`,
                },
                {
                  id: "index",
                  header: "IdIndex",
                  width: 100,
                  render: (s) => books.find((b) => b.id === s.bookId)?.name,
                },
              ]}
            />
          </section>
        ) : (
          <section className="objednavani__actions" aria-label="Akce termínu">
            <div className="objednavani__caption">
              {selected === null
                ? "Termín"
                : `Termín ${weekdayName(Temporal.PlainDate.from(selected.date))} ${formatDate(Temporal.PlainDate.from(selected.date))} ${selected.timeFrom} - ${selected.timeTo}`}
            </div>
            <div className="objednavani__row3">
              <ActionButton
                id="nova"
                label={
                  selected === null
                    ? "Nová"
                    : `Nová ${formatDayMonth(Temporal.PlainDate.from(selected.date))} ${selected.timeFrom}`
                }
                tone="state"
                disabled={!selectedFree}
                onClick={() =>
                  setDialog(patient === null ? "picker" : "booking")
                }
              />
              <ActionButton
                id="opravit"
                label="Opravit"
                tone="state"
                disabled={booked === null}
                onClick={() => setDialog("booking")}
              />
              <ActionButton
                id="smazat"
                label="Smazat"
                tone="red"
                disabled={booked === null}
                onClick={() => {
                  if (selected !== null) {
                    change.mutate({
                      kind: "save",
                      slotId: selected.id,
                      body: {
                        patientId: null,
                        examId: null,
                        note: null,
                        contact: null,
                      },
                    });
                  }
                }}
              />
              <ActionButton
                id="blok-dne"
                label="Blok dne"
                tone="state"
                onClick={() => {
                  const day = selected?.date ?? date.toString();
                  block(
                    slots
                      .filter((s) => s.date === day && isFree(s))
                      .map((s) => s.id),
                    true,
                  );
                }}
              />
              <ActionButton
                id="blok"
                label="Blok"
                tone="state"
                disabled={!selectedFree}
                onClick={() => block(selectedIds, true)}
              />
              <ActionButton
                id="uvolnit"
                label="Uvolnit"
                tone="state"
                disabled={selected?.blocked !== true}
                onClick={() => block(selectedIds, false)}
              />
              <ActionButton
                id="predchozi-objednavka"
                label="Předchozí"
                tone="state"
                disabled={previousOwn === undefined}
                onClick={() => {
                  if (previousOwn !== undefined) {
                    showSlot(previousOwn);
                  }
                }}
              />
              <ActionButton
                id="preobjednat"
                label="Přeobj."
                tone="state"
                disabled
              />
              <ActionButton
                id="dalsi-objednavka"
                label="Další"
                tone="state"
                disabled={nextOwn === undefined}
                onClick={() => {
                  if (nextOwn !== undefined) {
                    showSlot(nextOwn);
                  }
                }}
              />
              <ActionButton
                id="prilohy"
                label="Přílohy"
                tone="state"
                disabled
              />
              <ActionButton
                id="preobjednat-den"
                label="Přeobj. den"
                tone="state"
                disabled
              />
            </div>
            <div className="objednavani__caption">Aktuální pacient</div>
            <div className="objednavani__row3">
              <ActionButton
                id="zadny-pacient"
                label="Žádný"
                tone="state"
                disabled={patient === null}
                onClick={() => shell.setPatient(window.id, null)}
              />
              <ActionButton
                id="vybrat-pacienta"
                label="Vybrat"
                tone="state"
                onClick={() => setDialog("picker")}
              />
              <ActionButton
                id="zvolit-pacienta"
                label="Zvolit"
                tone="state"
                disabled={booked === null}
                onClick={() => shell.setPatient(window.id, booked?.id ?? null)}
              />
              <ActionButton
                id="prehled-pacienta"
                label="Přehled"
                tone="state"
                disabled={patient === null}
                onClick={() => setView("offer")}
              />
              <ActionButton id="hromadne" label="Hromadn" tone="state" />
              <ActionButton
                id="nova-karta"
                label="Nová karta"
                tone="green"
                onClick={() => shell.pickPatient()}
              />
            </div>
            <div className="objednavani__caption">
              Automatické vyhledání termínu:
            </div>
            <div className="objednavani__row3">
              {searches.map((item) => (
                <ActionButton
                  key={item.id}
                  id={item.id}
                  label={item.label}
                  tone="state"
                  onClick={() => {
                    // A failed slot query already shows the error dialog.
                    searchFree(item.back, item.from).catch(() => undefined);
                  }}
                />
              ))}
            </div>
          </section>
        )}
      </div>

      {view === "offer" ? (
        <OfferView
          bookName={book?.name ?? ""}
          bookId={bookId}
          from={date}
          onPick={bookPatient}
        />
      ) : (
        <div className="objednavani__main">
          <div className="objednavani__head">
            <h2>
              {span === 1
                ? `${weekdayName(date).toUpperCase()} ${formatDate(date)} [${String(date.weekOfYear)}.týden]`
                : `${formatDate(date)} - ${formatDate(to)}`}
              {" | "}kniha {book?.name}
            </h2>
            <span className="objednavani__head-icons">
              <button type="button" aria-label="Brýle">
                <Icon name={glassesIcon} size={18} />
              </button>
              <button type="button" aria-label="Historie">
                <Icon name="history" size={18} />
              </button>
            </span>
          </div>
          <div className="objednavani__subhead">
            <span>...</span>
            <button type="button">Nový popis</button>
          </div>
          <DataGrid
            label="Termíny knihy"
            rows={slots}
            selectedId={selectedId}
            onSelect={(slot) => setSelectedId(slot.id)}
            onActivate={openSlot}
            rowClass={(slot) => (isFree(slot) ? "objednavani__free" : "")}
            columns={[
              ...(span === 1
                ? []
                : [
                    {
                      id: "datum",
                      header: "Datum",
                      width: 96,
                      render: (s: BookingSlot) =>
                        formatDate(Temporal.PlainDate.from(s.date)),
                    },
                  ]),
              {
                id: "od",
                header: "Čas od",
                width: 74,
                render: (s) => s.timeFrom,
              },
              {
                id: "do",
                header: "Čas do",
                width: 74,
                render: (s) => s.timeTo,
              },
              {
                id: "cispoj",
                header: "CisPoj",
                width: 152,
                render: (s) => s.patient?.birthNumber,
                text: (s) => s.patient?.birthNumber ?? "",
              },
              {
                id: "pacient",
                header: "Pacient",
                width: 234,
                render: (s) =>
                  s.patient === null ? s.label : patientName(s.patient),
                text: (s) => (s.patient === null ? "" : patientName(s.patient)),
              },
              {
                id: "poznamka",
                header: "Poznámka",
                width: 370,
                render: (s) => s.note,
              },
              {
                id: "poj",
                header: "Poj",
                width: 84,
                render: (s) => s.insurerCode,
              },
              {
                id: "kontakt",
                header: "Kontakt",
                width: 234,
                render: (s) => s.contact,
              },
              {
                id: "vysetreni",
                header: "Vyšetření",
                width: 150,
                render: (s) =>
                  catalogue?.exams.find((e) => e.id === s.examId)?.name,
              },
            ]}
          />
        </div>
      )}

      {dialog === "picker" ? (
        <PatientPicker
          onClose={() => setDialog(null)}
          onPick={(picked) => {
            shell.setPatient(window.id, picked.id);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === "booking" && selected !== null && bookingPatient !== null ? (
        <BookingDialog
          slot={selected}
          patientLabel={patientName(bookingPatient)}
          exams={exams}
          defaults={{
            examId: selected.examId ?? examId,
            note: selected.note,
            contact:
              booked === null ? (patient?.phone ?? null) : selected.contact,
          }}
          pending={change.isPending}
          onClose={() => setDialog(null)}
          onSave={(values) =>
            change.mutate(
              {
                kind: "save",
                slotId: selected.id,
                body: { patientId: bookingPatient.id, ...values },
              },
              { onSuccess: () => setDialog(null) },
            )
          }
        />
      ) : null}
    </div>
  );
}

/** Kniha / Vyšetření: a select whose "?" button opens its list. */
function Picker({
  label,
  value,
  options,
  blank = false,
  onChange,
}: {
  label: string;
  value: number | null;
  options: readonly { id: number; name: string }[];
  /** Offer "-" (none). */
  blank?: boolean;
  onChange: (id: number | null) => void;
}) {
  const ref = useRef<HTMLSelectElement>(null);
  return (
    <label className="objednavani__picker">
      {label}
      <span>
        <select
          ref={ref}
          value={value ?? ""}
          onChange={(event) =>
            onChange(
              event.target.value === "" ? null : Number(event.target.value),
            )
          }
        >
          {blank ? <option value="">-</option> : null}
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Otevřít seznam"
          onClick={() => ref.current?.showPicker()}
        >
          ?
        </button>
      </span>
    </label>
  );
}

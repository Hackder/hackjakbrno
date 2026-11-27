import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { displayTime, formatDate, today } from "../../../shared/clock.ts";
import { staffName } from "../../../shared/api/common.ts";
import { patientName } from "../../../shared/api/patients.ts";
import {
  type WaitingEntry,
  type WaitingScope,
  type WaitingState,
  waitingStateLabels,
} from "../../../shared/api/waiting-room.ts";
import { api, call, queryClient } from "../../api.ts";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { FilterButtons } from "../../kit/controls.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { DialogButtons, Modal } from "../../kit/Modal.tsx";
import { MonthCalendar } from "../../kit/MonthCalendar.tsx";
import { Icon, type IconName } from "../../shell/icons.tsx";
import {
  useSession,
  useShell,
  useWindow,
  useWindowTitle,
} from "../../shell/state.tsx";
import "./cekarna.css";

/** The state buttons and quick filters, in screenshot order. */
const stateActions: readonly { state: WaitingState; icon: IconName }[] = [
  { state: "prisel", icon: "walk" },
  { state: "osetreni", icon: "sparkles" },
  { state: "ceka", icon: "receipt" },
  { state: "odbaveni", icon: "printer" },
  { state: "ukonceno", icon: "checks" },
  { state: "tel_konzultace", icon: "phone" },
  { state: "storno", icon: "warning" },
];

type Change =
  | { kind: "state"; id: number; state: WaitingState }
  | {
      kind: "edit";
      id: number;
      note: string | null;
      room: string | null;
      acute: boolean;
    }
  | { kind: "move"; id: number; departmentCode: string };

/** Čekárna: the department's waiting room for a day; the start screen. */
export function Screen() {
  const shell = useShell();
  const { window } = useWindow();
  const session = useSession();
  const [date, setDate] = useState(today);
  const [scope, setScope] = useState<WaitingScope>("oddeleni");
  const [otherDepartment, setOtherDepartment] = useState<string | null>(null);
  const [stateFilter, setStateFilter] = useState<ReadonlySet<WaitingState>>(
    new Set<WaitingState>(),
  );
  const [text, setText] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [hideNote, setHideNote] = useState(false);
  const [dialog, setDialog] = useState<"edit" | "move" | "other" | null>(null);

  // Data: the day's list, and one mutation for every write of this screen.
  const listQuery = {
    date: date.toString(),
    scope,
    department: otherDepartment ?? undefined,
  };
  const list = useQuery({
    queryKey: ["waiting-room", listQuery],
    queryFn: async () => call(api["waiting-room"].$get({ query: listQuery })),
  });
  const change = useMutation({
    mutationFn: async (input: Change) => {
      const param = { id: String(input.id) };
      switch (input.kind) {
        case "state": {
          return call(
            api["waiting-room"][":id"].state.$put({
              param,
              json: { state: input.state },
            }),
          );
        }
        case "edit": {
          return call(
            api["waiting-room"][":id"].$patch({
              param,
              json: { note: input.note, room: input.room, acute: input.acute },
            }),
          );
        }
        case "move": {
          return call(
            api["waiting-room"][":id"].department.$put({
              param,
              json: { departmentCode: input.departmentCode },
            }),
          );
        }
      }
    },
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: ["waiting-room"] }),
  });

  const all = list.data?.entries ?? [];
  const needle = text.trim().toLowerCase();
  const entries = all.filter(
    (entry) =>
      (stateFilter.size === 0 || stateFilter.has(entry.state)) &&
      (needle === "" ||
        `${entry.patient.surname} ${entry.patient.firstName} ${entry.patient.birthNumber}`
          .toLowerCase()
          .includes(needle)),
  );
  const selected = entries.find((entry) => entry.id === selectedId) ?? null;
  useWindowTitle(
    `${formatDate(date)} na oddělení ${list.data?.departmentCode ?? ""}`,
    `celkem ${String(entries.length)}`,
  );

  function setState(state: WaitingState) {
    if (selected !== null) {
      change.mutate({ kind: "state", id: selected.id, state });
    }
  }
  function openCard() {
    if (selected !== null) {
      shell.openScreen("kompletni-dokumentace", selected.patient.id);
    }
  }

  return (
    <div className="cekarna">
      <div className="cekarna__filters">
        <div className="cekarna__caption">
          Rychlé filtrování záznamů v čekárně:
        </div>
        <div className="cekarna__filter-row">
          {stateActions.map(({ state, icon }) => (
            <button
              key={state}
              type="button"
              className={
                state === "storno"
                  ? "quick-filter quick-filter--red"
                  : "quick-filter"
              }
              aria-label={waitingStateLabels[state]}
              title={waitingStateLabels[state]}
              aria-pressed={stateFilter.has(state)}
              onClick={() => {
                const next = new Set(stateFilter);
                if (!next.delete(state)) {
                  next.add(state);
                }
                setStateFilter(next);
              }}
            >
              <Icon name={icon} size={22} />
            </button>
          ))}
          <input
            className="cekarna__search"
            aria-label="Hledat pacienta"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <FilterButtons
            label="Rozsah čekárny"
            value={scope}
            onChange={(next) => {
              setScope(next);
              if (next === "jina") {
                setDialog("other");
              }
            }}
            options={[
              { id: "jina", label: "Jiná" },
              { id: "moje", label: "Moje čekárna" },
              { id: "oddeleni", label: "Oddělení" },
              { id: "pracoviste", label: "Pracoviště" },
            ]}
          />
        </div>
      </div>
      <MonthCalendar value={date} onChange={setDate} />
      <div className="cekarna__list">
        <DataGrid
          label="Čekárna"
          rows={entries}
          selectedId={selectedId}
          onSelect={(entry) => setSelectedId(entry.id)}
          onActivate={(entry) =>
            shell.openScreen("kompletni-dokumentace", entry.patient.id)
          }
          rowClass={(entry) => `row--${entry.state}`}
          initialSort={[
            { columnId: "akutni", direction: "asc" },
            { columnId: "prichod", direction: "asc" },
          ]}
          columns={[
            {
              id: "prichod",
              header: "Příchod",
              width: 136,
              render: (e) => displayTime(e.arrival ?? e.planned),
              text: (e) => e.arrival ?? e.planned,
            },
            {
              id: "odchod",
              header: "Odchod",
              width: 100,
              render: (e) => displayTime(e.departure),
              text: (e) => e.departure ?? "",
            },
            {
              id: "rc",
              header: "RČ",
              width: 104,
              render: (e) => e.patient.birthNumber,
              text: (e) => e.patient.birthNumber,
            },
            {
              id: "pacient",
              header: "Pacient",
              width: 154,
              render: (e) => patientName(e.patient),
              text: (e) => patientName(e.patient),
            },
            {
              id: "lekar",
              header: "Lékař",
              width: 77,
              render: (e) => staffName(e.doctor),
              text: (e) => staffName(e.doctor),
            },
            {
              id: "oddeleni",
              header: "Oddělení",
              width: 112,
              render: (e) => e.departmentCode,
              text: (e) => e.departmentCode,
            },
            {
              id: "pokoj",
              header: "Pokoj",
              width: 77,
              render: (e) => e.room,
              text: (e) => e.room ?? "",
            },
            {
              id: "vyvolavaci",
              header: "Vyvolávací ID",
              width: 159,
              render: (e) => e.callId,
              text: (e) => e.callId ?? "",
            },
            {
              id: "akutni",
              header: "Akutní",
              width: 125,
              render: (e) => (e.acute ? "ano" : ""),
              text: (e) => (e.acute ? "0" : "1"),
            },
            {
              id: "poznamka",
              header: "Poznámka",
              width: 128,
              render: (e) => (hideNote ? "" : e.note),
              text: (e) => e.note ?? "",
            },
            {
              id: "pracoviste",
              header: "Pracoviště",
              width: 120,
              render: (e) => e.workplace,
              text: (e) => e.workplace ?? "",
            },
          ]}
        />
        <div className="cekarna__detail" aria-label="Detail záznamu">
          <div>{selected?.id ?? -1}</div>
          {selected === null ? null : (
            <div>
              {patientName(selected.patient)}, objednán{" "}
              {displayTime(selected.planned)}, stav:{" "}
              {waitingStateLabels[selected.state]}
              {selected.note === null || hideNote ? "" : ` — ${selected.note}`}
            </div>
          )}
        </div>
      </div>
      <ActionPanel caption="Zápis v čekárně">
        <ActionButton
          id="opravit"
          fkey="F3"
          label="Opravit"
          icon="pencil"
          tone="blue"
          onClick={() => setDialog("edit")}
        />
        <ActionButton
          id="novy"
          fkey="F4"
          label="Nový"
          icon="plus"
          tone="green"
          disabled
        />
        <ActionButton
          id="zobrazit"
          fkey="F6"
          label="Zobrazit"
          icon="eye"
          tone="lavender"
          onClick={openCard}
        />
        <ActionButton
          id="jine-oddeleni"
          label="Na jiné oddělení"
          icon="trend"
          tone="lavender"
          onClick={() => setDialog("move")}
        />
        <ActionButton
          id="aktualizovat"
          label="Aktualizovat"
          icon="refresh"
          tone="mint"
          onClick={() => void list.refetch()}
        />
        <div className="action-gap" />
        <ActionButton
          id="zvolit-pacienta"
          label="Zvolit pacienta"
          icon="userCircle"
          tone="lavender"
          onClick={() =>
            shell.setPatient(window.id, selected?.patient.id ?? null)
          }
        />
        <ActionButton
          id="skryt-poznamku"
          label={hideNote ? "Zobrazit poznámku" : "Skrýt poznámku"}
          tone="lavender"
          onClick={() => setHideNote(!hideNote)}
        />
        <div className="action-gap" />
        <ActionButton
          id="karta-pacienta"
          label="Karta pacienta"
          icon="idCard"
          tone="lavender"
          onClick={openCard}
        />
        <ActionButton
          id="prijimaci-kancelar"
          label="Přijímací kancelář"
          tone="lavender"
        />
        <ActionButton
          id="pristroje-pacienta"
          label="Přístroje pacienta"
          tone="lavender"
        />
        <div className="action-label">Změnit stav plán na ...</div>
        {stateActions.map(({ state, icon }) => (
          <ActionButton
            key={state}
            id={`stav-${state}`}
            label={waitingStateLabels[state]}
            icon={icon}
            tone={state === "storno" ? "red" : "state"}
            small
            disabled={change.isPending}
            onClick={() => setState(state)}
          />
        ))}
        <div className="action-bottom">
          <ActionButton
            id="volit-automaticky"
            label="Volit pacienty automaticky"
            tone="lavender"
          />
        </div>
      </ActionPanel>

      {dialog === "edit" && selected !== null ? (
        <EditDialog
          entry={selected}
          onClose={() => setDialog(null)}
          onSave={(values) => {
            change.mutate({ kind: "edit", id: selected.id, ...values });
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === "move" || dialog === "other" ? (
        <Modal
          title={
            dialog === "move"
              ? "Přesun na jiné oddělení"
              : "Čekárna jiného oddělení"
          }
          onClose={() => setDialog(null)}
          className="modal--small"
        >
          <ul className="cekarna__departments">
            {(session?.departments ?? []).map((department) => (
              <li key={department.code}>
                <button
                  type="button"
                  onClick={() => {
                    if (dialog === "move" && selected !== null) {
                      change.mutate({
                        kind: "move",
                        id: selected.id,
                        departmentCode: department.code,
                      });
                    } else {
                      setOtherDepartment(department.code);
                    }
                    setDialog(null);
                  }}
                >
                  {department.code} — {department.name}
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      ) : null}
    </div>
  );
}

function EditDialog({
  entry,
  onClose,
  onSave,
}: {
  entry: WaitingEntry;
  onClose: () => void;
  onSave: (values: {
    note: string | null;
    room: string | null;
    acute: boolean;
  }) => void;
}) {
  const [note, setNote] = useState(entry.note ?? "");
  const [room, setRoom] = useState(entry.room ?? "");
  const [acute, setAcute] = useState(entry.acute);
  return (
    <Modal
      title={`Zápis v čekárně | ${patientName(entry.patient)}`}
      onClose={onClose}
      className="modal--small"
    >
      <form
        className="cekarna__edit"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({
            note: note === "" ? null : note,
            room: room === "" ? null : room,
            acute,
          });
        }}
      >
        <label>
          Poznámka
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <label>
          Pokoj
          <input
            value={room}
            onChange={(event) => setRoom(event.target.value)}
          />
        </label>
        <label className="cekarna__check">
          <input
            type="checkbox"
            checked={acute}
            onChange={(event) => setAcute(event.target.checked)}
          />
          Akutní
        </label>
        <DialogButtons onCancel={onClose} />
      </form>
    </Modal>
  );
}

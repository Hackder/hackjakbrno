import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { displayDate } from "../../../shared/clock.ts";
import { patientName } from "../../../shared/api/patients.ts";
import { api, call } from "../../api.ts";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { useFaultedAction } from "../../faults.tsx";
import { useShell, useWindow, useWindowTitle } from "../../shell/state.tsx";
import "./kartoteka.css";

function internalId(patientId: number): string {
  return String(1_003_763 + patientId);
}

/**
 * Kartotéka: the patient index. Choosing a row makes it the window's
 * patient, so menu items such as "04 Ambulance → Nová žádanka →
 * Radioterapie (002)" open that patient's card.
 */
export function Screen() {
  const shell = useShell();
  const { window, patient } = useWindow();
  const [filter, setFilter] = useState("");
  const list = useQuery({
    queryKey: ["patients", filter],
    queryFn: async () => call(api.patients.$get({ query: { q: filter } })),
  });
  const patients = list.data?.patients ?? [];
  useWindowTitle(
    patient === null ? "" : `${patientName(patient)} ${String(patient.cardNo)}`,
  );
  const openCard = useFaultedAction("otevrit-kartu", (patientId: number) =>
    shell.openScreen("kompletni-dokumentace", patientId),
  );

  return (
    <div className="kartoteka">
      <label className="kartoteka__filter">
        Filtr pro vyhledání pacientů (první tři znaky jména nebo rodného čísla)
        <span className="kartoteka__filter-row">
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          <button
            type="button"
            className="kartoteka__all"
            onClick={() => setFilter("")}
          >
            Všichni
          </button>
        </span>
      </label>
      <DataGrid
        label="Kartotéka"
        rows={patients}
        selectedId={window.patientId}
        onSelect={(row) => shell.setPatient(window.id, row.id)}
        onActivate={(row) => openCard(row.id)}
        initialSort={[{ columnId: "id", direction: "asc" }]}
        columns={[
          {
            id: "rc",
            header: "Číslo pojištěnce",
            width: 136,
            render: (p) => (
              <span className={`kartoteka__rc kartoteka__rc--${p.sex}`}>
                {p.birthNumber}
              </span>
            ),
            text: (p) => p.birthNumber,
          },
          {
            id: "narozeni",
            header: "Datum narození",
            width: 136,
            render: (p) => displayDate(p.birthDate),
            text: (p) => p.birthDate,
          },
          {
            id: "prijmeni",
            header: "Příjmení",
            width: 150,
            render: (p) => p.surname,
            text: (p) => p.surname,
          },
          {
            id: "jmeno",
            header: "Jméno",
            width: 150,
            render: (p) => p.firstName,
            text: (p) => p.firstName,
          },
          {
            id: "chorobopis",
            header: "Číslo chorobopisu",
            width: 160,
            render: (p) => p.cardNo,
            text: (p) => String(p.cardNo),
          },
          {
            id: "id",
            header: "Interní ID",
            width: 110,
            render: (p) => internalId(p.id),
            text: (p) => internalId(p.id),
          },
          {
            id: "umrti",
            header: "Datum úmrtí",
            width: 120,
            render: () => "",
          },
          {
            id: "typ",
            header: "Typ amb. dokumentace",
            width: 160,
            render: () => "?",
          },
          {
            id: "mesto",
            header: "Bydliště",
            width: 120,
            render: (p) => p.city,
            text: (p) => p.city ?? "",
          },
        ]}
      />
      <ActionPanel caption="Kartotéka">
        <ActionButton
          id="opravit"
          fkey="F3"
          label="Opravit"
          icon="pencil"
          tone="blue"
          disabled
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
          disabled={patient === null}
          onClick={() => openCard(patient?.id ?? 0)}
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
          id="karta-pacienta"
          label="Karta pacienta"
          icon="idCard"
          tone="lavender"
          disabled={patient === null}
          onClick={() => openCard(patient?.id ?? 0)}
        />
        <ActionButton
          id="identifikace"
          label="Identifikace"
          icon="userCircle"
          tone="lavender"
          disabled={patient === null}
          onClick={() =>
            shell.openScreen("identifikace", patient?.id ?? undefined)
          }
        />
      </ActionPanel>
    </div>
  );
}

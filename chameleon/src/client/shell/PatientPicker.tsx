import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { displayDate } from "../../shared/clock.ts";
import { type Patient, patientName } from "../../shared/api/patients.ts";
import { api, call } from "../api.ts";
import { ActionButton } from "../kit/ActionPanel.tsx";
import { DataGrid } from "../kit/DataGrid.tsx";
import { Modal } from "../kit/Modal.tsx";

/** "Výběr pacienta": search by name or RČ, pick with double-click, Enter or OK. */
export function PatientPicker({
  onPick,
  onClose,
}: {
  onPick: (patient: Patient) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const patients =
    useQuery({
      queryKey: ["patients", query],
      queryFn: async () => call(api.patients.$get({ query: { q: query } })),
    }).data?.patients ?? [];
  const selected = patients.find((patient) => patient.id === selectedId);
  return (
    <Modal title="Výběr pacienta" onClose={onClose} className="modal--picker">
      <div className="picker">
        <label className="picker__search">
          Příjmení, jméno nebo rodné číslo
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <DataGrid
          label="Pacienti"
          rows={patients}
          selectedId={selectedId}
          onSelect={(patient) => setSelectedId(patient.id)}
          onActivate={onPick}
          initialSort={[{ columnId: "name", direction: "asc" }]}
          columns={[
            {
              id: "name",
              header: "Pacient",
              width: 220,
              render: patientName,
              text: patientName,
            },
            {
              id: "rc",
              header: "RČ",
              width: 120,
              render: (p) => p.birthNumber,
              text: (p) => p.birthNumber,
            },
            {
              id: "birth",
              header: "Narozen",
              width: 100,
              render: (p) => displayDate(p.birthDate),
            },
            {
              id: "card",
              header: "Karta",
              width: 70,
              render: (p) => p.cardNo,
              text: (p) => String(p.cardNo),
            },
            {
              id: "insurer",
              header: "Poj.",
              width: 60,
              render: (p) => p.insurerCode,
            },
            {
              id: "city",
              header: "Bydliště",
              width: 120,
              render: (p) => p.city,
            },
          ]}
        />
        <div className="picker__buttons">
          <ActionButton
            id="zrusit"
            label="Zrušit"
            icon="closeCircle"
            tone="red"
            onClick={onClose}
          />
          <ActionButton
            id="ok"
            label="OK"
            icon="check"
            tone="green"
            disabled={selected === undefined}
            onClick={() => {
              if (selected !== undefined) {
                onPick(selected);
              }
            }}
          />
        </div>
      </div>
    </Modal>
  );
}

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";

import {
  displayDate,
  displayDateTime,
  monthName,
} from "../../../shared/clock.ts";
import {
  type ChemoPlanItemInput,
  type Measurement,
  type MeasurementKind,
  type PatientAlert,
  type SaveChemoPlanBody,
  chemoPlanStatusLabels,
} from "../../../shared/api/chemo.ts";
import {
  type StaffRef,
  staffFormalName,
  staffName,
} from "../../../shared/api/common.ts";
import { api, call, queryClient } from "../../api.ts";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { DialogButtons, Modal } from "../../kit/Modal.tsx";
import { Icon } from "../../shell/icons.tsx";

/**
 * Pieces shared by Chemoterapie and the plan editor (chemo-plan): data
 * hooks, the plan being edited, the Plánované léky grid, the plan text with
 * the alert lines, and the measurement dialogs.
 */

// ---- Data ----

export function useChemoPlans(patientId: number | null) {
  return useQuery({
    queryKey: ["chemo-plans", patientId],
    queryFn: async () =>
      call(
        api.patients[":id"]["chemo-plans"].$get({
          param: { id: String(patientId) },
        }),
      ),
    enabled: patientId !== null,
  });
}

export function useMeasurements(patientId: number | null) {
  return useQuery({
    queryKey: ["measurements", patientId],
    queryFn: async () =>
      call(
        api.patients[":id"].measurements.$get({
          param: { id: String(patientId) },
        }),
      ),
    enabled: patientId !== null,
  });
}

export function useAlerts(patientId: number | null) {
  return useQuery({
    queryKey: ["alerts", patientId],
    queryFn: async () =>
      call(
        api.patients[":id"].alerts.$get({ param: { id: String(patientId) } }),
      ),
    enabled: patientId !== null,
  });
}

/** The newest measurement of a kind (the list comes newest first). */
export function latest(
  measurements: readonly Measurement[],
  kind: MeasurementKind,
): Measurement | null {
  return measurements.find((m) => m.kind === kind) ?? null;
}

// ---- The plan being edited ----

/**
 * An unsaved plan, kept per patient while the user moves from the regimen
 * picker (Chemoterapie) to the plan editor; saved by OK (uložit).
 * `planId` is null for a new plan.
 */
export interface PlanDraft extends SaveChemoPlanBody {
  planId: number | null;
}

const drafts = new Map<number, PlanDraft>();
const draftListeners = new Set<() => void>();

export function setDraft(patientId: number, draft: PlanDraft | null): void {
  if (draft === null) {
    drafts.delete(patientId);
  } else {
    drafts.set(patientId, draft);
  }
  for (const listener of draftListeners) {
    listener();
  }
}

export function useDraft(patientId: number | null): PlanDraft | null {
  return useSyncExternalStore(
    (listener) => {
      draftListeners.add(listener);
      return () => draftListeners.delete(listener);
    },
    () => (patientId === null ? null : (drafts.get(patientId) ?? null)),
  );
}

/** "27. listopad - 24. prosinec 2026", "22. září - neurčeno" */
export function planPeriod(dateFrom: string, dateTo: string | null): string {
  function day(value: string) {
    const date = Temporal.PlainDate.from(value);
    return `${String(date.day)}. ${monthName(date.month).toLowerCase()}`;
  }
  return dateTo === null
    ? `${day(dateFrom)} - neurčeno`
    : `${day(dateFrom)} - ${day(dateTo)} ${dateTo.slice(0, 4)}`;
}

// ---- Plánované léky grid ----

export function PlanItemsGrid({
  items,
  selectedId,
  onSelect,
}: {
  items: readonly ChemoPlanItemInput[];
  selectedId: number | null;
  onSelect: (item: ChemoPlanItemInput) => void;
}) {
  return (
    <DataGrid
      label="Plánované léky"
      rows={items}
      selectedId={selectedId}
      onSelect={onSelect}
      columns={[
        {
          id: "den",
          header: "Den",
          width: 36,
          render: (i) => i.day,
          text: (i) => String(i.day),
        },
        {
          id: "datum",
          header: "Datum",
          width: 86,
          render: (i) => displayDate(i.date),
          text: (i) => i.date,
        },
        { id: "por", header: "Poř.", width: 44, render: (i) => i.order },
        { id: "typ", header: "Typ", width: 38, render: (i) => i.type },
        { id: "cas", header: "Čas", width: 56, render: (i) => i.time },
        { id: "doba", header: "Doba", width: 56, render: (i) => i.duration },
        {
          id: "med1",
          header: "1. medikace",
          width: 104,
          render: (i) => i.medication1,
          text: (i) => i.medication1,
        },
        {
          id: "jd1",
          header: "jm. dávka 1",
          width: 104,
          render: (i) => i.unitDose1,
        },
        { id: "red1", header: "red.1", width: 46, render: (i) => i.reduction1 },
        {
          id: "cd1",
          header: "c. dávka 1",
          width: 100,
          render: (i) => i.totalDose1,
        },
        {
          id: "med2",
          header: "2. medikace",
          width: 104,
          render: (i) => i.medication2,
        },
        {
          id: "jd2",
          header: "jm. dávka 2",
          width: 104,
          render: (i) => i.unitDose2,
        },
        { id: "red2", header: "red.2", width: 46, render: (i) => i.reduction2 },
        {
          id: "cd2",
          header: "c. dávka 2",
          width: 100,
          render: (i) => i.totalDose2,
        },
        {
          id: "vydej",
          header: "Výdej",
          width: 60,
          render: (i) => (i.administered ? "ano" : ""),
        },
      ]}
    />
  );
}

// ---- Plan text: approver, alert lines, plan details ----

export function PlanText({
  approver,
  alerts,
  plan,
}: {
  approver: StaffRef | null;
  alerts: readonly PatientAlert[];
  /** The plan details block, ending with "stav plánu:". */
  plan?: PlanDraft & { createdAt: string };
}) {
  const approverName = approver === null ? "?" : staffFormalName(approver);
  return (
    <div className="chemo-text" aria-label="Text plánu">
      <div>
        Schvaluje: <b>{approverName}</b>
      </div>
      {alerts.map((alert) =>
        alert.kind === "extravazat" ? (
          <div key={alert.id}>
            <span className="chemo-text__extravazat">
              Extravazát: <b>{alert.title}</b>
            </span>{" "}
            - z dne: <b>{displayDate(alert.recordedAt)}</b>
          </div>
        ) : (
          <div key={alert.id}>
            <div className="chemo-text__reakce">
              Senzitivní reakce - zdroj: <b>{alert.title}</b>
            </div>
            <div>
              Ze dne: <b>{displayDateTime(alert.recordedAt)}</b>
            </div>
            <div>
              ATC: <b>{alert.atc}</b>
            </div>
            <div>
              HVLP: <b>{alert.hvlp}</b> Popis reakce: <b>{alert.description}</b>
            </div>
            <div>
              Medikace: <b>{alert.medication}</b>
            </div>
          </div>
        ),
      )}
      {plan === undefined ? null : (
        <div className="chemo-text__plan">
          <div>
            Plán chemoterapie -{" "}
            {plan.planId === null ? "nový" : `#${String(plan.planId)}`} -
            založen: <b>{displayDate(plan.createdAt)}</b>, režim:{" "}
            <b>{plan.kind}</b> [ <b>{plan.code}</b>] název režimu:{" "}
            <b>{plan.name}</b>, lékař: <b>{approverName}</b>
          </div>
          <div>plánovaná aplikace: ?</div>
          <div>
            diagnózy: <b>[{plan.diagnosis.toLowerCase()}]</b> , bez kontroly DG:{" "}
            <b>NE</b>, změna schválena revizním lékařem: <b>NE</b>
          </div>
          <div>
            schvalující lékař: <b>{approverName}</b>
          </div>
          <div>
            linie: <b>{plan.line}</b>, interval: <b>?</b>, paliativní: <b>NE</b>
          </div>
          <div>
            stav plánu: <b>{chemoPlanStatusLabels[plan.status]}</b>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Measurements ----

const measurementLabels = {
  weight: "Hmotnost",
  height: "Výška",
  bsa: "Povrch těla",
  gfr: "GFR",
} satisfies Record<MeasurementKind, string>;

/** Přehled měření / Měření (091). */
export function MeasurementsDialog({
  patientId,
  onClose,
}: {
  patientId: number;
  onClose: () => void;
}) {
  const measurements = useMeasurements(patientId).data?.measurements ?? [];
  const [selectedId, setSelectedId] = useState<number | null>(null);
  return (
    <Modal title="Přehled měření" onClose={onClose} className="modal--picker">
      <div className="chemo-dialog">
        <DataGrid
          label="Měření"
          rows={measurements}
          selectedId={selectedId}
          onSelect={(row) => setSelectedId(row.id)}
          columns={[
            {
              id: "datum",
              header: "Datum",
              width: 150,
              render: (m) => displayDateTime(m.measuredAt),
              text: (m) => m.measuredAt,
            },
            {
              id: "mereni",
              header: "Měření",
              width: 160,
              render: (m) => measurementLabels[m.kind],
              text: (m) => measurementLabels[m.kind],
            },
            {
              id: "hodnota",
              header: "Hodnota",
              width: 100,
              render: (m) => m.value,
            },
            {
              id: "jednotka",
              header: "Jednotka",
              width: 120,
              render: (m) => m.unit,
            },
            {
              id: "zmeril",
              header: "Změřil",
              width: 160,
              render: (m) => staffName(m.measuredBy),
            },
          ]}
        />
        <div className="dialog-buttons">
          <button
            type="button"
            className="action-button action-button--green"
            onClick={onClose}
          >
            <Icon name="check" size={22} />
            <span>OK</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Nový záznam měření: height and weight (the server adds the BSA). */
export function NewMeasurementDialog({
  patientId,
  onClose,
}: {
  patientId: number;
  onClose: () => void;
}) {
  const measurements = useMeasurements(patientId).data?.measurements ?? [];
  // Untouched fields (null) follow the latest measurement, which may still be loading.
  const [heightInput, setHeight] = useState<string | null>(null);
  const [weightInput, setWeight] = useState<string | null>(null);
  const height =
    heightInput ?? String(latest(measurements, "height")?.value ?? "");
  const weight =
    weightInput ?? String(latest(measurements, "weight")?.value ?? "");
  const save = useMutation({
    mutationFn: async () =>
      call(
        api.patients[":id"].measurements.$post({
          param: { id: String(patientId) },
          json: { height: Number(height), weight: Number(weight) },
        }),
      ),
    onSuccess: onClose,
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: ["measurements"] }),
  });
  return (
    <Modal
      title="Nový záznam měření"
      onClose={onClose}
      className="modal--small"
    >
      <form
        className="chemo-form"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <label>
          Výška [cm]
          <input
            inputMode="decimal"
            value={height}
            onChange={(event) => setHeight(event.target.value)}
          />
        </label>
        <label>
          Hmotnost [kg]
          <input
            inputMode="decimal"
            value={weight}
            onChange={(event) => setWeight(event.target.value)}
          />
        </label>
        <DialogButtons onCancel={onClose} pending={save.isPending} />
      </form>
    </Modal>
  );
}

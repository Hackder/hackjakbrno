import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { displayDate } from "../../../shared/clock.ts";
import { type ChemoKind } from "../../../shared/api/chemo.ts";
import { api, call, queryClient } from "../../api.ts";
import { useFaultedAction } from "../../faults.tsx";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { FilterButtons } from "../../kit/controls.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { DialogButtons, Modal } from "../../kit/Modal.tsx";
import { useShell, useWindow } from "../../shell/state.tsx";
import { RegimenPicker } from "./RegimenPicker.tsx";
import {
  MeasurementsDialog,
  NewMeasurementDialog,
  PlanItemsGrid,
  PlanText,
  planPeriod,
  setDraft,
  useAlerts,
  useChemoPlans,
} from "./shared.tsx";
import "./chemoterapie.css";

type Dialog =
  | { kind: "picker"; planKind: ChemoKind }
  | { kind: "delete" | "measurements" | "new-measurement" };

/** Chemoterapie: the patient's plans, the selected plan's drugs and alerts. */
export function Screen() {
  const shell = useShell();
  const { window, patient } = useWindow();
  const patientId = window.patientId;
  const [filter, setFilter] = useState<"vse" | ChemoKind>("chemo");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const plansQuery = useChemoPlans(patientId);
  const alerts = useAlerts(patientId).data?.alerts ?? [];
  const plans = (plansQuery.data?.plans ?? []).filter(
    (plan) => filter === "vse" || plan.kind === filter,
  );
  const selected = plans.find((plan) => plan.id === selectedId) ?? plans[0];
  const remove = useMutation({
    mutationFn: async (planId: number) =>
      call(
        api.patients[":id"]["chemo-plans"][":planId"].$delete({
          param: { id: String(patientId), planId: String(planId) },
        }),
      ),
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: ["chemo-plans"] }),
  });

  // F3-Opravit: the stored plan becomes the plan editor's draft.
  function edit() {
    if (patientId !== null && selected !== undefined) {
      // The draft carries the plan's extra columns too; the save body drops them.
      setDraft(patientId, {
        ...selected,
        planId: selected.id,
        diagnosis: selected.diagnosis ?? "",
      });
      shell.openScreen("chemo-plan", patientId);
    }
  }
  const open = useFaultedAction("otevrit-plan", edit);

  return (
    <div className="chemo">
      <section className="chemo__plans" aria-label="Seznam chemoterapií">
        <div className="chemo__caption">Seznam chemoterapií</div>
        <FilterButtons
          label="Druh chemoterapie"
          value={filter}
          onChange={setFilter}
          options={[
            { id: "vse", label: "Vše" },
            { id: "chemo", label: "Chemo" },
            { id: "nechemo", label: "Nechemo" },
          ]}
        />
        <DataGrid
          label="Seznam chemoterapií"
          rows={plans}
          selectedId={selected?.id ?? null}
          onSelect={(plan) => setSelectedId(plan.id)}
          onActivate={() => open()}
          columns={[
            {
              id: "od",
              header: "Datum od",
              width: 124,
              render: (p) => displayDate(p.dateFrom),
              text: (p) => p.dateFrom,
            },
            {
              id: "do",
              header: "Datum do",
              width: 124,
              render: (p) => displayDate(p.dateTo),
              text: (p) => p.dateTo ?? "",
            },
            {
              id: "nazev",
              header: "Název režimu",
              width: 200,
              render: (p) => p.name,
              text: (p) => p.name,
            },
          ]}
        />
      </section>

      <section className="chemo__items" aria-label="Plánované léky">
        <h3 className="chemo__title">Plánované léky</h3>
        <div className="chemo__count">
          {selected?.items.length ?? 0} záznamů
        </div>
        <PlanItemsGrid
          items={selected?.items ?? []}
          selectedId={selectedItemId}
          onSelect={(item) => setSelectedItemId(item.id)}
        />
      </section>

      <section className="chemo__summary" aria-label="Plán chemoterapie">
        <div className="chemo__bar">
          Plán chemoterapie
          {selected === undefined
            ? ""
            : ` | ${planPeriod(selected.dateFrom, selected.dateTo)}`}{" "}
          |
        </div>
        <PlanText
          approver={selected?.approvedBy ?? null}
          alerts={alerts}
          plan={
            selected === undefined
              ? undefined
              : {
                  ...selected,
                  planId: selected.id,
                  diagnosis: selected.diagnosis ?? "",
                }
          }
        />
      </section>

      <ActionPanel caption="Plánované léky">
        <ActionButton
          id="opravit"
          fkey="F3"
          label="Opravit"
          icon="pencil"
          tone="blue"
          disabled={selected === undefined}
          onClick={edit}
        />
        <ActionButton
          id="smazat"
          fkey="F5"
          label="Smazat"
          icon="trash"
          tone="red"
          disabled={selected === undefined}
          onClick={() => setDialog({ kind: "delete" })}
        />
        <ActionButton
          id="aktualizovat"
          label="Aktualizovat"
          icon="refresh"
          tone="mint"
          onClick={() => void plansQuery.refetch()}
        />
        <div className="action-gap" />
        <ActionButton
          id="nove-chemo"
          label="Nové chemo"
          icon="plus"
          tone="green"
          onClick={() => setDialog({ kind: "picker", planKind: "chemo" })}
        />
        <ActionButton
          id="nove-nechemo"
          label="Nové nechemo"
          icon="plus"
          tone="green"
          onClick={() => setDialog({ kind: "picker", planKind: "nechemo" })}
        />
        <ActionButton
          id="prehled-mereni"
          label="Přehled měření"
          icon="list"
          tone="lavender"
          onClick={() => setDialog({ kind: "measurements" })}
        />
        <ActionButton
          id="novy-zaznam-mereni"
          label="Nový záznam Měření"
          icon="plus"
          tone="green"
          onClick={() => setDialog({ kind: "new-measurement" })}
        />
      </ActionPanel>

      {dialog?.kind === "picker" && patient !== null ? (
        <RegimenPicker
          patient={patient}
          kind={dialog.planKind}
          onClose={() => setDialog(null)}
          onPick={(draft) => {
            setDraft(patient.id, draft);
            setDialog(null);
            shell.openScreen("chemo-plan", patient.id);
          }}
        />
      ) : null}
      {dialog?.kind === "measurements" && patientId !== null ? (
        <MeasurementsDialog
          patientId={patientId}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "new-measurement" && patientId !== null ? (
        <NewMeasurementDialog
          patientId={patientId}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "delete" && selected !== undefined ? (
        <Modal
          title="Smazat chemoterapii"
          onClose={() => setDialog(null)}
          className="modal--small"
        >
          <form
            className="chemo-form"
            onSubmit={(event) => {
              event.preventDefault();
              remove.mutate(selected.id);
              setDialog(null);
            }}
          >
            <p>
              Opravdu smazat plán #{selected.id} „
              {selected.name === "" ? "bez názvu" : selected.name}“ od{" "}
              {displayDate(selected.dateFrom)}?
            </p>
            <DialogButtons onCancel={() => setDialog(null)} />
          </form>
        </Modal>
      ) : null}
    </div>
  );
}

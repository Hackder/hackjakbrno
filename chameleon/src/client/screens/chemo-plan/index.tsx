import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import {
  displayDate,
  displayDateTime,
  now,
  today,
  weekdayName,
} from "../../../shared/clock.ts";
import { type ChemoPlanItemInput } from "../../../shared/api/chemo.ts";
import { staffName } from "../../../shared/api/common.ts";
import { api, call, queryClient } from "../../api.ts";
import { useFaultedAction } from "../../faults.tsx";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { Tabs } from "../../kit/controls.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { DialogButtons, Modal } from "../../kit/Modal.tsx";
import {
  useScreenTitle,
  useSession,
  useShell,
  useWindow,
  useWindowTitle,
} from "../../shell/state.tsx";
import { RegimenPicker } from "../chemoterapie/RegimenPicker.tsx";
import {
  MeasurementsDialog,
  type PlanDraft,
  PlanItemsGrid,
  PlanText,
  planPeriod,
  setDraft,
  useAlerts,
  useChemoPlans,
  useDraft,
} from "../chemoterapie/shared.tsx";
import "../chemoterapie/chemoterapie.css";

type Dialog =
  | { kind: "picker" | "header" | "verify" | "measurements" }
  | { kind: "reduction"; scope: "item" | "drug" | "all" };

/** "pá 27.11.2026" */
function dayLabel(date: string): string {
  return `${weekdayName(Temporal.PlainDate.from(date)).slice(0, 2)} ${displayDate(date)}`;
}

/** The item at another reduction: "173.00 mg" at 100 % → "138.40 mg" at 80 %. */
function reduced(
  item: ChemoPlanItemInput,
  percent: number,
): ChemoPlanItemInput {
  const [value = "", unit = ""] = (item.totalDose1 ?? "").split(" ");
  const totalDose1 =
    item.totalDose1 === null || item.reduction1 === 0
      ? item.totalDose1
      : `${((Number(value) * percent) / item.reduction1).toFixed(2)} ${unit}`;
  return { ...item, reduction1: percent, totalDose1 };
}

/**
 * Nová instrukce / Oprava instrukce Chemo plán: the plan being edited (a
 * draft from the regimen picker or F3-Opravit), its days and drugs, the
 * plan text and the verified administrations. OK (uložit) saves it.
 */
export function Screen() {
  const shell = useShell();
  const { window, patient } = useWindow();
  const patientId = window.patientId;
  const session = useSession();
  const stored = useDraft(patientId);
  const draft: PlanDraft = stored ?? {
    planId: null,
    regimenId: null,
    name: "",
    code: null,
    kind: "chemo",
    dateFrom: today().toString(),
    dateTo: null,
    cycle: 0,
    line: 0,
    diagnosis: "",
    status: "navrh",
    items: [],
  };
  const [day, setDay] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [tab, setTab] = useState<"leky" | "mereni">("leky");
  const [textTab, setTextTab] = useState<"text" | "prehled">("text");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const alerts = useAlerts(patientId).data?.alerts ?? [];
  const plansQuery = useChemoPlans(patientId);
  const saved = plansQuery.data?.plans.find((p) => p.id === draft.planId);

  const editing = draft.planId !== null;
  useScreenTitle(
    editing
      ? `Oprava instrukce Chemo plán / #${String(draft.planId)}`
      : "Nová instrukce Chemo/nechemo - plán /",
  );
  useWindowTitle(editing ? "Oprava" : "Nový");

  const days = [...new Set(draft.items.map((item) => item.date))].toSorted();
  const items = draft.items.filter((item) => day === null || item.date === day);
  const selectedItem = items.find((item) => item.id === selectedItemId) ?? null;

  function update(next: Partial<PlanDraft>) {
    if (patientId !== null) {
      setDraft(patientId, { ...draft, ...next });
    }
  }
  function updateItems(
    change: (item: ChemoPlanItemInput) => ChemoPlanItemInput | null,
  ) {
    update({
      items: draft.items.flatMap((item) => change(item) ?? []),
    });
  }
  function shiftDay(days: number) {
    if (day === null) {
      return;
    }
    const target = Temporal.PlainDate.from(day).add({ days }).toString();
    updateItems((item) =>
      item.date === day
        ? { ...item, date: target, day: item.day + days }
        : item,
    );
    setDay(target);
  }
  function close() {
    if (patientId !== null) {
      setDraft(patientId, null);
      shell.openScreen("chemoterapie", patientId);
    }
  }

  // Writes: OK (uložit) and Verifikovat.
  const save = useMutation({
    mutationFn: async ({ planId, ...json }: PlanDraft) => {
      const id = String(patientId);
      return planId === null
        ? call(
            api.patients[":id"]["chemo-plans"].$post({ param: { id }, json }),
          )
        : call(
            api.patients[":id"]["chemo-plans"][":planId"].$put({
              param: { id, planId: String(planId) },
              json,
            }),
          );
    },
    onSuccess: close,
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: ["chemo-plans"] }),
  });
  const verify = useMutation({
    mutationFn: async (pharmacyNote: string) =>
      call(
        api.patients[":id"]["chemo-plans"][":planId"].verify.$post({
          param: { id: String(patientId), planId: String(draft.planId) },
          json: { date: day ?? "", pharmacyNote },
        }),
      ),
    onSuccess: () => setDialog(null),
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: ["chemo-plans"] }),
  });

  const openVerify = useFaultedAction("verifikovat", () =>
    setDialog({ kind: "verify" }),
  );
  const openPicker = useFaultedAction("nacist-schema", () =>
    setDialog({ kind: "picker" }),
  );
  const openHeader = useFaultedAction("opravit-hlavicku", () =>
    setDialog({ kind: "header" }),
  );

  // Aplikovaná podání: the saved plan's approved days.
  const applied =
    saved?.status === "schvaleny"
      ? [...new Set(saved.items.map((item) => item.date))]
          .filter((date) => day === null || date === day)
          .map((date, index) => {
            const dayItems = saved.items.filter((item) => item.date === date);
            return {
              id: index + 1,
              date,
              time: dayItems[0]?.time ?? "",
              verified: dayItems.every((item) => item.administered),
            };
          })
      : [];
  const approver = saved?.approvedBy ?? session?.user?.doctor ?? null;

  return (
    <div className="chemo-plan">
      <div className="chemo-plan__head">
        <h3>
          {draft.kind === "chemo" ? "Chemoterapie" : "Nechemoterapie"} "
          {draft.code ?? ""}" cyklus {draft.cycle}, linie {draft.line}, od{" "}
          {displayDate(draft.dateFrom)} do {displayDate(draft.dateTo)}
        </h3>
        <button type="button" className="chemo-chip" onClick={openPicker}>
          Načíst schéma
        </button>
        <button
          type="button"
          className="chemo-chip chemo-chip--blue"
          onClick={openHeader}
        >
          Opravit hlavičku
        </button>
      </div>

      <div className="chemo-plan__tabs">
        <Tabs
          label="Plán"
          value={tab}
          onChange={setTab}
          tabs={[
            {
              id: "leky",
              label: `Plánované léky ( ${day === null ? "všechny dny" : dayLabel(day)}: ${String(items.length)} )`,
            },
            {
              id: "mereni",
              label: `Plánovaná měření ( ${day === null ? "všechny dny" : dayLabel(day)}: 0 )`,
            },
          ]}
        />
      </div>

      <div className="chemo-plan__days" aria-label="Plánovaná podání">
        <div className="chemo-plan__days-head">Plánovaná podání</div>
        {[null, ...days].map((date) => (
          <button
            type="button"
            key={date ?? "vse"}
            aria-pressed={date === day}
            onClick={() => setDay(date)}
          >
            {date === null ? "Všechny" : dayLabel(date)}
          </button>
        ))}
      </div>

      <div className="chemo-plan__items">
        {tab === "leky" ? (
          <PlanItemsGrid
            items={items}
            selectedId={selectedItemId}
            onSelect={(item) => setSelectedItemId(item.id)}
          />
        ) : (
          <div className="chemo-plan__empty">Žádná plánovaná měření.</div>
        )}
      </div>

      <section className="chemo-plan__text" aria-label="Plán chemoterapie">
        <div className="chemo__bar">
          <span>
            Plán chemoterapie | {planPeriod(draft.dateFrom, draft.dateTo)} |
          </span>
          <span className="chemo-plan__text-tabs">
            <button
              type="button"
              aria-pressed={textTab === "text"}
              onClick={() => setTextTab("text")}
            >
              Text
            </button>
            <button
              type="button"
              aria-pressed={textTab === "prehled"}
              onClick={() => setTextTab("prehled")}
            >
              Přehled
            </button>
          </span>
        </div>
        {textTab === "text" ? (
          <PlanText
            approver={approver}
            alerts={alerts}
            plan={{
              ...draft,
              createdAt: saved?.createdAt ?? now().toString().slice(0, 16),
            }}
          />
        ) : (
          <div className="chemo-text">
            {days.map((date) => (
              <div key={date}>
                <b>{dayLabel(date)}</b>:{" "}
                {draft.items
                  .filter((item) => item.date === date)
                  .map((item) => `${item.medication1} ${item.totalDose1 ?? ""}`)
                  .join(", ")}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="chemo-plan__applied" aria-label="Aplikovaná podání">
        <div className="chemo-plan__applied-head">
          <span>Aplikovaná podání</span>
          <button type="button" className="chemo-chip">
            Zobrazit
          </button>
          <button type="button" className="chemo-chip chemo-chip--blue">
            Opravit
          </button>
          <button
            type="button"
            className="chemo-chip"
            disabled={!editing || day === null}
            onClick={openVerify}
          >
            Verifikovat
          </button>
        </div>
        <DataGrid
          label="Aplikovaná podání"
          rows={applied}
          selectedId={applied[0]?.id ?? null}
          onSelect={(row) => setDay(row.date)}
          columns={[
            {
              id: "plan",
              header: "Plán",
              width: 92,
              render: (r) => displayDate(r.date),
            },
            {
              id: "schvalil",
              header: "Schválil(a)",
              width: 98,
              render: () => staffName(approver),
            },
            { id: "od", header: "Podání od", width: 92, render: (r) => r.time },
            { id: "do", header: "Podání do", width: 92, render: () => "" },
            {
              id: "schvaleno",
              header: "Schváleno",
              width: 120,
              render: (r) =>
                r.verified
                  ? "verifikováno"
                  : displayDateTime(saved?.createdAt ?? null),
            },
          ]}
        />
      </section>

      <ActionPanel caption="Aplikovaná podání">
        <ActionButton
          id="opravit"
          fkey="F3"
          label="Opravit"
          icon="pencil"
          tone="blue"
          disabled={!editing}
          onClick={() => setDialog({ kind: "header" })}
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
          id="smazat"
          fkey="F5"
          label="Smazat"
          icon="trash"
          tone="red"
          disabled={selectedItem === null}
          onClick={() =>
            updateItems((item) => (item.id === selectedItemId ? null : item))
          }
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
          id="nova-premedikace"
          label="Nová premedikace"
          icon="plus"
          tone="lavender"
          disabled
        />
        <ActionButton
          id="schvalit"
          label="Schválit"
          icon="check"
          tone="lavender"
          disabled={draft.status === "schvaleny"}
          onClick={() => update({ status: "schvaleny" })}
        />
        <ActionButton
          id="zrusit-den"
          label={day === null ? "Zrušit" : `Zrušit ${displayDate(day)}`}
          icon="warning"
          tone="red"
          disabled={day === null}
          onClick={() => {
            updateItems((item) => (item.date === day ? null : item));
            setDay(null);
          }}
        />
        <ActionButton
          id="den-zpet"
          label="-1 den zpět"
          icon="chevronLeft"
          tone="lavender"
          disabled={day === null}
          onClick={() => shiftDay(-1)}
        />
        <ActionButton
          id="den-dal"
          label="+1 den dál"
          icon="chevronRight"
          tone="lavender"
          disabled={day === null}
          onClick={() => shiftDay(1)}
        />
        <ActionButton
          id="redukce-1x"
          label="Redukce léku 1x"
          tone="lavender"
          disabled={selectedItem === null}
          onClick={() => setDialog({ kind: "reduction", scope: "item" })}
        />
        <ActionButton
          id="redukce-leku"
          label="Redukce léku"
          tone="lavender"
          disabled={selectedItem === null}
          onClick={() => setDialog({ kind: "reduction", scope: "drug" })}
        />
        <ActionButton
          id="redukce-vse"
          label="Redukce vše"
          tone="lavender"
          disabled={draft.items.length === 0}
          onClick={() => setDialog({ kind: "reduction", scope: "all" })}
        />
        <ActionButton
          id="ukoncit-plan"
          label="Ukončit plán"
          tone="lavender"
          onClick={() =>
            update({ status: "ukonceny", dateTo: day ?? today().toString() })
          }
        />
        <ActionButton
          id="mereni"
          label="Měření (091)"
          icon="list"
          tone="lavender"
          onClick={() => setDialog({ kind: "measurements" })}
        />
        <div className="action-bottom">
          <ActionButton
            id="zavrit-bez-zmen"
            label="Zavřít bez změn"
            icon="closeCircle"
            tone="red"
            onClick={close}
          />
          <ActionButton
            id="ok-ulozit"
            label="OK (uložit)"
            icon="check"
            tone="green"
            disabled={save.isPending}
            onClick={() => save.mutate(draft)}
          />
        </div>
      </ActionPanel>

      {dialog?.kind === "picker" && patient !== null ? (
        <RegimenPicker
          patient={patient}
          kind={draft.kind}
          onClose={() => setDialog(null)}
          onPick={(picked) => {
            update({ ...picked, planId: draft.planId });
            setDay(null);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === "measurements" && patientId !== null ? (
        <MeasurementsDialog
          patientId={patientId}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "header" ? (
        <HeaderDialog
          draft={draft}
          onClose={() => setDialog(null)}
          onSave={(values) => {
            update(values);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === "reduction" &&
      (selectedItem !== null || dialog.scope === "all") ? (
        <ReductionDialog
          initial={selectedItem?.reduction1 ?? 100}
          onClose={() => setDialog(null)}
          onSave={(percent) => {
            const scope = dialog.scope;
            updateItems((item) => {
              const matches =
                scope === "all" ||
                (scope === "item"
                  ? item.id === selectedItem?.id
                  : item.medication1 === selectedItem?.medication1);
              return matches ? reduced(item, percent) : item;
            });
            setDialog(null);
          }}
        />
      ) : null}
      {dialog?.kind === "verify" && day !== null ? (
        <VerifyDialog
          day={day}
          pending={verify.isPending}
          onClose={() => setDialog(null)}
          onVerify={(note) => verify.mutate(note)}
        />
      ) : null}
    </div>
  );
}

/** Opravit hlavičku: diagnosis, cycle and line of the plan. */
function HeaderDialog({
  draft,
  onClose,
  onSave,
}: {
  draft: PlanDraft;
  onClose: () => void;
  onSave: (values: { diagnosis: string; cycle: number; line: number }) => void;
}) {
  const [diagnosis, setDiagnosis] = useState(draft.diagnosis);
  const [cycle, setCycle] = useState(String(draft.cycle));
  const [line, setLine] = useState(String(draft.line));
  return (
    <Modal title="Hlavička plánu" onClose={onClose} className="modal--small">
      <form
        className="chemo-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({
            diagnosis: diagnosis.trim().toUpperCase(),
            cycle: Number(cycle),
            line: Number(line),
          });
        }}
      >
        <label>
          Diagnóza
          <input
            value={diagnosis}
            onChange={(event) => setDiagnosis(event.target.value)}
          />
        </label>
        <label>
          Cyklus
          <input
            inputMode="numeric"
            value={cycle}
            onChange={(event) => setCycle(event.target.value)}
          />
        </label>
        <label>
          Linie
          <input
            inputMode="numeric"
            value={line}
            onChange={(event) => setLine(event.target.value)}
          />
        </label>
        <DialogButtons onCancel={onClose} />
      </form>
    </Modal>
  );
}

/** Redukce léku: dose percentage of the chosen items. */
function ReductionDialog({
  initial,
  onClose,
  onSave,
}: {
  initial: number;
  onClose: () => void;
  onSave: (percent: number) => void;
}) {
  const [percent, setPercent] = useState(String(initial));
  return (
    <Modal title="Redukce léku" onClose={onClose} className="modal--small">
      <form
        className="chemo-form"
        onSubmit={(event) => {
          event.preventDefault();
          const value = Number(percent);
          if (value > 0 && value <= 100) {
            onSave(Math.round(value));
          }
        }}
      >
        <label>
          Redukce dávky na [%]
          <input
            inputMode="numeric"
            value={percent}
            onChange={(event) => setPercent(event.target.value)}
          />
        </label>
        <DialogButtons onCancel={onClose} />
      </form>
    </Modal>
  );
}

/** Verifikovat podání of one day; a pharmacy note allows ordering after the cutoff. */
function VerifyDialog({
  day,
  pending,
  onClose,
  onVerify,
}: {
  day: string;
  pending: boolean;
  onClose: () => void;
  onVerify: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Modal
      title={`Verifikace podání ${dayLabel(day)}`}
      onClose={onClose}
      className="modal--small"
    >
      <form
        className="chemo-form"
        onSubmit={(event) => {
          event.preventDefault();
          onVerify(note);
        }}
      >
        <label>
          Poznámka pro lékárnu
          <textarea
            rows={4}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <DialogButtons onCancel={onClose} pending={pending} />
      </form>
    </Modal>
  );
}

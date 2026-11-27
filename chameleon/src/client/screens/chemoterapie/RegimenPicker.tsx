import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { createPortal } from "react-dom";

import {
  displayDate,
  formatDate,
  parseDate,
  today,
} from "../../../shared/clock.ts";
import {
  type ChemoKind,
  type ChemoPlanItemInput,
  type ChemoRegimen,
  type ChemoRegimenItem,
  bodySurface,
  planDose,
} from "../../../shared/api/chemo.ts";
import { staffName } from "../../../shared/api/common.ts";
import { type Patient } from "../../../shared/api/patients.ts";
import { api, call } from "../../api.ts";
import { useFaultedAction } from "../../faults.tsx";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { FilterButtons } from "../../kit/controls.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { Icon } from "../../shell/icons.tsx";
import { type Rect, WindowFrame } from "../../shell/WindowFrame.tsx";
import {
  type PlanDraft,
  latest,
  useChemoPlans,
  useMeasurements,
} from "./shared.tsx";

type DiagnosisFilter = "dg" | "bez" | "rl";
type Tab = "mereni" | "medikace" | "prehled";

/** Units whose dose is per body size: "mg [260.00 mg/m2] ABRAXANE". */
const relativeUnits = new Set(["mg/m2", "mg/kg", "AUC"]);

/** Medikace text of a regimen item: "mg [260.00 mg/m2] ABRAXANE, 100 ml FR,". */
function medicationText(item: ChemoRegimenItem): string {
  const dose = item.dose ?? 0;
  const unit = item.doseUnit ?? "mg";
  return relativeUnits.has(unit)
    ? `mg [${dose.toFixed(2)} ${unit}] ${item.medication}, 100 ml FR,`
    : `${dose.toFixed(1)} ${unit} ${item.medication}, 100 ml FR,`;
}

/** "C509" lies in "C500-C509". */
function inRange(diagnosis: string, range: string): boolean {
  const [from = "", to = from] = range.split("-");
  const code = diagnosis.toUpperCase().padEnd(4, "0");
  return from <= code && code <= to;
}

/**
 * Výběr režimu chemoterapie (Nové chemo / Nové nechemo / Načíst schéma):
 * body measurements and cycle settings, the regimen list, the chosen
 * regimen's items. OK builds the plan with doses computed from the BSA.
 */
export function RegimenPicker({
  patient,
  kind,
  onClose,
  onPick,
}: {
  patient: Patient;
  kind: ChemoKind;
  onClose: () => void;
  onPick: (draft: PlanDraft) => void;
}) {
  const regimens = useQuery({
    queryKey: ["chemo-regimens"],
    queryFn: async () => call(api.chemo.regimens.$get()),
    staleTime: Infinity,
  });
  const measurements = useMeasurements(patient.id).data?.measurements ?? [];
  const plans = useChemoPlans(patient.id).data?.plans ?? [];
  const [diagnosis, setDiagnosis] = useState("");
  // Fields left untouched (null) follow the latest measurement / the regimen.
  const [height, setHeight] = useState<string | null>(null);
  const [weight, setWeight] = useState<string | null>(null);
  const [gfr, setGfr] = useState<string | null>(null);
  const [length, setLength] = useState<string | null>(null);
  const [gap, setGap] = useState<string | null>(null);
  const [start, setStart] = useState(formatDate(today()));
  const [repeat, setRepeat] = useState("1");
  const [diagnosisFilter, setDiagnosisFilter] = useState<DiagnosisFilter>("dg");
  const [scope, setScope] = useState<"vse" | "minule">("vse");
  const [text, setText] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("medikace");
  // Opens where chemo_2 shows it: below the menu bar, right of the MENU strip.
  const [rect, setRect] = useState<Rect>(() => ({
    x: 75,
    y: 122,
    width: Math.max(900, window.innerWidth - 91),
    height: Math.max(560, window.innerHeight - 124),
  }));

  // Regimen list: kind, diagnosis filter, past regimens, typed text.
  const needle = text.trim().toLowerCase();
  const pastIds = new Set(plans.map((plan) => plan.regimenId));
  const list = (regimens.data?.regimens ?? []).filter((regimen) => {
    const diagnosisOk =
      diagnosisFilter === "bez" ||
      (diagnosisFilter === "rl"
        ? regimen.diagnosisRange === null
        : diagnosis.trim() === "" ||
          regimen.diagnosisRange === null ||
          inRange(diagnosis.trim(), regimen.diagnosisRange));
    return (
      regimen.kind === kind &&
      diagnosisOk &&
      (scope === "vse" || pastIds.has(regimen.id)) &&
      regimen.name.toLowerCase().includes(needle)
    );
  });
  const regimen: ChemoRegimen | null =
    list.find((r) => r.id === selectedId) ?? list[0] ?? null;
  const items = useQuery({
    queryKey: ["chemo-regimen-items", regimen?.id],
    queryFn: async () =>
      call(
        api.chemo.regimens[":id"].items.$get({
          param: { id: String(regimen?.id) },
        }),
      ),
    enabled: regimen !== null,
    staleTime: Infinity,
  });
  const regimenItems = items.data?.items ?? [];

  // Header values: typed, or taken from the latest measurement and the regimen.
  const heightM = latest(measurements, "height");
  const weightM = latest(measurements, "weight");
  const heightText = height ?? String(heightM?.value ?? "");
  const weightText = weight ?? String(weightM?.value ?? "");
  const gfrText = gfr ?? (latest(measurements, "gfr")?.value ?? 0).toFixed(3);
  const lengthText = length ?? String(regimen?.cycleDays ?? "");
  const gapText = gap ?? String(regimen?.cycleDays ?? "");
  const bsa = bodySurface(Number(heightText), Number(weightText));
  const startDate = parseDate(start);

  // Validation: the red "Chyba! …" line under the regimen name.
  let error: string | null = null;
  if (diagnosis.trim() === "") {
    error = "Chyba! Chybí diagnóza.";
  } else if (
    diagnosisFilter === "dg" &&
    regimen?.diagnosisRange != null &&
    !inRange(diagnosis.trim(), regimen.diagnosisRange)
  ) {
    error = `Chyba! Diagnóza ${diagnosis.trim().toUpperCase()} není v rozsahu režimu.`;
  } else if (startDate === null) {
    error = "Chyba! Neplatné datum zahájení.";
  } else if (
    !(bsa > 0) ||
    !(Number(repeat) >= 1) ||
    !(Number(lengthText) >= 1)
  ) {
    error = "Chyba! Neplatné údaje měření nebo cyklu.";
  }

  function confirm() {
    if (error !== null || regimen === null || startDate === null) {
      return;
    }
    // Plan items: the regimen's items repeated per cycle, doses from the body measures.
    const cycleLength = Number(lengthText);
    const body = { bsa, weight: Number(weightText), gfr: Number(gfrText) };
    const planItems: ChemoPlanItemInput[] = [];
    for (let cycle = 0; cycle < Number(repeat); cycle += 1) {
      for (const item of regimenItems) {
        const day = cycle * cycleLength + item.dayInCycle;
        const dose = planDose(item.dose ?? 0, item.doseUnit ?? "mg", body);
        planItems.push({
          id: planItems.length + 1,
          day,
          date: startDate.add({ days: day - 1 }).toString(),
          order: item.phase === "premedikace" ? 30 : 40,
          type: item.phase === "premedikace" ? "P" : "M",
          time: item.relativeTime,
          duration: item.duration,
          medication1: item.medication,
          unitDose1: dose.unitDose,
          reduction1: 100,
          totalDose1: dose.totalDose,
          medication2: null,
          unitDose2: null,
          reduction2: null,
          totalDose2: null,
          administered: false,
        });
      }
    }
    onPick({
      planId: null,
      regimenId: regimen.id,
      name: regimen.name,
      code: `${regimen.name
        .normalize("NFD")
        .replaceAll(/[^a-z0-9]/giu, "")
        .toLowerCase()
        .slice(0, 5)}1`,
      kind,
      dateFrom: startDate.toString(),
      dateTo: startDate
        .add({ days: Number(repeat) * cycleLength - 1 })
        .toString(),
      cycle: 0,
      line: 0,
      diagnosis: diagnosis.trim().toUpperCase(),
      status: "navrh",
      items: planItems,
    });
  }

  // Double-click / Enter on a regimen: the first click already selected it.
  const pick = useFaultedAction("rezim-vybrat", confirm);

  const header: readonly [string, string, (value: string) => void][] = [
    ["Výška [cm]", heightText, setHeight],
    ["Hmotnost [kg]", weightText, setWeight],
  ];
  // A floating, resizable window over the shell (portaled like kit/Modal).
  return createPortal(
    <div className="modal-backdrop regimen-picker-backdrop">
      <WindowFrame
        title={
          kind === "chemo"
            ? "Výběr režimu chemoterapie"
            : "Výběr režimu nechemoterapie"
        }
        className="modal regimen-window"
        modal
        resizable
        rect={rect}
        onRect={setRect}
        onClose={onClose}
        buttons={
          <>
            <span className="window-icon window-icon--olive">
              <Icon name="chat" size={16} />
            </span>
            <span className="window-icon window-icon--purple">
              <Icon name="gear" size={16} />
            </span>
          </>
        }
      >
        <div className="modal__body">
          <div className="regimen-picker">
            <div className="regimen-picker__head">
              <h3>
                {kind === "chemo" ? "Chemoterapie" : "Nechemoterapie"}{" "}
                {patient.firstName} {patient.surname} {patient.birthNumber} |
                cyklus 0, linie 0 od {start}
              </h3>
              <div className="regimen-picker__fields">
                <label>
                  Diagnóza
                  <input
                    value={diagnosis}
                    onChange={(event) => setDiagnosis(event.target.value)}
                  />
                </label>
                {header.map(([label, value, set]) => (
                  <label key={label}>
                    {label}
                    <input
                      inputMode="decimal"
                      value={value}
                      onChange={(event) => set(event.target.value)}
                    />
                  </label>
                ))}
                <label>
                  Povrch [m2]
                  <input readOnly value={bsa > 0 ? bsa.toFixed(3) : ""} />
                </label>
                <label className="regimen-picker__date">
                  Zahájení
                  <span>
                    <input
                      value={start}
                      onChange={(event) => setStart(event.target.value)}
                    />
                    <button
                      type="button"
                      title="Dnes"
                      onClick={() => setStart(formatDate(today()))}
                    >
                      D
                    </button>
                  </span>
                </label>
                <label>
                  Opakování
                  <input
                    inputMode="numeric"
                    value={repeat}
                    onChange={(event) => setRepeat(event.target.value)}
                  />
                </label>
                <label>
                  Délka [dny]
                  <input
                    inputMode="numeric"
                    value={lengthText}
                    onChange={(event) => setLength(event.target.value)}
                  />
                </label>
                <label>
                  Odstup konce [dny]
                  <input
                    inputMode="numeric"
                    value={gapText}
                    onChange={(event) => setGap(event.target.value)}
                  />
                </label>
                <label className="regimen-picker__gfr">
                  GFR [ml/s/1.73m2]
                  <input
                    inputMode="decimal"
                    value={gfrText}
                    onChange={(event) => setGfr(event.target.value)}
                  />
                </label>
              </div>
              <div className="regimen-picker__measured">
                Měření: Hmotnost: {weightM?.value}kg (
                {displayDate(weightM?.measuredAt ?? null)}{" "}
                {staffName(weightM?.measuredBy ?? null)}), Výška:{" "}
                {heightM?.value}cm ({displayDate(heightM?.measuredAt ?? null)}{" "}
                {staffName(heightM?.measuredBy ?? null)}), Povrch těla:{" "}
                {bsa.toFixed(3)}m2, Glob. redukce na: 100%,
              </div>
            </div>

            <div className="regimen-picker__list">
              <div className="regimen-picker__found">
                Nalezeno {list.length} režimů
              </div>
              <div className="regimen-picker__caption">
                Filtr pro vyhledání:
              </div>
              <div className="regimen-picker__filter">
                <FilterButtons
                  label="Kontrola diagnózy"
                  value={diagnosisFilter}
                  onChange={setDiagnosisFilter}
                  options={[
                    { id: "dg", label: "DG" },
                    { id: "bez", label: "Bez kontroly DG" },
                    { id: "rl", label: "RL" },
                  ]}
                />
                <input
                  aria-label="Hledat režim"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                />
              </div>
              <FilterButtons
                label="Rozsah režimů"
                value={scope}
                onChange={setScope}
                options={[
                  { id: "vse", label: "Všechny" },
                  { id: "minule", label: "Minulé chemo" },
                ]}
              />
              <DataGrid
                label="Režimy"
                rows={list}
                selectedId={regimen?.id ?? null}
                onSelect={(row) => setSelectedId(row.id)}
                onActivate={() => pick()}
                columns={[
                  {
                    id: "nazev",
                    header: "Název",
                    width: 220,
                    render: (r) => r.name,
                    text: (r) => r.name,
                  },
                ]}
              />
            </div>

            <div className="regimen-picker__detail">
              <div className="regimen-picker__title">
                <h3>
                  {regimen === null
                    ? ""
                    : `${regimen.name}, ${String(regimen.cycleDays)} dní`}
                </h3>
                <FilterButtons
                  label="Detail režimu"
                  value={tab}
                  onChange={setTab}
                  options={[
                    { id: "mereni", label: "Měření" },
                    { id: "medikace", label: "Medikace" },
                    { id: "prehled", label: "Přehled" },
                  ]}
                />
              </div>
              <div className="regimen-picker__range">
                {regimen?.diagnosisRange}
              </div>
              <div className="regimen-picker__error" role="alert">
                {error}
              </div>
              <div className="regimen-picker__remark">{regimen?.remark}</div>
              {tab === "medikace" ? (
                <DataGrid
                  label="Položky režimu"
                  rows={regimenItems}
                  selectedId={selectedItemId ?? regimenItems[0]?.id ?? null}
                  onSelect={(row) => setSelectedItemId(row.id)}
                  rowClass={(row) =>
                    row.phase === "medikace" ? "regimen-picker__row--drug" : ""
                  }
                  columns={[
                    {
                      id: "den",
                      header: "Dny v cyklu",
                      width: 96,
                      render: (i) => i.dayInCycle,
                    },
                    {
                      id: "rel",
                      header: "Relat. čas",
                      width: 85,
                      render: (i) => i.relativeTime,
                    },
                    {
                      id: "trvani",
                      header: "Trvání (čas)",
                      width: 98,
                      render: (i) => i.duration,
                    },
                    {
                      id: "txt",
                      header: "x_Txt",
                      width: 120,
                      render: (i) => i.phase,
                    },
                    {
                      id: "trvanid",
                      header: "Trvání (dny)",
                      width: 105,
                      render: () => "",
                    },
                    {
                      id: "reld",
                      header: "Relat. čas (dny)",
                      width: 126,
                      render: () => "",
                    },
                    {
                      id: "l1",
                      header: "L1 redukce",
                      width: 93,
                      render: () => "",
                    },
                    {
                      id: "l2",
                      header: "L2 redukce",
                      width: 93,
                      render: () => "",
                    },
                    {
                      id: "med",
                      header: "Medikace",
                      width: 400,
                      render: medicationText,
                    },
                  ]}
                />
              ) : null}
              {tab === "mereni" ? (
                <div className="regimen-picker__text">
                  <p>
                    Výška: {heightText} cm, hmotnost: {weightText} kg, povrch
                    těla: {bsa.toFixed(3)} m2, GFR: {gfrText} ml/s/1.73m2
                  </p>
                </div>
              ) : null}
              {tab === "prehled" && regimen !== null ? (
                <div className="regimen-picker__text">
                  <p>
                    {regimen.name}, cyklus {regimen.cycleDays} dní, diagnózy{" "}
                    {regimen.diagnosisRange ?? "bez omezení"}
                  </p>
                  {regimenItems.map((item) => (
                    <p key={item.id}>
                      den {item.dayInCycle}, {item.relativeTime} ({item.phase}):{" "}
                      {medicationText(item)}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>

            <ActionPanel
              caption={regimenItems.length === 0 ? "" : "1 00:00 00:20"}
            >
              <ActionButton
                id="rezim-aktualizovat"
                label="Aktualizovat"
                icon="refresh"
                tone="mint"
                onClick={() => void regimens.refetch()}
              />
              <div className="action-bottom">
                <ActionButton
                  id="rezim-napoveda"
                  fkey="F1"
                  label="Nápověda"
                  icon="help"
                  tone="olive"
                />
                <ActionButton
                  id="rezim-zrusit"
                  label="Zrušit"
                  icon="closeCircle"
                  tone="red"
                  onClick={onClose}
                />
                <ActionButton
                  id="rezim-ok"
                  label="OK"
                  icon="check"
                  tone="green"
                  onClick={confirm}
                />
              </div>
            </ActionPanel>
          </div>
        </div>
      </WindowFrame>
    </div>,
    document.body,
  );
}

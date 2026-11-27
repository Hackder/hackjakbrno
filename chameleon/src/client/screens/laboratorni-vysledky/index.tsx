import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { displayDate, displayDateTime, now } from "../../../shared/clock.ts";
import {
  type LabEvaluation,
  type LabResult,
  type LabSource,
} from "../../../shared/api/lab.ts";
import { api, call } from "../../api.ts";
import { useFaultedAction, useRenderFault } from "../../faults.tsx";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { FilterButtons, Tabs } from "../../kit/controls.tsx";
import { DataGrid, type GridColumn } from "../../kit/DataGrid.tsx";
import { useWindow } from "../../shell/state.tsx";
import "./laboratorni-vysledky.css";

type Mode = "seznamy" | "graf" | "vyvoj";
type Tab = "listy" | "metody";

/** The time-range buttons; each one is a span back from now. */
const ranges = [
  { id: "vse", label: "Vše", span: null },
  { id: "5let", label: "5 let", span: { years: 5 } },
  { id: "2roky", label: "2 roky", span: { years: 2 } },
  { id: "1rok", label: "1 rok", span: { years: 1 } },
  { id: "90dni", label: "90 dní", span: { days: 90 } },
  { id: "30dni", label: "30 dní", span: { days: 30 } },
  { id: "tyden", label: "týden", span: { weeks: 1 } },
  { id: "24hod", label: "24 hod", span: { hours: 24 } },
] as const;
type RangeId = (typeof ranges)[number]["id"];

const evaluationLabels = {
  N: "",
  H: "↑ zvýšená",
  L: "↓ snížená",
  P: "patologická",
} satisfies Record<LabEvaluation, string>;

/** "0,83" */
function czech(value: number | null): string {
  return value === null ? "" : String(value).replace(".", ",");
}

/** "62 - 106" → [62, 106]; null when the range is not two numbers. */
function rangeBounds(range: string | null): readonly [number, number] | null {
  const [low, high] = (range ?? "")
    .split(" - ")
    .map((part) => Number(part.replace(",", ".")));
  return low === undefined || high === undefined || Number.isNaN(low + high)
    ? null
    : [low, high];
}

/** Laboratorní výsledky: the card's lab results by sample or by method, as a list, chart or trend. */
export function Screen() {
  const { window } = useWindow();
  const [mode, setMode] = useState<Mode>("seznamy");
  const [rangeId, setRangeId] = useState<RangeId>("1rok");
  const [from, setFrom] = useState<string | undefined>(() =>
    now().subtract({ years: 1 }).toString({ smallestUnit: "minute" }),
  );
  const [tab, setTab] = useState<Tab>("listy");
  const [source, setSource] = useState<LabSource>("LAB");
  const [laboratory, setLaboratory] = useState("");
  const [sampleId, setSampleId] = useState<number | null>(null);
  const [method, setMethod] = useState<string | null>(null);
  const [resultId, setResultId] = useState<number | null>(null);

  // Data: the card patient's results of the chosen laboratory and time range.
  const query = { source, from };
  const lab = useQuery({
    queryKey: ["lab-results", window.patientId, query],
    queryFn: async () =>
      call(
        api.patients[":id"]["lab-results"].$get({
          param: { id: String(window.patientId) },
          query,
        }),
      ),
    enabled: window.patientId !== null,
  });

  // Derived lists: samples (newest first), methods, the grid rows and the chosen method's series.
  const all = lab.data?.results ?? [];
  const laboratories = [...new Set(all.map((result) => result.profile))];
  const results = all.filter(
    (result) => laboratory === "" || result.profile === laboratory,
  );
  const samples = results.filter(
    (result, index) => results[index - 1]?.sampledAt !== result.sampledAt,
  );
  const methods = results.filter(
    (result) => results.find((r) => r.method === result.method) === result,
  );
  const sample =
    samples.find((result) => result.id === sampleId) ?? samples[0] ?? null;
  const methodRow =
    methods.find((result) => result.method === method) ?? methods[0] ?? null;
  const shownMethod = methodRow?.method ?? null;
  const series = results
    .filter((result) => result.method === shownMethod)
    .toReversed();
  const rows =
    tab === "listy"
      ? results.filter((result) => result.sampledAt === sample?.sampledAt)
      : series.toReversed();
  const selected =
    [...rows, ...series].find((result) => result.id === resultId) ?? null;

  const changeMode = useFaultedAction("zpusob-zobrazeni", (next: Mode) => {
    setMode(next);
    if (next !== "seznamy") {
      setTab("metody");
    }
  });
  const changeRange = useFaultedAction("casovy-rozsah", (next: RangeId) => {
    const span = ranges.find((range) => range.id === next)?.span ?? null;
    setRangeId(next);
    setFrom(
      span === null
        ? undefined
        : now().subtract(span).toString({ smallestUnit: "minute" }),
    );
  });
  const changeSource = useFaultedAction("zdroj-vysledku", (next: LabSource) => {
    setSource(next);
    setLaboratory("");
  });
  const selectSample = useFaultedAction("vybrat-odber", (row: LabResult) => {
    setSampleId(row.id);
    setResultId(null);
  });
  const selectMethod = useFaultedAction("vybrat-metodu", (row: LabResult) => {
    setMethod(row.method);
    setResultId(null);
  });
  const selectResult = useFaultedAction("vybrat-vysledek", (row: LabResult) => {
    setResultId(row.id);
    setMethod(row.method);
  });

  return (
    <div className="lab">
      <div className="lab__controls">
        <div className="lab__caption">Způsob zobrazení a vyhledávání</div>
        <div className="lab__control-row">
          <FilterButtons
            label="Způsob zobrazení"
            value={mode}
            onChange={changeMode}
            options={[
              { id: "seznamy", label: "Seznamy" },
              { id: "graf", label: "Graf" },
              { id: "vyvoj", label: "Vývoj" },
            ]}
          />
          <FilterButtons
            label="Časový rozsah"
            value={rangeId}
            onChange={changeRange}
            options={ranges}
          />
        </div>
      </div>

      <div className="lab__side">
        <Tabs
          label="Výběr výsledků"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "listy", label: "Výsledkové listy" },
            { id: "metody", label: "Metody" },
          ]}
        />
        <label className="lab__label" htmlFor={`lab-${String(window.id)}`}>
          Laboratoř
        </label>
        <div className="lab__picker">
          <select
            id={`lab-${String(window.id)}`}
            value={laboratory}
            onChange={(event) => setLaboratory(event.target.value)}
          >
            <option value="">Všechny</option>
            {laboratories.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <button type="button" aria-label="Nápověda k výběru laboratoře">
            ?
          </button>
        </div>
        <FilterButtons
          label="Zdroj výsledků"
          value={source}
          onChange={changeSource}
          options={[
            { id: "LAB", label: "LAB" },
            { id: "PAT_PREDIKCE", label: "PAT predikce" },
            { id: "PAT_BIOPSIE", label: "PAT biopsie" },
          ]}
        />
        <div className="lab__list">
          {tab === "listy" ? (
            <DataGrid
              key="listy"
              label="Odběry"
              rows={samples}
              selectedId={sample?.id ?? null}
              onSelect={selectSample}
              initialSort={[{ columnId: "odber", direction: "desc" }]}
              columns={[
                {
                  id: "odber",
                  header: "Odběr",
                  width: 300,
                  render: (r) => displayDateTime(r.sampledAt),
                  text: (r) => r.sampledAt,
                },
              ]}
            />
          ) : (
            <DataGrid
              key="metody"
              label="Metody"
              rows={methods}
              selectedId={methodRow?.id ?? null}
              onSelect={selectMethod}
              columns={[
                {
                  id: "metoda",
                  header: "Metoda",
                  width: 300,
                  render: (r) => r.method,
                  text: (r) => r.method,
                },
              ]}
            />
          )}
        </div>
      </div>

      <div className="lab__main">
        <div className="lab__view">
          {mode === "seznamy" ? (
            <DataGrid
              key={tab}
              label="Laboratorní výsledky"
              rows={rows}
              selectedId={resultId}
              onSelect={selectResult}
              rowClass={(r) => `lab__row--${r.evaluation}`}
              initialSort={
                tab === "listy"
                  ? [
                      { columnId: "profil", direction: "asc" },
                      { columnId: "metoda", direction: "asc" },
                    ]
                  : [{ columnId: "datum", direction: "desc" }]
              }
              columns={resultColumns}
            />
          ) : null}
          {mode === "graf" ? (
            <TrendChart method={shownMethod} series={series} />
          ) : null}
          {mode === "vyvoj" ? (
            <DataGrid
              label={`Vývoj ${shownMethod ?? ""}`}
              rows={series.toReversed()}
              selectedId={resultId}
              onSelect={selectResult}
              rowClass={(r) => `lab__row--${r.evaluation}`}
              columns={trendColumns(series)}
            />
          ) : null}
        </div>
        <div className="lab__detail" aria-label="Detail výsledku">
          {selected === null ? null : (
            <>
              <div className="lab__detail-title">
                {selected.method} ({selected.profile})
              </div>
              <div>
                Výsledek:{" "}
                <strong>
                  {selected.valueText ?? czech(selected.valueNumber)}{" "}
                  {selected.unit}
                </strong>
                {selected.range === null ? "" : `, meze ${selected.range}`}
                {selected.evaluation === "N"
                  ? ", v normě"
                  : `, ${evaluationLabels[selected.evaluation]}`}
              </div>
              <div>
                Odběr {displayDateTime(selected.sampledAt)}, výsledek z
                laboratoře {displayDateTime(selected.labDate)}
                {selected.productId === null
                  ? ""
                  : `, ProductID ${selected.productId}`}
              </div>
              {selected.note === null ? null : (
                <div>Poznámka: {selected.note}</div>
              )}
            </>
          )}
        </div>
      </div>

      <ActionPanel caption="Ovládání a funkce">
        <ActionButton
          id="zobrazit"
          fkey="F6"
          label="Zobrazit"
          icon="eye"
          tone="lavender"
          onClick={() => {
            if (selected !== null) {
              changeMode("graf");
            }
          }}
        />
        <ActionButton
          id="aktualizovat"
          label="Aktualizovat"
          icon="refresh"
          tone="mint"
          onClick={() => void lab.refetch()}
        />
        <div className="action-gap" />
        <ActionButton id="tisk" label="Tisk" icon="printer" tone="lavender" />
        <ActionButton
          id="historie"
          label="Historie"
          icon="history"
          tone="lavender"
          onClick={() => changeMode("vyvoj")}
        />
        <div className="action-bottom">
          <ActionButton
            id="napoveda"
            fkey="F1"
            label="Nápověda"
            icon="help"
            tone="yellow"
          />
        </div>
      </ActionPanel>
    </div>
  );
}

const resultColumns: readonly GridColumn<LabResult>[] = [
  {
    id: "metoda",
    header: "Metoda",
    width: 106,
    render: (r) => r.method,
    text: (r) => r.method,
  },
  {
    id: "profil",
    header: "Profil",
    width: 106,
    render: (r) => r.profile,
    text: (r) => r.profile,
  },
  {
    id: "datum",
    header: "Datum lab.",
    width: 100,
    render: (r) => displayDate(r.labDate),
    text: (r) => r.labDate,
  },
  {
    id: "jednotky",
    header: "Jednotky",
    width: 77,
    render: (r) => r.unit,
    text: (r) => r.unit ?? "",
  },
  {
    id: "text",
    header: "Výsledek text",
    width: 107,
    render: (r) => r.valueText,
    text: (r) => r.valueText ?? "",
  },
  {
    id: "cislo",
    header: "Výsledek čís.",
    width: 107,
    render: (r) => <span className="lab__value">{czech(r.valueNumber)}</span>,
    text: (r) => czech(r.valueNumber),
  },
  {
    id: "meze",
    header: "Meze",
    width: 96,
    render: (r) => r.range,
    text: (r) => r.range ?? "",
  },
  {
    id: "poznamka",
    header: "Poznámka 1",
    width: 88,
    render: (r) => r.note,
    text: (r) => r.note ?? "",
  },
  {
    id: "hodnoceni",
    header: "Hodnocení",
    width: 88,
    render: (r) => evaluationLabels[r.evaluation],
    text: (r) => r.evaluation,
  },
  {
    id: "product",
    header: "ProductID",
    width: 84,
    render: (r) => r.productId,
    text: (r) => r.productId ?? "",
  },
];

/** Vývoj: one row per sample with a bar scaled to the series' largest value. */
function trendColumns(
  series: readonly LabResult[],
): readonly GridColumn<LabResult>[] {
  const max = Math.max(...series.map((r) => r.valueNumber ?? 0), 0);
  return [
    {
      id: "odber",
      header: "Odběr",
      width: 140,
      render: (r) => displayDateTime(r.sampledAt),
    },
    { id: "metoda", header: "Metoda", width: 120, render: (r) => r.method },
    {
      id: "cislo",
      header: "Výsledek čís.",
      width: 107,
      render: (r) => <span className="lab__value">{czech(r.valueNumber)}</span>,
    },
    { id: "jednotky", header: "Jednotky", width: 77, render: (r) => r.unit },
    { id: "meze", header: "Meze", width: 90, render: (r) => r.range },
    {
      id: "hodnoceni",
      header: "Hodnocení",
      width: 106,
      render: (r) => evaluationLabels[r.evaluation],
    },
    {
      id: "vyvoj",
      header: "Vývoj",
      width: 300,
      render: (r) => (
        <span
          className="lab__bar"
          style={{
            width: `${String(max === 0 ? 0 : ((r.valueNumber ?? 0) / max) * 100)}%`,
          }}
        />
      ),
    },
  ];
}

/** Graf: the method's values over time as SVG, the reference range shaded, out-of-range points red. */
function TrendChart({
  method,
  series,
}: {
  method: string | null;
  series: readonly LabResult[];
}) {
  useRenderFault("graf");
  const points = series.filter((r) => r.valueNumber !== null);
  const first = points[0];
  if (first === undefined) {
    return <div className="lab__empty">Pro zvolenou metodu nejsou data.</div>;
  }
  // Scales: time on x, value on y (covering the range too).
  const width = 940;
  const height = 440;
  const left = 60;
  const right = 20;
  const top = 40;
  const bottom = 50;
  const bounds = rangeBounds(first.range);
  const values = points.map((r) => r.valueNumber ?? 0);
  const yMax = Math.max(...values, bounds?.[1] ?? 0) * 1.1;
  const yMin = Math.min(0, ...values);
  const times = points.map(
    (r) =>
      Temporal.PlainDateTime.from(r.sampledAt).toZonedDateTime("UTC")
        .epochMilliseconds,
  );
  const tMin = Math.min(...times);
  const tSpan = Math.max(Math.max(...times) - tMin, 1);
  function x(index: number): number {
    return (
      left + (((times[index] ?? tMin) - tMin) / tSpan) * (width - left - right)
    );
  }
  function y(value: number): number {
    return top + (1 - (value - yMin) / (yMax - yMin)) * (height - top - bottom);
  }
  const ticks = [0, 1, 2, 3, 4].map((i) => yMin + ((yMax - yMin) * i) / 4);
  const labelEvery = Math.ceil(points.length / 10);
  return (
    <figure className="lab__chart" aria-label={`Graf ${method ?? ""}`}>
      <svg viewBox={`0 0 ${String(width)} ${String(height)}`}>
        <text x={left} y={24} className="lab__chart-title">
          {method} {first.unit === null ? "" : `[${first.unit}]`}
          {first.range === null ? "" : `, meze ${first.range}`}
        </text>
        {bounds === null ? null : (
          <rect
            className="lab__chart-band"
            x={left}
            width={width - left - right}
            y={y(bounds[1])}
            height={y(bounds[0]) - y(bounds[1])}
          />
        )}
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              className="lab__chart-grid"
              x1={left}
              x2={width - right}
              y1={y(tick)}
              y2={y(tick)}
            />
            <text x={left - 6} y={y(tick) + 4} textAnchor="end">
              {czech(Number(tick.toFixed(tick < 10 ? 2 : 0)))}
            </text>
          </g>
        ))}
        <polyline
          className="lab__chart-line"
          points={points
            .map((r, i) => `${String(x(i))},${String(y(r.valueNumber ?? 0))}`)
            .join(" ")}
        />
        {points.map((r, i) => (
          <g key={r.id}>
            <circle
              className={`lab__chart-point lab__chart-point--${r.evaluation}`}
              cx={x(i)}
              cy={y(r.valueNumber ?? 0)}
              r={4}
            >
              <title>
                {displayDateTime(r.sampledAt)}: {czech(r.valueNumber)}
              </title>
            </circle>
            {i % labelEvery === 0 ? (
              <text x={x(i)} y={height - bottom + 18} textAnchor="middle">
                {displayDate(r.sampledAt)}
              </text>
            ) : null}
          </g>
        ))}
      </svg>
    </figure>
  );
}

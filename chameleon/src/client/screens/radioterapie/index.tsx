import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  ageInYears,
  displayDate,
  displayDateTime,
  today,
} from "../../../shared/clock.ts";
import { patientName } from "../../../shared/api/patients.ts";
import {
  requestSections,
  type RtPatient,
  type RtRequest,
  type RtSeries,
} from "../../../shared/api/radiotherapy.ts";
import { api, call, queryClient } from "../../api.ts";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { FilterButtons, Tabs } from "../../kit/controls.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { Modal } from "../../kit/Modal.tsx";
import { useFaultedAction } from "../../faults.tsx";
import { type IconName } from "../../shell/icons.tsx";
import { useShell, useWindow, useWindowTitle } from "../../shell/state.tsx";
import { type RtTab, RtFields, RtPreview, useOpenRtCard } from "./rt.tsx";
import "./radioterapie.css";

type ListTab = "aktivni" | "ukoncene" | "cekajici" | "vyrizene";

/** One grid row: a request (two request tabs) or a series (two series tabs). */
type Row =
  | { id: number; patient: RtPatient; request: RtRequest; series: null }
  | {
      id: number;
      patient: RtPatient;
      request: RtSeries["request"];
      series: RtSeries;
    };

function age(patient: RtPatient): string {
  return `${String(ageInYears(Temporal.PlainDate.from(patient.birthDate), today()))} let`;
}

function patientLine(patient: RtPatient): string {
  return `${patientName(patient)} ${patient.birthNumber} ${age(patient)}`;
}

/** Radioterapie a požadavky: running/finished series and requests waiting for the RT ambulance. */
export function Screen() {
  const shell = useShell();
  const { window } = useWindow();
  const openCard = useOpenRtCard();
  const [tab, setTab] = useState<ListTab>("aktivni");
  const [waiting, setWaiting] = useState<"0" | "1">("0");
  const [filter, setFilter] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showRequest, setShowRequest] = useState(false);

  // Data: the tab's list, plus active series (the module buttons open the patient's one).
  const isRequestTab = tab === "cekajici" || tab === "vyrizene";
  const requests = useQuery({
    queryKey: ["rt", "requests", tab, waiting],
    queryFn: async () =>
      call(
        api.rt.requests.$get({
          query: { state: tab === "cekajici" ? "pending" : "done", waiting },
        }),
      ),
    enabled: isRequestTab,
  });
  const series = useQuery({
    queryKey: [
      "rt",
      "series",
      tab === "ukoncene" ? "closed" : "active",
      waiting,
    ],
    queryFn: async () =>
      call(
        api.rt.series.$get({
          query: { state: tab === "ukoncene" ? "closed" : "active", waiting },
        }),
      ),
    enabled: !isRequestTab,
  });
  const activeSeries = useQuery({
    queryKey: ["rt", "series", "active", "0"],
    queryFn: async () =>
      call(api.rt.series.$get({ query: { state: "active", waiting: "0" } })),
  });
  const startSeries = useMutation({
    mutationFn: async (requestId: number) =>
      call(
        api.rt.requests[":id"].series.$post({
          param: { id: String(requestId) },
        }),
      ),
    onSuccess: ({ series: created }) => openCard(created.id, "konzilia"),
    onSettled: async () => queryClient.invalidateQueries({ queryKey: ["rt"] }),
  });

  const allRows: Row[] = isRequestTab
    ? (requests.data?.requests ?? []).map((request) => ({
        id: request.id,
        patient: request.patient,
        request,
        series: null,
      }))
    : (series.data?.series ?? []).map((item) => ({
        id: item.id,
        patient: item.patient,
        request: item.request,
        series: item,
      }));
  const needle = filter.trim().toLowerCase();
  const rows = allRows.filter((row) =>
    `${patientName(row.patient)} ${row.patient.birthNumber}`
      .toLowerCase()
      .includes(needle),
  );
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const patientSeries =
    selected?.series ??
    activeSeries.data?.series.find(
      (item) => item.patient.id === selected?.patient.id,
    ) ??
    null;
  useWindowTitle(selected === null ? "" : patientLine(selected.patient));

  const show = useFaultedAction("zobrazit-zaznam", (row: Row) => {
    if (row.series === null) {
      setShowRequest(true);
    } else {
      openCard(row.series.id, "konzilia");
    }
  });
  function moduleButton(id: string, label: string, icon: IconName, to: RtTab) {
    return (
      <ActionButton
        id={id}
        label={label}
        icon={icon}
        tone="lavender"
        disabled={patientSeries === null}
        onClick={() => {
          if (patientSeries !== null) {
            openCard(patientSeries.id, to);
          }
        }}
      />
    );
  }

  return (
    <div className="rt-list">
      <div className="rt-list__top">
        <Tabs
          label="Radioterapie"
          value={tab}
          onChange={(next) => {
            setTab(next);
            setSelectedId(null);
          }}
          tabs={[
            { id: "aktivni", label: "Aktivní radioterapie" },
            { id: "ukoncene", label: "Ukončené radioterapie" },
            { id: "cekajici", label: "Žádosti čekající na vyřízení" },
            { id: "vyrizene", label: "Vyřízené žádosti" },
          ]}
        />
        <label className="rt-list__filter">
          Filtr pro vyhledání pacientů:
          <span>
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            <FilterButtons
              label="Pacienti"
              value={waiting}
              onChange={setWaiting}
              options={[
                { id: "0", label: "Všichni pacienti" },
                { id: "1", label: "V čekárně" },
              ]}
            />
          </span>
        </label>
      </div>
      <DataGrid
        label="Radioterapie a požadavky"
        rows={rows}
        selectedId={selectedId}
        onSelect={(row) => {
          setSelectedId(row.id);
          shell.setPatient(window.id, row.patient.id);
        }}
        onActivate={show}
        columns={[
          {
            id: "pacient",
            header: "Pacient",
            width: 160,
            render: (row) => patientName(row.patient),
            text: (row) => patientName(row.patient),
          },
          {
            id: "rc",
            header: "Rodné číslo",
            width: 90,
            render: (row) => row.patient.birthNumber,
            text: (row) => row.patient.birthNumber,
          },
          {
            id: "vek",
            header: "Věk",
            width: 50,
            render: (row) => age(row.patient),
            text: (row) => age(row.patient),
          },
          {
            id: "narozeni",
            header: "Datum narození",
            width: 96,
            render: (row) => displayDate(row.patient.birthDate),
            text: (row) => row.patient.birthDate,
          },
          {
            id: "adresa",
            header: "Adresa",
            width: 110,
            render: (row) => row.patient.city,
            text: (row) => row.patient.city ?? "",
          },
          {
            id: "hospitalizace",
            header: "Hospitalizace",
            width: 90,
            render: () => "",
          },
        ]}
      />
      <div className="rt-list__detail" aria-label="Detail">
        {selected === null ? null : <RequestText row={selected} />}
      </div>
      <ActionPanel
        caption={
          selected === null
            ? "Pacient"
            : `Pacient ${patientLine(selected.patient)}`
        }
      >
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
          disabled={selected === null}
          onClick={() => shell.openScreen("zadanka-rt", selected?.patient.id)}
        />
        <ActionButton
          id="zobrazit"
          fkey="F6"
          label="Zobrazit"
          icon="eye"
          tone="lavender"
          disabled={selected === null}
          onClick={() => {
            if (selected !== null) {
              show(selected);
            }
          }}
        />
        <ActionButton
          id="smazat"
          fkey="F5"
          label="Smazat"
          icon="trash"
          tone="red"
          disabled
        />
        <ActionButton
          id="aktualizovat"
          label="Aktualizovat"
          icon="refresh"
          tone="mint"
          onClick={() =>
            void queryClient.invalidateQueries({ queryKey: ["rt"] })
          }
        />
        <div className="action-gap" />
        <ActionButton
          id="nova-radioterapie"
          label="Nová radioterapie"
          icon="plus"
          tone="green"
          disabled={
            selected === null ||
            selected.request.state !== "pending" ||
            startSeries.isPending
          }
          onClick={() => {
            if (selected !== null) {
              startSeries.mutate(selected.request.id);
            }
          }}
        />
        <ActionButton
          id="kompletni-dokumentace"
          label="Kompletní dokumentace"
          icon="list"
          tone="lavender"
          disabled={selected === null}
          onClick={() =>
            shell.openScreen("kompletni-dokumentace", selected?.patient.id)
          }
        />
        {moduleButton("konsilium", "Konsílium", groupIcon, "konzilia")}
        {moduleButton(
          "lekarske-zpravy",
          "Lékařské zprávy",
          reportIcon,
          "zpravy",
        )}
        {moduleButton(
          "prubezne-kontroly",
          "Průběžné kontroly",
          controlIcon,
          "kontroly",
        )}
        {moduleButton("simulace", "Simulace", simulationIcon, "simulace")}
        {moduleButton(
          "lokalizace",
          "Lokalizace a plánování",
          targetIcon,
          "lokalizace",
        )}
        {moduleButton("ukonceni", "Ukončení", stopIcon, "ukonceni")}
      </ActionPanel>

      {showRequest && selected !== null ? (
        <Modal
          title={`Žádanka RT | ${patientName(selected.patient)} | ${displayDateTime(selected.request.createdAt)}`}
          onClose={() => setShowRequest(false)}
          className="modal--small rt-list__request"
        >
          <RtFields
            sections={requestSections}
            data={selected.request.data}
            onChange={() => undefined}
            readOnly
          />
        </Modal>
      ) : null}
    </div>
  );
}

const groupIcon =
  "M8 8a3 3 0 1 0 0-.1M16 8a3 3 0 1 0 0-.1M2 20c0-3 3-5 6-5s6 2 6 5M12 16c1-1 2.5-1 4-1 3 0 6 2 6 5";
const reportIcon = "M5 3h10l4 4v14H5zM9 11h6M9 15h6M12 7v.1";
const controlIcon = "M12 3a9 9 0 1 0 9 9M12 3v9l6-6M15 3h6v6";
const simulationIcon =
  "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 9a2 2 0 1 0 0 .1M8 17c.5-2 2-3 4-3s3.5 1 4 3";
const targetIcon =
  "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 1v4M12 19v4M1 12h4M19 12h4";
const stopIcon = "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8";

/** The detail pane: the series dates, then the request as written. */
function RequestText({ row }: { row: Row }) {
  return (
    <div className="rt-list__text">
      {row.series === null ? null : (
        <p>
          Radioterapie: série <b>{row.series.number}</b>, zahájena{" "}
          <b>{displayDateTime(row.series.startedAt)}</b>
          {row.series.closedAt === null
            ? ""
            : `, ukončena ${displayDateTime(row.series.closedAt)}`}
        </p>
      )}
      <RtPreview
        title="Radioterapie"
        sections={requestSections}
        entry={row.request}
      />
    </div>
  );
}

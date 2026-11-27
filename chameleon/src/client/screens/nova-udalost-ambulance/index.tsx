import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import {
  displayDate,
  displayDateTime,
  formatTime,
  now,
} from "../../../shared/clock.ts";
import { staffName } from "../../../shared/api/common.ts";
import {
  diagnoses,
  type DocumentStatus,
  type RecordType,
} from "../../../shared/api/documents.ts";
import { api, call, queryClient } from "../../api.ts";
import { useFaultedAction } from "../../faults.tsx";
import { ActionButton } from "../../kit/ActionPanel.tsx";
import { Tabs } from "../../kit/controls.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { Modal } from "../../kit/Modal.tsx";
import { Icon } from "../../shell/icons.tsx";
import { useShell, useWindow } from "../../shell/state.tsx";
import { useDocuments, useRecordTypes } from "../kompletni-dokumentace/data.ts";
import "./nova-udalost-ambulance.css";

const listIcon = "M4 6h16M4 10h16M4 14h16M4 18h16";
const saveIcon = "M4 4h13l3 3v13H4zM8 4v5h8V4M8 14h8v6H8z";
const checkCircleIcon =
  "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM7 12l3.5 3.5L17 9";
const clipIcon =
  "M16 6v10a4 4 0 0 1-8 0V5a2.5 2.5 0 0 1 5 0v10a1 1 0 0 1-2 0V7";

/** Rows of the Dokumentace 2 summary: which record types each one counts. */
const summaryGroups: readonly {
  id: number;
  name: string;
  match: (type: RecordType) => boolean;
}[] = [
  { id: 1, name: "Ambulantní zprávy", match: (t) => t.name === "Ambulance" },
  { id: 2, name: "Dokumentace 3", match: (t) => t.category === "Evidence" },
  {
    id: 3,
    name: "Laboratorní výsledky",
    match: (t) => t.name === "Laboratorní výsledky",
  },
  {
    id: 4,
    name: "Patologické a prediktivní výsledky",
    match: (t) => t.name === "Bioptická",
  },
  { id: 5, name: "Radiologie", match: (t) => t.category === "RDG" },
  { id: 6, name: "Radioterapie", match: (t) => t.category === "RT" },
  { id: 7, name: "Operace", match: (t) => t.name === "Operační protokol" },
  { id: 8, name: "Dispenzarizace", match: (t) => t.name === "Dispenzarizace" },
];

/** Šablony textů: double-click appends the text to vyšetření. */
const templates = [
  {
    id: 1,
    name: "Kontrola - bez obtíží",
    text: "Klinicky stabilní, bez obtíží.",
  },
  { id: 2, name: "Laboratoř", text: "lab" },
  { id: 3, name: "CHT dle plánu", text: "Pokračovat v CHT dle plánu." },
  {
    id: 4,
    name: "Kontrola za 3 týdny",
    text: "Kontrola za 3 týdny s odběrem KO + biochemie.",
  },
] as const;

type Tab = "dokumentace" | "sablony" | "prilohy" | "dokumentace2";
type Field = "examination" | "conclusion";

/** Nová událost Ambulance: writes a new ambulatory report into the patient's documentation. */
export function Screen() {
  const shell = useShell();
  const { patient } = useWindow();
  const [codes, setCodes] = useState(["", "", "", "", ""]);
  const [texts, setTexts] = useState({ examination: "", conclusion: "" });
  const [tab, setTab] = useState<Tab>("dokumentace2");
  const [picker, setPicker] = useState<number | null>(null);
  const [editor, setEditor] = useState<Field | null>(null);
  const [startedAt] = useState(() => formatTime(now().toPlainTime()));
  const [summaryId, setSummaryId] = useState(1);
  const [docId, setDocId] = useState<number | null>(null);

  // Data: the patient's documents for the right side; saving creates one and returns to the list.
  const documents = useDocuments(patient?.id ?? null);
  const all = documents.data?.documents ?? [];
  const recordTypes = useRecordTypes().data?.recordTypes ?? [];
  const save = useMutation({
    mutationFn: async (status: DocumentStatus) =>
      call(
        api.patients[":id"].documents.$post({
          param: { id: String(patient?.id) },
          json: {
            diagnoses: codes.map((code) => code.trim()).filter((c) => c !== ""),
            examination: texts.examination,
            conclusion: texts.conclusion,
            status,
          },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["documents"] });
      shell.openScreen("kompletni-dokumentace", patient?.id);
    },
  });

  const summary = summaryGroups.map((group) => {
    const typeIds = new Set(
      recordTypes.filter((t) => group.match(t)).map((t) => t.id),
    );
    const matching = all.filter((d) => typeIds.has(d.recordTypeId));
    return { ...group, count: matching.length, last: matching[0] ?? null };
  });

  // Double-click on a document or a template appends its text to vyšetření.
  const insert = useFaultedAction("vlozit-text", (text: string) =>
    setTexts({
      ...texts,
      examination:
        texts.examination === "" ? text : `${texts.examination}\n${text}`,
    }),
  );
  const pickDiagnosis = useFaultedAction(
    "vybrat-diagnozu",
    (index: number, code: string) => {
      setCodes(codes.with(index, code));
      setPicker(null);
    },
  );

  return (
    <div className="nu">
      <form
        className="nu__form"
        aria-label="Nová událost"
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="nu__scroll">
          <div className="nu__diagnoses">
            {codes.map((code, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- the five fixed DG fields
              <label key={index} className="nu__dg">
                {index === 0 ? "Hlavní DG" : `DG ${String(index + 1)}`}
                <span>
                  <input
                    value={code}
                    onChange={(event) =>
                      setCodes(
                        codes.with(index, event.target.value.toUpperCase()),
                      )
                    }
                  />
                  <button
                    type="button"
                    aria-label="Výběr diagnózy"
                    onClick={() => setPicker(index)}
                  >
                    ?
                  </button>
                </span>
              </label>
            ))}
          </div>
          {(["examination", "conclusion"] as const).map((field) => (
            <div className="nu__text" key={field}>
              <div className="nu__text-head">
                <span>
                  {field === "examination" ? "vyšetření" : "závěr"} (uloženo
                  0/0)
                </span>
                <button type="button" onClick={() => setEditor(field)}>
                  Editor
                </button>
              </div>
              <textarea
                aria-label={field === "examination" ? "vyšetření" : "závěr"}
                value={texts[field]}
                onChange={(event) =>
                  setTexts({ ...texts, [field]: event.target.value })
                }
              />
            </div>
          ))}
        </div>
        <div className="nu__status">
          {startedAt}
          <span>x</span>
        </div>
      </form>

      <section className="nu__side" aria-label="Dokumentace pacienta">
        <Tabs
          label="Dokumentace pacienta"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "dokumentace", label: "Dokumentace" },
            { id: "sablony", label: "Šablony textů" },
            { id: "prilohy", label: "Přílohy (0)" },
            { id: "dokumentace2", label: "Dokumentace 2" },
          ]}
        />
        <div className="nu__panel">
          {tab === "dokumentace2" ? (
            <>
              <div className="nu__panel-head">
                <Icon
                  name="M8 20V5M4 9l4-4 4 4M16 20V5M12 9l4-4 4 4"
                  size={18}
                />
                <Icon name="M12 20V5M8 9l4-4 4 4" size={18} />
                Výběr typu
              </div>
              <DataGrid
                label="Souhrn dokumentace"
                rows={summary}
                selectedId={summaryId}
                onSelect={(row) => setSummaryId(row.id)}
                rowClass={(row) => `nu-group--${String(row.id)}`}
                columns={[
                  {
                    id: "nazev",
                    header: "Název",
                    width: 440,
                    render: (row) => row.name,
                    text: (row) => row.name,
                  },
                  {
                    id: "pocet",
                    header: "Počet",
                    width: 132,
                    render: (row) => row.count,
                    text: (row) => String(row.count).padStart(4, "0"),
                  },
                  {
                    id: "posledni",
                    header: "Poslední",
                    width: 160,
                    render: (row) => displayDate(row.last?.createdAt ?? null),
                    text: (row) => row.last?.createdAt ?? "",
                  },
                ]}
              />
            </>
          ) : null}
          {tab === "dokumentace" ? (
            <DataGrid
              label="Dokumentace"
              rows={all}
              selectedId={docId}
              onSelect={(d) => setDocId(d.id)}
              onActivate={(d) => insert(d.body)}
              columns={[
                {
                  id: "datum",
                  header: "Datum",
                  width: 130,
                  render: (d) => displayDateTime(d.createdAt),
                  text: (d) => d.createdAt,
                },
                {
                  id: "zaznam",
                  header: "Záznam",
                  width: 300,
                  render: (d) => d.title,
                  text: (d) => d.title,
                },
                {
                  id: "zapsal",
                  header: "Zapsal(a)",
                  width: 200,
                  render: (d) => staffName(d.author),
                  text: (d) => staffName(d.author),
                },
              ]}
            />
          ) : null}
          {tab === "sablony" ? (
            <DataGrid
              label="Šablony textů"
              rows={templates}
              selectedId={null}
              onSelect={() => undefined}
              onActivate={(template) => insert(template.text)}
              columns={[
                {
                  id: "nazev",
                  header: "Název šablony",
                  width: 240,
                  render: (t) => t.name,
                  text: (t) => t.name,
                },
                {
                  id: "text",
                  header: "Text",
                  width: 400,
                  render: (t) => t.text,
                },
              ]}
            />
          ) : null}
          {tab === "prilohy" ? (
            <p className="nu__empty">Událost nemá žádné přílohy.</p>
          ) : null}
        </div>
      </section>

      <div className="nu__icons" role="toolbar" aria-label="Akce události">
        <ActionButton
          iconOnly
          id="aktualizovat"
          label="Aktualizovat"
          icon="refresh"
          tone="lavender"
          onClick={() => void documents.refetch()}
        />
        <ActionButton
          iconOnly
          id="dokumentace"
          label="Dokumentace"
          icon={listIcon}
          tone="lavender"
          onClick={() => setTab("dokumentace")}
        />
        <ActionButton
          iconOnly
          id="nahled"
          label="Náhled dokumentace"
          icon="eye"
          tone="lavender"
          onClick={() => setTab("dokumentace2")}
        />
        <div className="nu__icons-gap" />
        <ActionButton
          iconOnly
          id="tisk"
          label="Tisk"
          icon="printer"
          tone="lavender"
          onClick={() => undefined}
        />
        <ActionButton
          iconOnly
          id="ulozit"
          label="Uložit"
          icon="check"
          tone="green"
          disabled={save.isPending}
          onClick={() => save.mutate("nepodepsany")}
        />
        <ActionButton
          iconOnly
          id="ulozit-rozepsane"
          label="Uložit rozepsané"
          icon={saveIcon}
          tone="lavender"
          disabled={save.isPending}
          onClick={() => save.mutate("rozepsany")}
        />
        <ActionButton
          iconOnly
          id="ulozit-podepsat"
          label="Uložit a podepsat"
          icon={checkCircleIcon}
          tone="green"
          disabled={save.isPending}
          onClick={() => save.mutate("podepsany")}
        />
        <ActionButton
          iconOnly
          id="uctovani"
          label="Účtování"
          icon="cash"
          tone="yellow"
          onClick={() => undefined}
        />
        <ActionButton
          iconOnly
          id="prilohy"
          label="Přílohy"
          icon={clipIcon}
          tone="lavender"
          onClick={() => setTab("prilohy")}
        />
        <ActionButton
          iconOnly
          id="pristroje"
          label="Přístroje"
          icon="tools"
          tone="olive"
          onClick={() => undefined}
        />
        <ActionButton
          iconOnly
          id="zrusit"
          label="Zrušit"
          icon="closeCircle"
          tone="red"
          onClick={() => shell.openScreen("kompletni-dokumentace", patient?.id)}
        />
      </div>

      {picker === null ? null : (
        <Modal
          title="Výběr diagnózy"
          onClose={() => setPicker(null)}
          className="modal--small nu__picker"
        >
          <DataGrid
            label="Diagnózy"
            rows={diagnoses.map(([code, name], index) => ({
              id: index + 1,
              code,
              name,
            }))}
            selectedId={null}
            onSelect={(row) => pickDiagnosis(picker, row.code)}
            columns={[
              {
                id: "kod",
                header: "Kód",
                width: 80,
                render: (row) => row.code,
                text: (row) => row.code,
              },
              {
                id: "nazev",
                header: "Název",
                width: 400,
                render: (row) => row.name,
                text: (row) => row.name,
              },
            ]}
          />
        </Modal>
      )}
      {editor === null ? null : (
        <Modal
          title={`Editor | ${editor === "examination" ? "vyšetření" : "závěr"}`}
          onClose={() => setEditor(null)}
          className="nu__editor"
        >
          <textarea
            aria-label="Editor textu"
            value={texts[editor]}
            onChange={(event) =>
              setTexts({ ...texts, [editor]: event.target.value })
            }
          />
        </Modal>
      )}
    </div>
  );
}

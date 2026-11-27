import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { displayDateTime } from "../../../shared/clock.ts";
import { staffName, type StaffRef } from "../../../shared/api/common.ts";
import {
  type DocumentDetail,
  type DocumentStatus,
} from "../../../shared/api/documents.ts";
import { api, call, queryClient } from "../../api.ts";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { FilterButtons, Tabs } from "../../kit/controls.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { DialogButtons, Modal } from "../../kit/Modal.tsx";
import { useFaultedAction, useRenderFault } from "../../faults.tsx";
import { Icon } from "../../shell/icons.tsx";
import { useSession, useShell, useWindow } from "../../shell/state.tsx";
import { useDocuments, useRecordTypes } from "./data.ts";
import "./kompletni-dokumentace.css";

const shieldIcon = "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z";
const personIcon =
  "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c1-4 4-6 8-6s7 2 8 6";
const textIcon = "M5 3h14v18H5zM8 8h8M8 12h8M8 16h5";
const circleIcon = "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z";
const boxIcon = "M3 5h18v14H3zM7 9h10v6H7z";

type TypeTab = "vse" | "ambul" | "hospit" | "lekar" | "vyber";
type TypeFilter = "vsechny" | "vyuzite" | "oddeleni";
type DocTab =
  | DocumentStatus
  | "vsechny"
  | "vlastni"
  | "jednorazove"
  | "kontinualni"
  | "nevyuctovane";

const categories = [
  "Události",
  "Hodnocení",
  "Stav",
  "Instrukce",
  "Evidence",
  "Žádanky",
  "RT",
  "RDG",
] as const;

const statusAbbreviations = {
  rozepsany: "Ro",
  nepodepsany: "Ne",
  podepsany: "Po",
} satisfies Record<DocumentStatus, string>;

type Change =
  | { kind: "edit"; id: number; body: string }
  | { kind: "delete"; id: number };

/** Kompletní dokumentace: the patient's records by type, their list and the selected one's text. */
export function Screen() {
  const shell = useShell();
  const { patient } = useWindow();
  const session = useSession();
  const myId = session?.user?.doctor?.id ?? null;
  const [typeTab, setTypeTab] = useState<TypeTab>("ambul");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("vsechny");
  const [category, setCategory] = useState<string | null>(null);
  const [checkedTypes, setCheckedTypes] = useState<ReadonlySet<number>>(
    new Set<number>(),
  );
  const [typeId, setTypeId] = useState(0);
  const [docTab, setDocTab] = useState<DocTab>("vsechny");
  const [docId, setDocId] = useState<number | null>(null);
  const [checkedDocs, setCheckedDocs] = useState<ReadonlySet<number>>(
    new Set<number>(),
  );
  const [showTypes, setShowTypes] = useState(true);
  const [showPreview, setShowPreview] = useState(true);
  const [dialog, setDialog] = useState<"edit" | "delete" | "view" | null>(null);

  // Data: record types, the patient's documents, one mutation for F3/F5.
  const recordTypes = useRecordTypes().data?.recordTypes ?? [];
  const documents = useDocuments(patient?.id ?? null);
  const all = documents.data?.documents ?? [];
  const change = useMutation({
    mutationFn: async (input: Change) => {
      const param = { id: String(patient?.id), documentId: String(input.id) };
      const route = api.patients[":id"].documents[":documentId"];
      switch (input.kind) {
        case "edit": {
          return call(route.$patch({ param, json: { body: input.body } }));
        }
        case "delete": {
          return call(route.$delete({ param }));
        }
      }
    },
    onSuccess: () => setDialog(null),
    onSettled: async () =>
      queryClient.invalidateQueries({ queryKey: ["documents"] }),
  });

  // Left list: types of the tab, narrowed by the bottom filters, with counts.
  const types = recordTypes
    .map((type) => {
      const ofType = all.filter((d) => d.recordTypeId === type.id);
      return {
        ...type,
        count: ofType.length,
        mine: ofType.some((d) => d.author.id === myId),
        onDepartment: ofType.some(
          (d) => d.departmentCode === session?.department?.code,
        ),
      };
    })
    .filter((type) => {
      const inTab = {
        vse: true,
        ambul: type.group !== "hospit",
        hospit: type.group !== "ambul",
        lekar: type.mine,
        vyber: checkedTypes.has(type.id),
      }[typeTab];
      const inFilter = {
        vsechny: true,
        vyuzite: type.count > 0,
        oddeleni: type.onDepartment,
      }[typeFilter];
      return inTab && inFilter && (category ?? type.category) === type.category;
    });
  // A chosen type hidden by the tab/filters falls back to "Vše".
  const shownTypeId = types.some((type) => type.id === typeId) ? typeId : 0;
  const typeIds =
    shownTypeId === 0 ? types.map((type) => type.id) : [shownTypeId];

  // Middle grid: documents of the chosen type(s) and tab.
  const shown = all.filter((d) => {
    const inTab = {
      vsechny: true,
      rozepsany: d.status === "rozepsany",
      nepodepsany: d.status === "nepodepsany",
      podepsany: d.status === "podepsany",
      vlastni: d.author.id === myId,
      jednorazove: !d.continuous,
      kontinualni: d.continuous,
      nevyuctovane: !d.billed,
    }[docTab];
    return inTab && typeIds.includes(d.recordTypeId);
  });
  const selected = shown.find((d) => d.id === docId) ?? shown[0] ?? null;
  const view = useFaultedAction("zobrazit-zaznam", () => setDialog("view"));

  function toggle(set: ReadonlySet<number>, id: number): Set<number> {
    const next = new Set(set);
    if (!next.delete(id)) {
      next.add(id);
    }
    return next;
  }

  return (
    <div className={showTypes ? "kd" : "kd kd--no-types"}>
      <style>
        {recordTypes
          .map(
            (type) =>
              `.kd tr.kd-type--${String(type.id)}:not([aria-selected="true"]) { background: ${type.color}; }`,
          )
          .join("\n")}
      </style>
      {showTypes ? (
        <section className="kd__types" aria-label="Typy záznamů">
          <Tabs
            label="Skupina typů záznamů"
            value={typeTab}
            onChange={setTypeTab}
            tabs={[
              { id: "vse", label: "Vše" },
              { id: "ambul", label: "Ambul." },
              { id: "hospit", label: "Hospit." },
              { id: "lekar", label: "Lékař" },
              { id: "vyber", label: `Výběr (${String(checkedTypes.size)})` },
            ]}
          />
          <DataGrid
            label="Typy záznamů"
            rows={[
              { id: 0, name: "Vše", count: all.length, category: "" },
              ...types,
            ]}
            selectedId={shownTypeId}
            onSelect={(type) => {
              setTypeId(type.id);
              setDocId(null);
            }}
            rowClass={(type) => `kd-type--${String(type.id)}`}
            columns={[
              {
                id: "mv",
                header: "MV",
                width: 32,
                render: (type) => (
                  <input
                    type="checkbox"
                    aria-label={`Vybrat ${type.name}`}
                    checked={
                      type.id === 0
                        ? types.length > 0 &&
                          types.every((t) => checkedTypes.has(t.id))
                        : checkedTypes.has(type.id)
                    }
                    onChange={(event) =>
                      setCheckedTypes(
                        type.id === 0
                          ? new Set(
                              event.target.checked
                                ? types.map((t) => t.id)
                                : [],
                            )
                          : toggle(checkedTypes, type.id),
                      )
                    }
                  />
                ),
              },
              {
                id: "typ",
                header: "Typ záznamu",
                width: 280,
                render: (type) => type.name,
                text: (type) => type.name,
              },
              {
                id: "pocet",
                header: "Počet",
                width: 50,
                render: (type) => (type.count === 0 ? "" : type.count),
                text: (type) => String(type.count).padStart(4, "0"),
              },
            ]}
          />
          <div className="kd__filter-caption">filtrování typů záznamů</div>
          <FilterButtons
            label="Filtrování typů záznamů"
            value={typeFilter}
            onChange={setTypeFilter}
            options={[
              { id: "vsechny", label: "Všechny" },
              { id: "vyuzite", label: "Využité" },
              { id: "oddeleni", label: "Na oddělení" },
            ]}
          />
          <fieldset className="kd__categories" aria-label="Kategorie typů">
            {[null, ...categories].map((name) => (
              <button
                key={name ?? "vse"}
                type="button"
                aria-pressed={category === name}
                onClick={() => setCategory(name)}
              >
                {name ?? "Vše"}
              </button>
            ))}
          </fieldset>
        </section>
      ) : null}

      <section className="kd__records" aria-label="Rozpis ambulantních záznamů">
        <h3 className="kd__heading">Rozpis ambulantních záznamů</h3>
        <Tabs
          label="Stav záznamů"
          value={docTab}
          onChange={setDocTab}
          tabs={[
            { id: "vsechny", label: "Všechny" },
            { id: "rozepsany", label: "Rozepsané" },
            { id: "nepodepsany", label: "Nepodepsané" },
            { id: "podepsany", label: "Podepsané" },
            { id: "vlastni", label: "Vlastní" },
            { id: "jednorazove", label: "Jednorázové" },
            { id: "kontinualni", label: "Kontinuální" },
            { id: "nevyuctovane", label: "Nevyúčtované" },
          ]}
        />
        <RecordsGrid
          documents={shown}
          selectedId={selected?.id ?? null}
          checked={checkedDocs}
          onSelect={(d) => setDocId(d.id)}
          onActivate={view}
          onCheck={(d) => setCheckedDocs(toggle(checkedDocs, d.id))}
        />
        {showPreview ? (
          <div className="kd__preview">
            <div className="kd__preview-bar">
              {selected === null
                ? ""
                : `${statusAbbreviations[selected.status]} ${selected.createdAt.slice(0, 4)}${String(selected.id).padStart(4, "0")} ${selected.title}`}
            </div>
            <DocumentText text={selected?.body ?? ""} />
          </div>
        ) : null}
        <div className="kd__footer">
          <span>program nalezl {shown.length} záznamů</span>
          <button
            type="button"
            className="kd__footer-button"
            onClick={() => setCheckedDocs(new Set(shown.map((d) => d.id)))}
          >
            <Icon name="check" size={20} /> Vše
          </button>
          <button
            type="button"
            className="kd__footer-button"
            disabled={checkedDocs.size === 0}
            onClick={() => setCheckedDocs(new Set<number>())}
          >
            <Icon name="close" size={20} /> Zrušit
          </button>
        </div>
      </section>

      <ActionPanel caption="Rozpis ambulantních záznamů">
        <div className="kd__selected">
          {selected?.title}
          <br />
          {displayDateTime(selected?.createdAt ?? null)}
        </div>
        <ActionButton
          id="opravit"
          fkey="F3"
          label="Opravit"
          icon="pencil"
          tone="blue"
          disabled={selected === null}
          onClick={() => setDialog("edit")}
        />
        <ActionButton
          id="novy"
          fkey="F4"
          label="Nový"
          icon="plus"
          tone="green"
          onClick={() =>
            shell.openScreen("nova-udalost-ambulance", patient?.id)
          }
        />
        <ActionButton
          id="zobrazit"
          fkey="F6"
          label="Zobrazit"
          icon="eye"
          tone="lavender"
          disabled={selected === null}
          onClick={() => setDialog("view")}
        />
        <ActionButton
          id="smazat"
          fkey="F5"
          label="Smazat"
          icon="trash"
          tone="red"
          disabled={selected === null}
          onClick={() => setDialog("delete")}
        />
        <ActionButton
          id="aktualizovat"
          label="Aktualizovat"
          icon="refresh"
          tone="mint"
          onClick={() => void documents.refetch()}
        />
        <div className="action-gap" />
        <ActionButton
          id="vytisknout"
          label="Vytisknout"
          icon="printer"
          tone="lavender"
        />
        <ActionButton
          id="dotisk"
          label="Dotisk"
          icon="printer"
          tone="lavender"
        />
        <ActionButton
          id="uctovani"
          label="Účtování"
          icon="cash"
          tone="yellow"
        />
        <ActionButton
          id="pristroje"
          label="Přístroje"
          icon="tools"
          tone="olive"
        />
        <ActionButton
          id="do-textu"
          label="Do textu"
          icon={textIcon}
          tone="lavender"
        />
        <ActionButton
          id="chemoterapie"
          label="Chemoterapie"
          icon={circleIcon}
          tone="lavender"
          onClick={() => shell.openScreen("chemoterapie", patient?.id)}
        />
        <ActionButton
          id="medikacni-karta"
          label="Medikační karta B"
          tone="lavender"
          onClick={() => shell.openScreen("medikacni-karta", patient?.id)}
        />
        <ActionButton
          id="prehled-mereni"
          label="Přehled měření"
          icon={boxIcon}
          tone="lavender"
        />
        <ActionButton
          id="objednej-zadanku"
          label="Objednej žádanku"
          icon={textIcon}
          tone="lavender"
        />
        <ActionButton
          id="osetrovatelska-dokumentace"
          label="Ošetřovatelská dokumentace"
          tone="lavender"
          onClick={() =>
            shell.openScreen("osetrovatelska-dokumentace", patient?.id)
          }
        />
        <div className="action-bottom">
          <ActionButton
            id="do-prehledu"
            label="Do přehledu"
            icon={textIcon}
            tone="lavender"
          />
          <ActionButton
            id="filtrovani-typu"
            label="Filtrování typů"
            icon={boxIcon}
            tone={showTypes ? "orange" : "lavender"}
            onClick={() => setShowTypes(!showTypes)}
          />
          <ActionButton
            id="nahled-zaznamu"
            label="Náhled záznamů"
            icon={boxIcon}
            tone={showPreview ? "orange" : "lavender"}
            onClick={() => setShowPreview(!showPreview)}
          />
          <ActionButton
            id="napoveda"
            fkey="F1"
            label="Nápověda"
            icon="help"
            tone="olive"
          />
        </div>
      </ActionPanel>

      {dialog === null || selected === null ? null : (
        <Modal
          title={`${selected.title} | ${displayDateTime(selected.createdAt)}`}
          onClose={() => setDialog(null)}
          className="modal--small kd__dialog"
        >
          {dialog === "view" ? <DocumentText text={selected.body} /> : null}
          {dialog === "edit" ? (
            <EditForm
              document={selected}
              pending={change.isPending}
              onCancel={() => setDialog(null)}
              onSave={(body) =>
                change.mutate({ kind: "edit", id: selected.id, body })
              }
            />
          ) : null}
          {dialog === "delete" ? (
            <form
              className="kd__form"
              onSubmit={(event) => {
                event.preventDefault();
                change.mutate({ kind: "delete", id: selected.id });
              }}
            >
              <p>
                Opravdu smazat záznam {selected.title} ze dne{" "}
                {displayDateTime(selected.createdAt)}?
              </p>
              <DialogButtons
                pending={change.isPending}
                onCancel={() => setDialog(null)}
              />
            </form>
          ) : null}
        </Modal>
      )}
    </div>
  );
}

/** The middle grid; its own component so a render fault can target it ("zaznamy"). */
function RecordsGrid({
  documents,
  selectedId,
  checked,
  onSelect,
  onActivate,
  onCheck,
}: {
  documents: readonly DocumentDetail[];
  selectedId: number | null;
  checked: ReadonlySet<number>;
  onSelect: (document: DocumentDetail) => void;
  onActivate: () => void;
  onCheck: (document: DocumentDetail) => void;
}) {
  useRenderFault("zaznamy");
  return (
    <DataGrid
      label="Záznamy"
      rows={documents}
      selectedId={selectedId}
      onSelect={onSelect}
      onActivate={onActivate}
      rowClass={(d) => `kd-type--${String(d.recordTypeId)}`}
      columns={[
        {
          id: "vyber",
          header: "-",
          width: 32,
          render: (d) => (
            <input
              type="checkbox"
              aria-label={`Označit ${d.title}`}
              checked={checked.has(d.id)}
              onChange={() => onCheck(d)}
            />
          ),
        },
        {
          id: "zaznam",
          header: "Záznam",
          width: 216,
          render: (d) => d.title,
          text: (d) => d.title,
        },
        {
          id: "odsouhlaseni",
          header: "Datum odsouhlasení",
          width: 122,
          render: (d) => displayDateTime(d.approvedAt),
          text: (d) => d.approvedAt ?? "",
        },
        {
          id: "odsouhlasil",
          header: "Odsouhlasil(a)",
          width: 196,
          render: (d) => <Signer staff={d.approvedBy} />,
          text: (d) => staffName(d.approvedBy),
        },
        {
          id: "datum",
          header: "Datum",
          width: 122,
          render: (d) => displayDateTime(d.createdAt),
          text: (d) => d.createdAt,
        },
        {
          id: "zapsal",
          header: "Zapsal(a)",
          width: 200,
          render: (d) => <Signer staff={d.author} />,
          text: (d) => staffName(d.author),
        },
      ]}
    />
  );
}

/** "🛡 _ 👤 Křápek Petr" */
function Signer({ staff }: { staff: StaffRef | null }) {
  if (staff === null) {
    return null;
  }
  return (
    <span className="kd__signer">
      <Icon name={shieldIcon} size={16} />_
      <Icon name={personIcon} size={16} />
      {staffName(staff)}
    </span>
  );
}

/** Record text: "label: value, …" lines with bold values; "vyšetření:" lines as underlined headings. */
function DocumentText({ text }: { text: string }) {
  return (
    <div className="kd__text">
      {text.split("\n").map((line, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- lines of a static text, never reordered
        <div key={index}>
          {line.endsWith(":") ? (
            <u>{line}</u>
          ) : (
            line.split(", ").map((part, partIndex) => {
              const colon = part.indexOf(": ");
              return (
                // oxlint-disable-next-line react/no-array-index-key -- parts of a static line
                <span key={partIndex}>
                  {partIndex === 0 ? "" : ", "}
                  {colon === -1 ? (
                    part
                  ) : (
                    <>
                      {part.slice(0, colon + 2)}
                      <b>{part.slice(colon + 2)}</b>
                    </>
                  )}
                </span>
              );
            })
          )}
        </div>
      ))}
    </div>
  );
}

function EditForm({
  document,
  pending,
  onCancel,
  onSave,
}: {
  document: DocumentDetail;
  pending: boolean;
  onCancel: () => void;
  onSave: (body: string) => void;
}) {
  const [body, setBody] = useState(document.body);
  return (
    <form
      className="kd__form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(body);
      }}
    >
      <textarea
        aria-label="Text záznamu"
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      <DialogButtons pending={pending} onCancel={onCancel} />
    </form>
  );
}

import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";

import {
  ageInYears,
  displayDate,
  displayDateTime,
  displayTime,
  today,
} from "../../../shared/clock.ts";
import { staffFormalName, staffName } from "../../../shared/api/common.ts";
import { patientName } from "../../../shared/api/patients.ts";
import {
  recordForms,
  requestSections,
  type RtCourse,
  type RtData,
  type RtRecord,
  type RtRecordKind,
  type RtSeries,
} from "../../../shared/api/radiotherapy.ts";
import { api, call, queryClient } from "../../api.ts";
import { ActionButton, ActionPanel } from "../../kit/ActionPanel.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { useFaultedAction } from "../../faults.tsx";
import { Icon } from "../../shell/icons.tsx";
import {
  useSession,
  useShell,
  useWindow,
  useWindowTitle,
} from "../../shell/state.tsx";
import {
  type RtTab,
  RtFields,
  RtPreview,
  useRtCardTarget,
} from "../radioterapie/rt.tsx";
import { BillingDialog } from "./BillingDialog.tsx";
import "./karta-radioterapie.css";

/** Right-hand navigation of the card; record tabs list records of one kind. */
const tabs: readonly { id: RtTab; label: string; kind: RtRecordKind | null }[] =
  [
    { id: "pacient", label: "Radioterapie pacienta", kind: null },
    { id: "konzilia", label: "Konzilia", kind: "konzilium" },
    { id: "lokalizace", label: "Lokalizace a plánování", kind: "lokalizace" },
    { id: "simulace", label: "Simulace", kind: "simulace" },
    { id: "kontroly", label: "Průběžné kontroly", kind: "kontrola" },
    { id: "zpravy", label: "Lékařské zprávy", kind: "zprava" },
    { id: "ozarovani", label: "Ozařování", kind: "ozareni" },
    { id: "ukonceni", label: "Ukončení", kind: "ukonceni" },
    {
      id: "zadanka-ozareni",
      label: "Žádanka k ozáření",
      kind: "zadanka-ozareni",
    },
    { id: "toxicita", label: "Záznamy toxicity", kind: "toxicita" },
    { id: "zadanky", label: "Žádanky", kind: null },
  ];

/** F4-Nový walks through these forms (each can be skipped with Zrušit). */
const newRecordSteps = new Map<RtRecordKind, readonly RtRecordKind[]>([
  ["konzilium", ["anamneza", "konzilium", "toxicita", "icd", "objem"]],
  ["kontrola", ["kontrola", "toxicita"]],
  ["ukonceni", ["ukonceni", "toxicita"]],
]);

/** An open record form: the remaining steps, the edited record (null = new). */
interface FormState {
  steps: readonly RtRecordKind[];
  record: RtRecord | null;
  courseId: number | null;
  readOnly: boolean;
}

type Change =
  | {
      kind: "save";
      recordId: number | null;
      body: {
        kind: RtRecordKind;
        courseId: number | null;
        data: RtData;
        sign: boolean;
      };
    }
  | { kind: "delete"; recordId: number }
  | { kind: "course"; courseKind: "kurz" | "brt" };

/** Karta radioterapie: one RT series (série) with its records, opened from Radioterapie a požadavky. */
export function Screen() {
  const target = useRtCardTarget();
  if (target.seriesId === null) {
    return (
      <div className="rt-card__empty">
        Sérii radioterapie otevřete v modulu 06 Radioterapie → Radioterapie a
        požadavky.
      </div>
    );
  }
  return (
    <Card
      key={target.opened}
      seriesId={target.seriesId}
      initialTab={target.tab}
    />
  );
}

function Card({
  seriesId,
  initialTab,
}: {
  seriesId: number;
  initialTab: RtTab;
}) {
  const shell = useShell();
  const { window } = useWindow();
  const [tab, setTab] = useState(initialTab);
  const [form, setForm] = useState<FormState | null>(null);
  const [billingId, setBillingId] = useState<number | null>(null);

  // Data: the series with records and courses; one mutation for every write.
  const card = useQuery({
    queryKey: ["rt", "series", "card", seriesId],
    queryFn: async () =>
      call(api.rt.series[":id"].$get({ param: { id: String(seriesId) } })),
  });
  const change = useMutation({
    mutationFn: async (input: Change) => {
      switch (input.kind) {
        case "save": {
          return input.recordId === null
            ? call(
                api.rt.series[":id"].records.$post({
                  param: { id: String(seriesId) },
                  json: input.body,
                }),
              )
            : call(
                api.rt.records[":id"].$put({
                  param: { id: String(input.recordId) },
                  json: input.body,
                }),
              );
        }
        case "delete": {
          return call(
            api.rt.records[":id"].$delete({
              param: { id: String(input.recordId) },
            }),
          );
        }
        case "course": {
          return call(
            api.rt.series[":id"].courses.$post({
              param: { id: String(seriesId) },
              json: { kind: input.courseKind },
            }),
          );
        }
      }
    },
    onSettled: async () => queryClient.invalidateQueries({ queryKey: ["rt"] }),
  });

  const series = card.data?.series ?? null;
  const records = card.data?.records ?? [];
  const patientId = series?.patient.id ?? null;
  // The card's header shows the series' patient (setPatient is stable, unlike `shell`).
  const { setPatient } = shell;
  useEffect(() => {
    setPatient(window.id, patientId);
  }, [setPatient, window.id, patientId]);
  const current = tabs.find((item) => item.id === tab);
  const tabLabel = current?.label ?? "";
  const formKind = form?.steps[0] ?? null;
  let moduleTitle = tabLabel;
  if (formKind === "simulace") {
    moduleTitle = "Nový objem";
  } else if (formKind !== null) {
    moduleTitle = recordForms[formKind].title;
  }
  useWindowTitle(
    ...(series === null
      ? []
      : [
          `${patientName(series.patient)} ${String(series.patient.cardNo)}`,
          `série: ${String(series.number)}`,
        ]),
    moduleTitle,
  );

  function startNew(kind: RtRecordKind, courseId: number | null = null) {
    setForm({
      steps: newRecordSteps.get(kind) ?? [kind],
      record: null,
      courseId,
      readOnly: false,
    });
  }
  function openRecord(record: RtRecord, readOnly: boolean) {
    setForm({
      steps: [record.kind],
      record,
      courseId: record.courseId,
      readOnly,
    });
  }
  function nextStep() {
    const steps = form?.steps.slice(1) ?? [];
    setForm(
      form === null || steps.length === 0
        ? null
        : { ...form, steps, record: null },
    );
  }
  function remove(record: RtRecord) {
    change.mutate({ kind: "delete", recordId: record.id });
  }

  if (series === null) {
    return <div className="rt-card__empty">Načítám sérii…</div>;
  }
  const age = ageInYears(
    Temporal.PlainDate.from(series.patient.birthDate),
    today(),
  );
  let body: ReactNode;
  if (form !== null && formKind !== null) {
    body = (
      <RecordForm
        key={`${formKind}-${String(form.record?.id ?? "new")}`}
        kind={formKind}
        form={form}
        series={series}
        records={records}
        saving={change.isPending}
        onCancel={nextStep}
        onSave={(data, sign) =>
          change.mutate(
            {
              kind: "save",
              recordId: form.record?.id ?? null,
              body: { kind: formKind, courseId: form.courseId, data, sign },
            },
            { onSuccess: nextStep },
          )
        }
      />
    );
  } else if (tab === "pacient") {
    body = <Documentation series={series} records={records} />;
  } else if (tab === "zadanky") {
    body = (
      <div className="rt-card__doc">
        <RtPreview
          title="Žádanka RT"
          sections={requestSections}
          entry={series.request}
        />
      </div>
    );
  } else {
    body = (
      <RecordsTab
        title={tabLabel}
        kind={current?.kind ?? "konzilium"}
        series={series}
        records={records}
        courses={card.data?.courses ?? []}
        onNew={startNew}
        onOpen={openRecord}
        onDelete={remove}
        onBill={setBillingId}
        onAddCourse={(courseKind) =>
          change.mutate({ kind: "course", courseKind })
        }
        onRefresh={() => void card.refetch()}
      />
    );
  }

  return (
    <div className="card rt-card">
      <div className="card__patient">
        <div>
          <div className="card__name">
            Karta radioterapie pacienta {patientName(series.patient)}
          </div>
          <div className="card__summary">
            {series.patient.birthNumber},{" "}
            {displayDate(series.patient.birthDate)}, ({age} let)
            {series.closedAt === null ? "" : " — radioterapie ukončena"}
          </div>
        </div>
        <div className="card__module">{moduleTitle}</div>
      </div>
      <div className="titlebar card__bar">
        <span className="titlebar__text">{moduleTitle}</span>
      </div>
      <div className="card__screen">{body}</div>
      <nav className="card__nav" aria-label="Karta radioterapie">
        <div className="card__nav-top" />
        {tabs.map((item) => (
          <NavButton
            key={item.id}
            label={item.label}
            current={form === null && item.id === tab}
            onClick={() => {
              setForm(null);
              setTab(item.id);
            }}
          />
        ))}
        {formKind === null ? null : (
          <NavButton label={moduleTitle} current onClick={() => undefined} />
        )}
      </nav>
      {billingId === null ? null : (
        <BillingDialog
          recordId={billingId}
          series={series}
          onClose={() => setBillingId(null)}
        />
      )}
    </div>
  );
}

function NavButton({
  label,
  current,
  onClick,
}: {
  label: string;
  current: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" aria-current={current} onClick={onClick}>
      <Icon name="list" size={30} />
      <span>{label}</span>
    </button>
  );
}

/** Previews of all records of the series, newest first (Radioterapie pacienta; the form's Dokumentace pane). */
function Documentation({
  series,
  records,
}: {
  series: RtSeries;
  records: readonly RtRecord[];
}) {
  return (
    <div className="rt-card__doc">
      {records.map((record) => (
        <section key={record.id} className="rt-card__doc-item">
          <h3>
            {displayDateTime(record.createdAt)} | RT -{" "}
            {recordForms[record.kind].title} | {staffFormalName(record.author)}
          </h3>
          <RtPreview {...recordForms[record.kind]} entry={record} />
        </section>
      ))}
      <section className="rt-card__doc-item">
        <h3>Žádanka RT | série {series.number}</h3>
        <RtPreview
          title="Žádanka RT"
          sections={requestSections}
          entry={series.request}
        />
      </section>
    </div>
  );
}

/** A record list of one kind: grid + preview + F-key panel; Konzilia and Simulace add a left column. */
function RecordsTab({
  title,
  kind,
  series,
  records,
  courses,
  onNew,
  onOpen,
  onDelete,
  onBill,
  onAddCourse,
  onRefresh,
}: {
  title: string;
  kind: RtRecordKind;
  series: RtSeries;
  records: readonly RtRecord[];
  courses: readonly RtCourse[];
  onNew: (kind: RtRecordKind, courseId?: number | null) => void;
  onOpen: (record: RtRecord, readOnly: boolean) => void;
  onDelete: (record: RtRecord) => void;
  onBill: (recordId: number) => void;
  onAddCourse: (kind: "kurz" | "brt") => void;
  onRefresh: () => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [pickedCourseId, setCourseId] = useState<number | null>(null);
  const courseId = pickedCourseId ?? courses[0]?.id ?? null;
  const rows = records.filter(
    (record) =>
      record.kind === kind &&
      (kind !== "simulace" || record.courseId === courseId),
  );
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const open = useFaultedAction("otevrit-zaznam", (record: RtRecord) =>
    onOpen(record, false),
  );

  let left: ReactNode = null;
  if (kind === "konzilium") {
    left = (
      <div className="rt-card__left">
        <MiniList
          id="icd"
          title="ICD klasifikace"
          records={records.filter((record) => record.kind === "icd")}
          summary={(record) => record.data.dg ?? ""}
          onNew={() => onNew("icd")}
          onOpen={(record) => onOpen(record, false)}
          onDelete={onDelete}
        />
        <MiniList
          id="objem"
          title="Kapacitní objemy"
          records={records.filter((record) => record.kind === "objem")}
          summary={(record) => record.data.lokalita ?? ""}
          onNew={() => onNew("objem")}
          onOpen={(record) => onOpen(record, false)}
          onDelete={onDelete}
        />
      </div>
    );
  } else if (kind === "simulace") {
    left = (
      <div className="rt-card__left">
        <div className="rt-card__mini">
          <div className="rt-card__mini-head">
            <span>Kurzy</span>
            <ActionButton
              id="novy-kurz"
              label="Nový kurz"
              tone="green"
              small
              onClick={() => onAddCourse("kurz")}
            />
            <ActionButton
              id="novy-brt"
              label="Nový BRT"
              tone="green"
              small
              onClick={() => onAddCourse("brt")}
            />
          </div>
          <DataGrid
            label="Kurzy"
            rows={courses}
            selectedId={courseId}
            onSelect={(course) => setCourseId(course.id)}
            columns={[
              {
                id: "nazev",
                header: "Kurz",
                width: 110,
                render: (course) => course.name,
                text: (course) => course.name,
              },
              {
                id: "datum",
                header: "Datum",
                width: 90,
                render: (course) => displayDate(course.createdAt),
              },
              {
                id: "objemu",
                header: "Objemů",
                width: 60,
                render: (course) =>
                  records.filter((record) => record.courseId === course.id)
                    .length,
              },
            ]}
          />
        </div>
      </div>
    );
  }

  // A closed series takes no records but (chronic) toxicity.
  const isOpen = series.closedAt === null || kind === "toxicita";
  const hasCourse = kind !== "simulace" || courseId !== null;
  const canNew = isOpen && hasCourse;
  return (
    <div
      className={left === null ? "rt-records" : "rt-records rt-records--left"}
    >
      {left}
      <div className="rt-records__main">
        <div className="rt-records__head">
          <span>{kind === "simulace" ? "Objemy" : title}</span>
          {kind === "simulace" ? (
            <ActionButton
              id="novy-objem"
              label="Nový"
              tone="green"
              small
              disabled={!canNew}
              onClick={() => onNew("simulace", courseId)}
            />
          ) : null}
        </div>
        <DataGrid
          label={title}
          rows={rows}
          selectedId={selectedId}
          onSelect={(record) => setSelectedId(record.id)}
          onActivate={open}
          rowClass={(record) => (record.billed ? "rt-row--billed" : "")}
          columns={[
            {
              id: "datum",
              header: "Datum",
              width: 160,
              render: (record) => displayDate(record.createdAt),
              text: (record) => record.createdAt,
            },
            {
              id: "cas",
              header: "Čas",
              width: 120,
              render: (record) => displayTime(record.createdAt),
            },
            {
              id: "osoba",
              header: "zodpovědná osoba",
              width: 200,
              render: (record) => staffName(record.author),
              text: (record) => staffName(record.author),
            },
            {
              id: "stav",
              header: "Stav",
              width: 120,
              render: (record) =>
                [
                  record.signed ? "podepsáno" : "rozepsáno",
                  record.billed ? "vyúčtováno" : "",
                ]
                  .filter((part) => part !== "")
                  .join(", "),
            },
          ]}
        />
        <div className="rt-records__preview">
          {selected === null ? null : (
            <>
              <h3>
                {displayDateTime(selected.createdAt)} |{" "}
                {staffName(selected.author)}
              </h3>
              <RtPreview {...recordForms[selected.kind]} entry={selected} />
            </>
          )}
        </div>
      </div>
      <ActionPanel caption={`${title} | série ${String(series.number)}`}>
        <ActionButton
          id="opravit"
          fkey="F3"
          label="Opravit"
          icon="pencil"
          tone="blue"
          disabled={selected === null}
          onClick={() => {
            if (selected !== null) {
              onOpen(selected, false);
            }
          }}
        />
        <ActionButton
          id="novy"
          fkey="F4"
          label="Nový"
          icon="plus"
          tone="green"
          disabled={!canNew}
          onClick={() => onNew(kind, courseId)}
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
              onOpen(selected, true);
            }
          }}
        />
        <ActionButton
          id="smazat"
          fkey="F5"
          label="Smazat"
          icon="trash"
          tone="red"
          disabled={selected === null || selected.signed}
          onClick={() => {
            if (selected !== null) {
              onDelete(selected);
            }
          }}
        />
        <ActionButton
          id="aktualizovat"
          label="Aktualizovat"
          icon="refresh"
          tone="mint"
          onClick={onRefresh}
        />
        <div className="action-gap" />
        <ActionButton
          id="uctovat"
          label="Účtovat"
          icon="bill"
          tone="yellow"
          disabled={selected === null}
          onClick={() => {
            if (selected !== null) {
              onBill(selected.id);
            }
          }}
        />
        <ActionButton
          id="oz-protokol"
          label="Oz. protokol"
          icon="printer"
          tone="lavender"
        />
        <ActionButton
          id="oz-protokol-brt"
          label="Oz. protokol BRT"
          icon="printer"
          tone="lavender"
        />
      </ActionPanel>
    </div>
  );
}

/** The small lists left of Konzilia (ICD klasifikace, Kapacitní objemy) with Nový / Opravit / Smazat. */
function MiniList({
  id,
  title,
  records,
  summary,
  onNew,
  onOpen,
  onDelete,
}: {
  id: string;
  title: string;
  records: readonly RtRecord[];
  summary: (record: RtRecord) => string;
  onNew: () => void;
  onOpen: (record: RtRecord) => void;
  onDelete: (record: RtRecord) => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = records.find((record) => record.id === selectedId) ?? null;
  const open = useFaultedAction(`${id}-otevrit`, onOpen);
  return (
    <div className="rt-card__mini">
      <div className="rt-card__mini-head">
        <span>{title}</span>
        <ActionButton
          id={`${id}-novy`}
          label="Nový"
          tone="green"
          small
          onClick={onNew}
        />
        <ActionButton
          id={`${id}-opravit`}
          label="Opravit"
          tone="blue"
          small
          disabled={selected === null}
          onClick={() => {
            if (selected !== null) {
              onOpen(selected);
            }
          }}
        />
        <ActionButton
          id={`${id}-smazat`}
          label="Smazat"
          tone="red"
          small
          disabled={selected === null || selected.signed}
          onClick={() => {
            if (selected !== null) {
              onDelete(selected);
            }
          }}
        />
      </div>
      <DataGrid
        label={title}
        rows={records}
        selectedId={selectedId}
        onSelect={(record) => setSelectedId(record.id)}
        onActivate={open}
        columns={[
          {
            id: "datum",
            header: "Datum",
            width: 80,
            render: (record) => displayDate(record.createdAt),
          },
          {
            id: "cas",
            header: "Čas",
            width: 50,
            render: (record) => displayTime(record.createdAt),
          },
          {
            id: "autor",
            header: "autor",
            width: 90,
            render: (record) => record.author.surname,
          },
          {
            id: "popis",
            header: id === "icd" ? "ICDDG" : "lokalita",
            width: 80,
            render: summary,
          },
        ]}
      />
    </div>
  );
}

/** Prefilled values of a new record: today, the request's strategy and diagnosis, the logged-in doctor. */
function defaults(
  kind: RtRecordKind,
  series: RtSeries,
  user: { doctor: string; department: string },
): RtData {
  const { doctor, department } = user;
  const request = series.request.data;
  const day = today().toString();
  const common: RtData = {
    datum: day,
    strategie: request.strategie ?? "",
    adjuvance: "NE",
  };
  switch (kind) {
    case "konzilium": {
      return {
        ...common,
        bezPredchozi: "NE",
        hospitalizace: "NE",
        oddeleni: department,
      };
    }
    case "toxicita": {
      return { typ: "akutní" };
    }
    case "icd": {
      return {
        dg: request.dg ?? "",
        lateralita: request.lateralita ?? "",
        tnm: request.tnm ?? "",
      };
    }
    case "objem": {
      return { datum: day, lokalita: request.lokalita ?? "" };
    }
    case "lokalizace": {
      return { datum: day, zodpovedna: doctor };
    }
    case "simulace": {
      return {
        ...common,
        datumObjemu: day,
        upresneni: request.upresneni ?? "",
        osetrujici: doctor,
      };
    }
    case "kontrola": {
      return { datum: day, preruseni: "NE" };
    }
    case "ukonceni": {
      return common;
    }
    case "anamneza":
    case "zprava":
    case "ozareni":
    case "zadanka-ozareni": {
      return {};
    }
  }
}

/** A record form (F4-Nový / F3-Opravit / F6-Zobrazit) with the series' documentation beside it. */
function RecordForm({
  kind,
  form,
  series,
  records,
  saving,
  onSave,
  onCancel,
}: {
  kind: RtRecordKind;
  form: FormState;
  series: RtSeries;
  records: readonly RtRecord[];
  saving: boolean;
  onSave: (data: RtData, sign: boolean) => void;
  onCancel: () => void;
}) {
  const session = useSession();
  const definition = recordForms[kind];
  const [data, setData] = useState<RtData>(
    () =>
      form.record?.data ??
      defaults(kind, series, {
        doctor: staffFormalName(session?.user?.doctor ?? null),
        department: session?.department?.code ?? "",
      }),
  );
  // Přenosová tlačítka: copy text from the latest other record of this kind, else the latest kontrola or konzilium.
  const others = records.filter((record) => record.id !== form.record?.id);
  const previous =
    others.find((record) => record.kind === kind) ??
    others.find((record) => record.kind === "kontrola") ??
    others.find((record) => record.kind === "konzilium") ??
    null;
  const textKeys = definition.sections
    .flatMap((section) => section.fields)
    .filter((field) => field.input === "textarea")
    .map((field) => field.key);
  const isFollowUp = kind === "kontrola" || kind === "ukonceni";
  const canTransfer = isFollowUp && previous !== null;
  const locked = form.readOnly || form.record?.signed === true;

  return (
    <div className="rt-form-view">
      <form
        className="rt-form-view__form"
        aria-label={definition.title}
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="rt-form-view__title">{definition.title}</div>
        <RtFields
          sections={definition.sections}
          data={data}
          readOnly={locked}
          onChange={(key, value) => setData({ ...data, [key]: value })}
        />
      </form>
      <div className="rt-form-view__doc">
        <div className="tabs" role="tablist" aria-label="Dokumentace">
          <button type="button" role="tab" aria-selected>
            Dokumentace
          </button>
        </div>
        <Documentation series={series} records={records} />
      </div>
      <ActionPanel caption={definition.title}>
        {canTransfer ? (
          <ActionButton
            id="prenest"
            label="Přenést text"
            icon="history"
            tone="lavender"
            disabled={locked}
            onClick={() => {
              const copied = Object.fromEntries(
                textKeys
                  .filter((key) => (data[key] ?? "") === "")
                  .map((key) => [key, previous.data[key] ?? ""]),
              );
              setData({ ...data, ...copied });
            }}
          />
        ) : null}
        <div className="action-bottom">
          <ActionButton
            id="ok-souhlas"
            label="OK + Souhlas"
            icon="checks"
            tone="green"
            disabled={locked || saving}
            onClick={() => onSave(data, true)}
          />
          <ActionButton
            id="ok"
            label="OK"
            icon="check"
            tone="green"
            disabled={locked || saving}
            onClick={() => onSave(data, false)}
          />
          <ActionButton
            id="zrusit"
            label="Zrušit"
            icon="closeCircle"
            tone="red"
            onClick={onCancel}
          />
        </div>
      </ActionPanel>
    </div>
  );
}

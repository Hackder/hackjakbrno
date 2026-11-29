import { z } from "zod/v4";
import type { ReportInput } from "../../shared/report.ts";
import { SLOW_REQUEST_MS, extractContext } from "./context.ts";

// The digest: a short Czech text of what the user did and what the page
// showed in the recording, for a small model with a small context (the
// report-time hint). Built from the rrweb events alone: a mirror of the DOM
// is replayed from the snapshots and mutations, so clicks and fields are
// named by what the user saw (button texts, window and dialog titles), not
// by node ids. Pure and deterministic; a broken recording gives a short
// digest, never an error.

/** The whole text stays within this many characters (cut order in digestText). */
const BUDGET = 1200;
/** What happens this long after a click is its effect (unless the next step comes first). */
const EFFECT_MS = 3000;
/** A request that starts this soon after a click belongs to it. */
const REQUEST_AFTER_CLICK_MS = 1000;
/** Clicks on one target this close together are one rage line. */
const RAGE_MS = 2000;
/** No events at all for this long: the page did not react. */
const FROZEN_MS = 5000;
const MAX_STEPS = 8;
const MAX_LABEL = 40;
const MAX_VALUE = 30;
const MAX_ERROR = 150;
/** A dialog's text in a step's effect (it may be gone by the report). */
const MAX_EFFECT_TEXT = 80;

// rrweb's serialized node (full snapshots and added nodes): 0 document,
// 2 element, 3 text; the rest carry nothing we show.
interface SnapshotNode {
  type: number;
  id: number;
  tagName?: string | undefined;
  attributes?: Record<string, string | null | undefined> | undefined;
  textContent?: string | undefined;
  childNodes?: SnapshotNode[] | undefined;
}
// An attribute's value: null removes it; anything we cannot read (rrweb's
// style objects) is skipped.
const AttributesSchema = z.record(
  z.string(),
  z
    .union([
      z.string(),
      z.number().transform(String),
      z.literal(true).transform(() => ""),
    ])
    .nullable()
    .optional()
    .catch(undefined),
);
const SnapshotNodeSchema: z.ZodType<SnapshotNode> = z.lazy(() =>
  z.object({
    type: z.number(),
    id: z.number(),
    tagName: z.string().optional(),
    attributes: AttributesSchema.optional(),
    textContent: z.string().optional(),
    childNodes: z.array(SnapshotNodeSchema).optional(),
  }),
);

// The rrweb events the digest reads; everything else is skipped. Node id -1
// is the recorder's blocked element: our own report UI.
const EventSchema = z.union([
  z.object({
    kind: z.literal("snapshot").default("snapshot"),
    type: z.literal(2),
    timestamp: z.number(),
    data: z.object({ node: SnapshotNodeSchema }),
  }),
  z.object({
    kind: z.literal("mutation").default("mutation"),
    type: z.literal(3),
    timestamp: z.number(),
    data: z.object({
      source: z.literal(0),
      adds: z.array(
        z.object({
          parentId: z.number(),
          nextId: z.number().nullish(),
          node: SnapshotNodeSchema,
        }),
      ),
      removes: z.array(z.object({ id: z.number() })),
      texts: z.array(
        z.object({ id: z.number(), value: z.string().nullable() }),
      ),
      attributes: z.array(
        z.object({
          id: z.number(),
          attributes: AttributesSchema,
        }),
      ),
    }),
  }),
  z.object({
    kind: z.literal("mouse").default("mouse"),
    type: z.literal(3),
    timestamp: z.number(),
    // type: 2 click, 5 focus (others are skipped).
    data: z.object({ source: z.literal(2), type: z.number(), id: z.number() }),
  }),
  z.object({
    kind: z.literal("input").default("input"),
    type: z.literal(3),
    timestamp: z.number(),
    data: z.object({
      source: z.literal(5),
      id: z.number(),
      text: z.string(),
      isChecked: z.boolean(),
    }),
  }),
  // The recorder's request log; atMs is when the request ended.
  z.object({
    kind: z.literal("request").default("request"),
    type: z.literal(5),
    timestamp: z.number(),
    data: z.object({
      tag: z.literal("network"),
      payload: z.object({
        atMs: z.number(),
        name: z.string(),
        status: z.number(),
        durationMs: z.number(),
        /** Still without an answer when the report was sent. */
        pending: z.literal(true).optional(),
      }),
    }),
  }),
]);
type DigestEvent = z.infer<typeof EventSchema>;

interface MirrorNode {
  /** Lower-case tag; "#text" for text, "#node" for anything else. */
  tag: string;
  attrs: Record<string, string>;
  text: string;
  parent: number | null;
  children: number[];
}
type Mirror = Map<number, MirrorNode>;

export interface DigestStep {
  /** Milliseconds relative to the report moment (negative: before it). */
  atMs: number;
  kind: "click" | "field";
  /** "„Uložit“", "řádek „Novák Jan“", "pole „Výška [cm]“ = „180“". */
  label: string;
  /** The labelled area it is in ("Plánovaná podání", "dialog „Varování“"); "" none. */
  region: string;
  /** How many times in a row (rage clicks). */
  count: number;
  /** "PUT /api/x HTTP 500", "dialog „Varování“: Plán není schválen.", "beze změny". */
  effects: string[];
}

export interface DigestDialog {
  title: string;
  text: string;
  buttons: string[];
}

export interface DigestRequest {
  name: string;
  status: number;
  durationMs: number;
  pending?: true;
  count: number;
}

export interface Digest {
  /** The active window's title at the report moment, else the page title. */
  screen: string;
  /** Oldest first. */
  steps: DigestStep[];
  /** What the recording shows after the last step, to its end. */
  afterLastStep: { seconds: number; facts: string[] } | null;
  /** The page at the report moment. */
  dialogs: DigestDialog[];
  /** Dialogs with a text that steps opened, oldest first, each once; maybe closed by the report. */
  openedDialogs: DigestDialog[];
  activeWindow: string;
  /** The page shows no text at all (the app crashed to a white screen). */
  blank: boolean;
  patient: string;
  errorTexts: string[];
  emptyGrids: string[];
  /** Failed and slow requests, the same name and status counted once. */
  requests: DigestRequest[];
  /** Console errors, latest last, each bug once. */
  consoleErrors: string[];
}

/** The digest of a report's recording. */
export function digest(
  input: Pick<ReportInput, "pageTitle" | "pageUrl" | "events">,
): Digest {
  const events: DigestEvent[] = [];
  for (const raw of input.events) {
    const parsed = EventSchema.safeParse(raw);
    if (parsed.success) {
      events.push(parsed.data);
    }
  }
  const reportEvent = reportEventOf(input.events);
  const reportAt =
    reportEvent?.timestamp ?? input.events.at(-1)?.timestamp ?? 0;
  const endAt = input.events.at(-1)?.timestamp ?? reportAt;

  // Replay the events into the mirror, collecting the steps and their effects.
  const mirror: Mirror = new Map();
  const steps: (DigestStep & { target: number; at: number })[] = [];
  const touched = new Set<number>();
  const requests: Omit<DigestRequest, "count">[] = [];
  let pending: {
    step: (typeof steps)[number];
    before: View;
    until: number;
    changed: boolean;
  } | null = null;
  let lastBefore: View | null = null;
  let atReport: { view: View; mirror: Mirror } | null = null;
  let lastMutationAt = 0;
  let lastAt = events[0]?.timestamp ?? 0;
  let longestGap = { from: 0, ms: 0 };
  const openedDialogs = new Map<string, DigestDialog>();
  function settle(now: number) {
    if (pending === null || now <= pending.until) {
      return;
    }
    const after = view(mirror);
    pending.step.effects.push(...effects(pending.before, after));
    for (const [id, dialog] of after.dialogs) {
      if (!pending.before.dialogs.has(id) && dialog.text !== "") {
        openedDialogs.set(`${dialog.title} ${dialog.text}`, dialog);
      }
    }
    if (pending.step.effects.length === 0 && !pending.changed) {
      pending.step.effects.push("beze změny");
    }
    pending = null;
  }
  for (const event of events) {
    settle(event.timestamp);
    if (atReport === null && event.timestamp >= reportAt) {
      atReport = { view: view(mirror), mirror: structuredClone(mirror) };
    }
    // Silence ended by a request or an input before the report is the page
    // catching up after a freeze; silence ended by the report (or by the
    // DOM change of our report window opening) may be the user reading.
    const catchingUp = event.kind !== "snapshot" && event.kind !== "mutation";
    if (
      catchingUp &&
      event.timestamp < reportAt &&
      event.timestamp - lastAt > longestGap.ms
    ) {
      longestGap = { from: lastAt, ms: event.timestamp - lastAt };
    }
    lastAt = event.timestamp;
    switch (event.kind) {
      case "snapshot":
        mirror.clear();
        insert(mirror, event.data.node, { parent: null, next: null });
        break;
      case "mutation": {
        const { adds, removes, texts, attributes } = event.data;
        for (const { id } of removes) {
          remove(mirror, id);
        }
        // A parent or next sibling may come later in the list.
        let waiting = adds;
        while (waiting.length > 0) {
          const later = waiting.filter(
            (add) =>
              !mirror.has(add.parentId) ||
              (add.nextId != null && !mirror.has(add.nextId)),
          );
          if (later.length === waiting.length) {
            for (const add of later.filter((a) => mirror.has(a.parentId))) {
              insert(mirror, add.node, { parent: add.parentId, next: null });
            }
            break;
          }
          for (const add of waiting.filter((a) => !later.includes(a))) {
            insert(mirror, add.node, {
              parent: add.parentId,
              next: add.nextId ?? null,
            });
          }
          waiting = later;
        }
        for (const { id, value } of texts) {
          const node = mirror.get(id);
          if (node !== undefined) {
            node.text = value ?? "";
          }
        }
        for (const { id, attributes: changed } of attributes) {
          const node = mirror.get(id);
          for (const [name, value] of Object.entries(changed)) {
            if (node === undefined) {
              break;
            }
            if (value === null) {
              node.attrs = Object.fromEntries(
                Object.entries(node.attrs).filter(([key]) => key !== name),
              );
            } else if (value !== undefined) {
              node.attrs[name] = value;
            }
          }
        }
        const anything =
          adds.length + removes.length + texts.length + attributes.length > 0;
        if (anything) {
          lastMutationAt = event.timestamp;
          if (pending !== null) {
            pending.changed = true;
          }
        }
        break;
      }
      case "mouse": {
        const { id, type } = event.data;
        const clickOrFocus = type === 2 || type === 5;
        if (id === -1 || !clickOrFocus) {
          break;
        }
        touched.add(id);
        const target = targetOf(mirror, id);
        const node = target === null ? undefined : mirror.get(target);
        if (
          type === 5 ||
          target === null ||
          node === undefined ||
          isField(node)
        ) {
          break;
        }
        // Rage clicks: the same target again soon is one line.
        const previous = steps.at(-1);
        if (
          previous?.kind === "click" &&
          previous.target === target &&
          event.timestamp - previous.at <= RAGE_MS
        ) {
          previous.count++;
          if (pending?.step === previous) {
            pending.until = event.timestamp + EFFECT_MS;
          }
          break;
        }
        if (pending !== null) {
          pending.until = event.timestamp - 1;
          settle(event.timestamp);
        }
        const step = {
          at: event.timestamp,
          atMs: event.timestamp - reportAt,
          kind: "click" as const,
          target,
          label: clickLabel(mirror, target),
          region: regionOf(mirror, target),
          count: 1,
          effects: [],
        };
        steps.push(step);
        lastBefore = view(mirror);
        pending = {
          step,
          before: lastBefore,
          until: event.timestamp + EFFECT_MS,
          changed: false,
        };
        break;
      }
      case "input": {
        const { id, text, isChecked } = event.data;
        const node = mirror.get(id);
        if (id === -1 || node === undefined || !touched.has(id)) {
          break;
        }
        node.attrs.value = text;
        const value = fieldValue(mirror, node, text, isChecked);
        const label = `pole „${fieldLabel(mirror, id)}“ = „${clip(value, MAX_VALUE)}“`;
        // One line per field: its latest value, at its first change.
        const same = steps.find((s) => s.kind === "field" && s.target === id);
        if (same !== undefined) {
          same.label = label;
          break;
        }
        steps.push({
          at: event.timestamp,
          atMs: event.timestamp - reportAt,
          kind: "field",
          target: id,
          label,
          region: regionOf(mirror, id),
          count: 1,
          effects: [],
        });
        break;
      }
      case "request": {
        const { atMs, name, status, durationMs, pending } = event.data.payload;
        if (status !== 0 && status < 400 && durationMs < SLOW_REQUEST_MS) {
          break;
        }
        const start = atMs - durationMs;
        requests.push({ name, status, durationMs, pending });
        const owner = steps.findLast(
          (s) =>
            s.kind === "click" &&
            s.at <= start &&
            start - s.at <= REQUEST_AFTER_CLICK_MS,
        );
        if (owner !== undefined) {
          owner.effects = owner.effects.filter(
            (effect) => effect !== "beze změny",
          );
          owner.effects.push(
            requestText({ name, status, durationMs, pending }),
          );
        }
        break;
      }
      default:
        event satisfies never;
    }
  }
  settle(Infinity);
  const report = atReport ?? { view: view(mirror), mirror };

  // After the last step: what the rest of the recording shows.
  const last = steps.at(-1);
  let afterLastStep: Digest["afterLastStep"] = null;
  if (last !== undefined) {
    const facts = ["žádná další akce"];
    if (longestGap.ms > FROZEN_MS && longestGap.from >= last.at) {
      facts.push(`stránka nereagovala ${seconds(longestGap.ms)} s`);
    }
    facts.push(
      lastMutationAt > last.at + EFFECT_MS
        ? "obrazovka se dál měnila"
        : "obrazovka se už nezměnila",
    );
    const disabled =
      lastBefore === null ? [] : newlyDisabled(lastBefore, report.view);
    if (disabled.length > 0) {
      facts.push(`stále zablokováno ${disabled.join(", ")}`);
    }
    afterLastStep = { seconds: seconds(endAt - last.at), facts };
  }

  // The page at the report moment: dialogs, active window, visible errors.
  const scope = report.view.dialogIds.at(-1) ?? report.view.activeId;
  const dialogs = report.view.dialogIds
    .toReversed()
    .map((id) => dialogOf(report.mirror, id));
  const errorTexts = new Set<string>();
  const emptyGrids = new Set<string>();
  for (const id of scope === null ? [] : descendants(report.mirror, scope)) {
    const node = report.mirror.get(id);
    if (
      node === undefined ||
      node.tag === "#text" ||
      hiddenOrTitlebar(report.mirror, id)
    ) {
      continue;
    }
    // The outermost error element only; a dialog shows as a dialog.
    const outer = [...ancestors(report.mirror, id)]
      .slice(1)
      .some(([, a]) => isErrorElement(a));
    if (isErrorElement(node) && !isDialog(node) && !outer) {
      const text = textOf(report.mirror, id);
      if (text !== "") {
        errorTexts.add(clip(text, MAX_ERROR));
      }
    }
    if (node.attrs.role === "grid" || node.tag === "table") {
      const rows = descendants(report.mirror, id).filter((d) =>
        isRow(report.mirror.get(d)),
      );
      const body = rows.filter((r) => !insideTag(report.mirror, r, "thead"));
      const title = node.attrs["aria-label"] ?? "";
      if (body.length === 0 && title !== "") {
        emptyGrids.add(title);
      }
    }
  }

  // Failed and slow requests and console errors, each once.
  const counted = new Map<string, DigestRequest>();
  for (const { name, status, durationMs, pending } of requests) {
    const key = `${name} ${String(status)} ${String(pending)}`;
    const seen = counted.get(key);
    if (seen === undefined) {
      counted.set(key, { name, status, durationMs, pending, count: 1 });
    } else {
      seen.count++;
      seen.durationMs = Math.max(seen.durationMs, durationMs);
    }
  }
  const consoleErrors = (
    extractContext(input).recording?.consoleErrors ?? []
  ).map((error) => clip(error, MAX_ERROR));

  return {
    screen: report.view.active === "" ? input.pageTitle : report.view.active,
    steps: steps.map(({ atMs, kind, label, region, count, effects: e }) => ({
      atMs,
      kind,
      label,
      region,
      count,
      effects: e,
    })),
    afterLastStep,
    dialogs,
    openedDialogs: [...openedDialogs.values()],
    activeWindow: report.view.active,
    blank:
      report.mirror.size > 0 &&
      textOf(report.mirror, rootOf(report.mirror) ?? 0) === "",
    patient: report.view.patient,
    errorTexts: [...errorTexts].slice(0, 3),
    emptyGrids: [...emptyGrids],
    requests: [...counted.values()],
    consoleErrors: consoleErrors.slice(-3),
  };
}

/**
 * The digest as text for the model. Over the budget, cut in this order:
 * fields beyond the latest 2, steps beyond the latest 6, dialog texts to
 * 120 characters, console errors to 2, then the oldest steps. The state at
 * the report moment and the errors are never dropped.
 */
export function digestText(d: Digest): string {
  const cuts: ((x: Digest) => Digest)[] = [
    (x) => {
      const fields = x.steps.filter((s) => s.kind === "field").slice(0, -2);
      return { ...x, steps: x.steps.filter((s) => !fields.includes(s)) };
    },
    (x) => ({ ...x, steps: x.steps.slice(-6) }),
    (x) => ({
      ...x,
      dialogs: x.dialogs.map((dialog) => ({
        ...dialog,
        text: clip(dialog.text, 120),
      })),
    }),
    (x) => ({ ...x, consoleErrors: x.consoleErrors.slice(-2) }),
  ];
  let current: Digest = { ...d, steps: d.steps.slice(-MAX_STEPS) };
  let text = render(current);
  for (const cut of cuts) {
    if (text.length <= BUDGET) {
      return text;
    }
    current = cut(current);
    text = render(current);
  }
  while (text.length > BUDGET && current.steps.length > 0) {
    current = { ...current, steps: current.steps.slice(1) };
    text = render(current);
  }
  return text;
}

function render(d: Digest): string {
  const lines = [`OBRAZOVKA: ${d.screen}`];
  lines.push("KROKY (čas před otevřením hlášení):");
  if (d.steps.length === 0) {
    lines.push("žádné zaznamenané kroky");
  }
  const width = Math.max(
    0,
    ...d.steps.map((s) => String(seconds(s.atMs)).length),
  );
  for (const step of d.steps) {
    const time = `${String(seconds(step.atMs)).padStart(width)} s`;
    const what = step.kind === "click" ? `klik ${step.label}` : step.label;
    const count = step.count > 1 ? ` (${String(step.count)}×)` : "";
    const region = step.region === "" ? "" : ` [${step.region}]`;
    const effects = step.effects.map((effect) => ` → ${effect}`).join("");
    lines.push(`${time}  ${what}${count}${region}${effects}`);
  }
  if (d.afterLastStep !== null) {
    lines.push(
      `Po posledním kroku do konce záznamu (${String(d.afterLastStep.seconds)} s): ${d.afterLastStep.facts.join(", ")}.`,
    );
  }
  lines.push("STAV PŘI HLÁŠENÍ:");
  d.dialogs.forEach((dialog, index) => {
    const buttons = dialog.buttons.map((b) => ` [${b}]`).join("");
    const text = dialog.text === "" ? "" : `: ${dialog.text}`;
    lines.push(
      `${index === 0 ? "Dialog" : "Pod ním dialog"} „${dialog.title}“${text}${buttons}`,
    );
  });
  if (d.blank) {
    lines.push("Stránka je prázdná: nezobrazuje žádný text (bílá obrazovka).");
  }
  lines.push(
    `Aktivní okno: ${d.activeWindow === "" ? "žádné" : `„${d.activeWindow}“`}`,
  );
  if (d.patient !== "") {
    lines.push(`Pacient v záhlaví: „${d.patient}“`);
  }
  for (const error of d.errorTexts) {
    lines.push(`Chyba na obrazovce: „${error}“`);
  }
  for (const grid of d.emptyGrids) {
    lines.push(`Prázdná tabulka „${grid}“`);
  }
  lines.push("CHYBY:");
  lines.push(
    `Požadavky: ${
      d.requests.length === 0
        ? "žádné chybné ani pomalé"
        : d.requests
            .map((r) => `${requestText(r)} (${String(r.count)}×)`)
            .join("; ")
    }`,
  );
  lines.push(
    `Konzole: ${d.consoleErrors.length === 0 ? "žádné" : d.consoleErrors.join(" | ")}`,
  );
  return lines.join("\n");
}

// What the effects and the report-time state compare: dialogs, windows,
// the active window and the disabled controls, each keyed by node id.
interface View {
  dialogIds: number[];
  dialogs: Map<number, DigestDialog>;
  windows: Map<number, string>;
  activeId: number | null;
  active: string;
  patient: string;
  /** The buttons of the top dialog, else of the active window. */
  buttons: Map<number, { label: string; disabled: boolean }>;
}

function view(mirror: Mirror): View {
  const result: View = {
    dialogIds: [],
    dialogs: new Map(),
    windows: new Map(),
    activeId: null,
    active: "",
    patient: "",
    buttons: new Map(),
  };
  // In document order: a later dialog is on top.
  for (const id of descendants(mirror, rootOf(mirror))) {
    const node = mirror.get(id);
    if (node === undefined || node.tag === "#text") {
      continue;
    }
    const classes = (node.attrs.class ?? "").split(/\s+/);
    if (isDialog(node)) {
      result.dialogIds.push(id);
      result.dialogs.set(id, dialogOf(mirror, id));
    } else if (
      classes.includes("window") &&
      node.attrs["aria-label"] !== undefined
    ) {
      const title = node.attrs["aria-label"].trim();
      result.windows.set(id, title);
      if (classes.includes("is-active")) {
        result.activeId = id;
        result.active = title;
      }
    } else if (
      classes.includes("header__name") &&
      !classes.includes("is-empty")
    ) {
      result.patient = textOf(mirror, id);
    }
  }
  const scope = result.dialogIds.at(-1) ?? result.activeId;
  for (const id of scope === null ? [] : descendants(mirror, scope)) {
    const node = mirror.get(id);
    const disabled =
      node?.attrs.disabled !== undefined ||
      node?.attrs["aria-disabled"] === "true";
    if (node?.tag === "button") {
      result.buttons.set(id, { label: clickLabel(mirror, id), disabled });
    }
  }
  return result;
}

/** What changed from `before` to `after`, as effect texts. */
function effects(before: View, after: View): string[] {
  const result: string[] = [];
  for (const [id, title] of after.windows) {
    if (!before.windows.has(id)) {
      result.push(`okno „${title}“`);
    }
  }
  if (
    after.activeId !== null &&
    after.activeId !== before.activeId &&
    before.windows.has(after.activeId)
  ) {
    result.push(`okno „${after.active}“`);
  }
  for (const [id, title] of before.windows) {
    if (!after.windows.has(id)) {
      result.push(`zavřeno okno „${title}“`);
    }
  }
  for (const [id, { title }] of before.dialogs) {
    if (!after.dialogs.has(id)) {
      result.push(`zavřen dialog „${title}“`);
    }
  }
  // With its text: the message is the step's outcome, even once closed.
  for (const [id, { title, text }] of after.dialogs) {
    if (!before.dialogs.has(id)) {
      result.push(
        `dialog „${title}“${text === "" ? "" : `: ${clip(text, MAX_EFFECT_TEXT)}`}`,
      );
    }
  }
  const disabled = newlyDisabled(before, after);
  if (disabled.length > 0) {
    result.push(`zablokováno ${disabled.join(", ")}`);
  }
  return result;
}

/** Buttons enabled in `before` and disabled in `after`, at most two. */
function newlyDisabled(before: View, after: View): string[] {
  return [...after.buttons]
    .filter(
      ([id, b]) => b.disabled && before.buttons.get(id)?.disabled === false,
    )
    .slice(0, 2)
    .map(([, b]) => b.label);
}

function requestText({
  name,
  status,
  durationMs,
  pending,
}: Omit<DigestRequest, "count">): string {
  if (pending === true) {
    return `${name} bez odpovědi po ${String(seconds(durationMs))} s`;
  }
  if (status === 0) {
    return `${name} bez odpovědi`;
  }
  return status >= 400
    ? `${name} HTTP ${String(status)}`
    : `${name} pomalé (${String(seconds(durationMs))} s)`;
}

// Mirror maintenance.

/** Places a node (and its children) under `parent`, before `next` (null: last). */
function insert(
  mirror: Mirror,
  node: SnapshotNode,
  { parent, next }: { parent: number | null; next: number | null },
) {
  remove(mirror, node.id);
  const attrs: Record<string, string> = {};
  for (const [name, value] of Object.entries(node.attributes ?? {})) {
    if (value !== null && value !== undefined) {
      attrs[name] = value;
    }
  }
  let tag = "#node";
  if (node.type === 3) {
    tag = "#text";
  } else if (node.type === 2) {
    tag = (node.tagName ?? "").toLowerCase();
  }
  mirror.set(node.id, {
    tag,
    attrs,
    text: node.textContent ?? "",
    parent,
    children: [],
  });
  const siblings = parent === null ? undefined : mirror.get(parent)?.children;
  if (siblings !== undefined) {
    const at = next === null ? -1 : siblings.indexOf(next);
    siblings.splice(at === -1 ? siblings.length : at, 0, node.id);
  }
  for (const child of node.childNodes ?? []) {
    insert(mirror, child, { parent: node.id, next: null });
  }
}

function remove(mirror: Mirror, id: number) {
  const node = mirror.get(id);
  if (node === undefined) {
    return;
  }
  const siblings =
    node.parent === null ? undefined : mirror.get(node.parent)?.children;
  siblings?.splice(siblings.indexOf(id), 1);
  for (const child of descendants(mirror, id)) {
    mirror.delete(child);
  }
}

// Reading the mirror.

/** The node and everything under it, in document order. */
function descendants(mirror: Mirror, id: number | null): number[] {
  const result: number[] = [];
  const stack = id === null ? [] : [id];
  while (stack.length > 0) {
    const current = stack.pop() ?? 0;
    result.push(current);
    stack.push(...(mirror.get(current)?.children ?? []).toReversed());
  }
  return result;
}

function rootOf(mirror: Mirror): number | null {
  for (const [id, node] of mirror) {
    if (node.parent === null) {
      return id;
    }
  }
  return null;
}

function* ancestors(
  mirror: Mirror,
  id: number,
): Generator<[number, MirrorNode]> {
  let current: number | null = id;
  while (current !== null) {
    const node = mirror.get(current);
    if (node === undefined) {
      return;
    }
    yield [current, node];
    current = node.parent;
  }
}

const SKIPPED_TEXT = new Set([
  "head",
  "style",
  "script",
  "noscript",
  "select",
  "option",
  "textarea",
]);

/** The visible text under a node, spaces collapsed. */
function textOf(
  mirror: Mirror,
  id: number,
  skip: (node: MirrorNode) => boolean = () => false,
): string {
  const parts: string[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const node = mirror.get(stack.pop() ?? 0);
    if (
      node === undefined ||
      SKIPPED_TEXT.has(node.tag) ||
      isHidden(node) ||
      skip(node)
    ) {
      continue;
    }
    if (node.tag === "#text") {
      parts.push(node.text);
    }
    stack.push(...node.children.toReversed());
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function isHidden(node: MirrorNode): boolean {
  return (
    node.attrs.hidden !== undefined ||
    node.attrs["aria-hidden"] === "true" ||
    /display:\s*none/.test(node.attrs.style ?? "")
  );
}

function isDialog(node: MirrorNode): boolean {
  const role = node.attrs.role ?? "";
  return (
    (node.tag === "dialog" && node.attrs.open !== undefined) ||
    node.attrs["aria-modal"] === "true" ||
    role === "dialog" ||
    role === "alertdialog"
  );
}

function isRow(node: MirrorNode | undefined): boolean {
  return node !== undefined && (node.tag === "tr" || node.attrs.role === "row");
}

function isField(node: MirrorNode): boolean {
  const type = node.attrs.type ?? "text";
  const button = ["button", "submit", "reset", "image"].includes(type);
  return (
    node.tag === "select" ||
    node.tag === "textarea" ||
    (node.tag === "input" && !button)
  );
}

function insideTag(mirror: Mirror, id: number, tag: string): boolean {
  return [...ancestors(mirror, id)].some(([, node]) => node.tag === tag);
}

function hiddenOrTitlebar(mirror: Mirror, id: number): boolean {
  return [...ancestors(mirror, id)].some(
    ([, node]) =>
      isHidden(node) || (node.attrs.class ?? "").includes("titlebar"),
  );
}

function isErrorElement(node: MirrorNode): boolean {
  return (
    node.attrs.role === "alert" ||
    /(^|[\s_-])(error|warning|alert)/i.test(node.attrs.class ?? "")
  );
}

const TARGET_TAGS = new Set([
  "button",
  "a",
  "input",
  "select",
  "textarea",
  "tr",
  "td",
  "th",
  "label",
  "summary",
]);
const TARGET_ROLES = new Set([
  "button",
  "tab",
  "row",
  "gridcell",
  "menuitem",
  "option",
  "treeitem",
  "link",
  "checkbox",
  "radio",
]);

/** The control a click landed on: the clicked node or its nearest clickable ancestor. */
function targetOf(mirror: Mirror, id: number): number | null {
  for (const [ancestor, node] of ancestors(mirror, id)) {
    if (TARGET_TAGS.has(node.tag) || TARGET_ROLES.has(node.attrs.role ?? "")) {
      // A cell stands for its row.
      if (node.tag === "td" || node.attrs.role === "gridcell") {
        const row = [...ancestors(mirror, ancestor)].find(([, n]) => isRow(n));
        return row?.[0] ?? ancestor;
      }
      return ancestor;
    }
  }
  return null;
}

/** "„Uložit“" or "řádek „Novák Jan, Křápek Petr“". */
function clickLabel(mirror: Mirror, id: number): string {
  const node = mirror.get(id);
  if (node === undefined) {
    return "„?“";
  }
  if (isRow(node)) {
    // A row by its first cells with words (times and numbers say little),
    // else by its first cells.
    const cells = node.children
      .map((cell) => textOf(mirror, cell))
      .filter((text) => text !== "");
    const worded = cells.filter((text) => /\p{L}{2}/u.test(text));
    const shown = (worded.length > 0 ? worded : cells).slice(0, 2);
    return `řádek „${clip(shown.join(", "), MAX_LABEL)}“`;
  }
  const own = textOf(mirror, id);
  const label =
    nonEmpty(node.attrs["aria-label"]) ??
    nonEmpty(own === "" ? undefined : clip(own, MAX_LABEL)) ??
    nonEmpty(node.attrs.title) ??
    nonEmpty(node.attrs.placeholder) ??
    nonEmpty(node.attrs.value) ??
    [...ancestors(mirror, id)]
      .slice(1)
      .map(
        ([, a]) => nonEmpty(a.attrs["aria-label"]) ?? nonEmpty(a.attrs.title),
      )
      .find((text) => text !== undefined) ??
    "?";
  return `„${label.trim()}“`;
}

function nonEmpty(text: string | undefined): string | undefined {
  return text === undefined || text.trim() === "" ? undefined : text.trim();
}

/** The nearest labelled area around a node, short of its window. */
function regionOf(mirror: Mirror, id: number): string {
  for (const [ancestor, node] of [...ancestors(mirror, id)].slice(1)) {
    if (isDialog(node)) {
      return `dialog „${dialogTitle(mirror, ancestor)}“`;
    }
    if ((node.attrs.class ?? "").split(/\s+/).includes("window")) {
      return "";
    }
    // A label without words ("1 00:00 00:20") does not name an area.
    const label = nonEmpty(node.attrs["aria-label"]);
    if (label !== undefined && /\p{L}{2}/u.test(label)) {
      return clip(label, MAX_LABEL);
    }
  }
  return "";
}

/** A dialog's heading if it has one (Chameleon's "Varování"), else its label. */
function dialogTitle(mirror: Mirror, id: number): string {
  for (const child of descendants(mirror, id)) {
    const node = mirror.get(child);
    if (
      node !== undefined &&
      /(^|\s|_)heading(\s|$)|__heading/.test(node.attrs.class ?? "")
    ) {
      return textOf(mirror, child);
    }
  }
  const node = mirror.get(id);
  return nonEmpty(node?.attrs["aria-label"]) ?? "?";
}

function dialogOf(mirror: Mirror, id: number): DigestDialog {
  const title = dialogTitle(mirror, id);
  const buttons: string[] = [];
  for (const child of descendants(mirror, id)) {
    const node = mirror.get(child);
    if (node?.tag === "button" && !hiddenOrTitlebar(mirror, child)) {
      buttons.push(clickLabel(mirror, child).replace(/^„|“$/g, ""));
    }
  }
  const text = textOf(
    mirror,
    id,
    (node) =>
      node.tag === "button" || /titlebar|heading/.test(node.attrs.class ?? ""),
  );
  return { title, text: clip(text, 200), buttons };
}

/** A field's label: its <label> without the value, else aria-label, else placeholder. */
function fieldLabel(mirror: Mirror, id: number): string {
  const node = mirror.get(id);
  const elementId = node?.attrs.id;
  for (const [ancestor, a] of ancestors(mirror, id)) {
    if (a.tag === "label") {
      const text = textOf(mirror, ancestor);
      if (text !== "") {
        return clip(text, MAX_LABEL);
      }
    }
  }
  if (elementId !== undefined) {
    for (const [labelId, a] of mirror) {
      if (a.tag === "label" && a.attrs.for === elementId) {
        return clip(textOf(mirror, labelId), MAX_LABEL);
      }
    }
  }
  return clip(
    nonEmpty(node?.attrs["aria-label"]) ??
      nonEmpty(node?.attrs.placeholder) ??
      "?",
    MAX_LABEL,
  );
}

/** What a field shows: a select's option text, a checkbox's state, else the text. */
function fieldValue(
  mirror: Mirror,
  node: MirrorNode,
  text: string,
  isChecked: boolean,
): string {
  const type = node.attrs.type ?? "";
  if (type === "checkbox" || type === "radio") {
    return isChecked ? "zaškrtnuto" : "nezaškrtnuto";
  }
  if (node.tag === "select") {
    const option = node.children.find(
      (child) => mirror.get(child)?.attrs.value === text,
    );
    const label = option === undefined ? "" : textOf(mirror, option);
    return label === "" ? text : label;
  }
  return text;
}

function seconds(ms: number): number {
  return Math.round(ms / 1000);
}

/**
 * The event that marks the report moment: the recorder's last `report-open`
 * (an earlier one is a report window the user closed without sending), or
 * (older recordings) the first event on our own report UI, its blocked node.
 */
function reportEventOf(
  events: ReportInput["events"],
): ReportInput["events"][number] | undefined {
  return (
    events.findLast((event) => ReportOpenSchema.safeParse(event).success) ??
    events.find((event) => BlockedSchema.safeParse(event).success)
  );
}
const ReportOpenSchema = z.object({
  type: z.literal(5),
  data: z.object({ tag: z.literal("report-open") }),
});
const BlockedSchema = z.object({
  type: z.literal(3),
  data: z.object({ id: z.literal(-1) }),
});

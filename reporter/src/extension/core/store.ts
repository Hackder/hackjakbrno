import type { ReportInput } from "../../shared/report.ts";
import { screenTitle } from "./config.ts";
import { collectRecording, type Recording, sendReport } from "./transport.ts";

// The fields the user edits in the form, with their initial values. A new
// form field: add it to ReportInput, here, and to the form.
const EMPTY_FIELDS = { message: "" } satisfies Partial<ReportInput>;
export type DraftFields = Pick<ReportInput, keyof typeof EMPTY_FIELDS>;

/** The report being written: everything but the events, which the recording holds. */
export interface Draft extends Omit<ReportInput, "events"> {
  recording: Recording;
}

export type ReportState =
  | { status: "idle" }
  | { status: "opening" }
  | { status: "editing"; draft: Draft }
  | { status: "sending"; draft: Draft }
  | { status: "sent"; id: number }
  | { status: "failed"; draft: Draft; error: string };

export type Tab = "report" | "docs";

/** The support window: shown or hidden (it keeps its content), its tab, the report. */
export interface State {
  shown: boolean;
  tab: Tab;
  /** The NIS screen the window was last opened over (config's screenTitle). */
  screen: string;
  report: ReportState;
}

let state: State = {
  shown: false,
  tab: "report",
  screen: "",
  report: { status: "idle" },
};
const listeners = new Set<() => void>();

function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) {
    listener();
  }
}

export function getState(): State {
  return state;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shows the window on `tab`; the report tab starts a report if there is none. */
export function show(tab: Tab) {
  setState({ shown: true, tab, screen: screenTitle() });
  if (tab === "report" && state.report.status === "idle") {
    void startReport();
  }
}

/**
 * Hides the window, keeping the manuals as they were; not while a report is
 * being sent. The report is dropped: the next one needs a fresh recording.
 */
export function hide() {
  if (state.report.status !== "sending") {
    setState({ shown: false, report: { status: "idle" } });
  }
}

// The recording and the page are taken right away: the problem happened just
// before the click, and typing must not push it out of the buffer. Hiding
// while the recording is collected cancels the report.
async function startReport() {
  const opening: ReportState = { status: "opening" };
  setState({ report: opening });
  // Everything attached automatically, captured with the recording.
  const page = {
    pageUrl: location.href,
    pageTitle: document.title,
    userAgent: navigator.userAgent,
  };
  const recording = await collectRecording();
  if (state.report === opening) {
    setState({
      report: {
        status: "editing",
        draft: { ...EMPTY_FIELDS, ...page, recording },
      },
    });
  }
}

export function setDraft(patch: Partial<DraftFields>) {
  const { report } = state;
  if (report.status === "editing") {
    setState({
      report: { ...report, draft: { ...report.draft, ...patch } },
    });
  }
}

/** Sends the draft; from the form, or again after a failure. */
export async function submit() {
  const { report } = state;
  if (report.status !== "editing" && report.status !== "failed") {
    return;
  }
  const { draft } = report;
  const sending: ReportState = { status: "sending", draft };
  setState({ report: sending });
  const { recording, ...fields } = draft;
  const result = await sendReport({
    ...fields,
    message: fields.message.trim(),
    events: recording.events,
  });
  if (state.report === sending) {
    setState({
      report: result.ok
        ? { status: "sent", id: result.id }
        : { status: "failed", draft, error: result.message },
    });
  }
}

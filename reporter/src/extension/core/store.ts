import { browser } from "wxt/browser";

import type { ReportInput } from "../../shared/report.ts";
import { screenTitle } from "./config.ts";
import {
  ENGINES,
  type EngineName,
  EngineNameSchema,
  type Take,
} from "./dictation.ts";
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

/** Speech being dictated into the report's text; `since` is performance.now(). */
export type DictationState =
  | { status: "off" }
  | { status: "starting" }
  | { status: "listening"; take: Take; since: number; partial: string }
  | { status: "transcribing" }
  | { status: "failed"; error: string };

/** The support window: shown or hidden (it keeps its content), its tab, the report. */
export interface State {
  shown: boolean;
  tab: Tab;
  /** The NIS screen the window was last opened over (config's screenTitle). */
  screen: string;
  report: ReportState;
  /** The dictation engine of the form's switch, from extension storage. */
  engine: EngineName;
  dictation: DictationState;
}

let state: State = {
  shown: false,
  tab: "report",
  screen: "",
  report: { status: "idle" },
  engine: "whisper",
  dictation: { status: "off" },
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
    if (state.dictation.status === "listening") {
      state.dictation.take.cancel();
    }
    setState({
      shown: false,
      report: { status: "idle" },
      dictation: { status: "off" },
    });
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
  const dictating =
    state.dictation.status !== "off" && state.dictation.status !== "failed";
  if (dictating) {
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

// Dictation

// The engine setting is in extension storage, so every NIS tab follows it.
const ENGINE_KEY = "dictationEngine";
const DICTATION_LIMIT_MS = 60_000;

// A missing or unknown stored value is the default.
const StoredEngineSchema = EngineNameSchema.catch("whisper");
void browser.storage.local.get(ENGINE_KEY).then((items) => {
  setState({ engine: StoredEngineSchema.parse(items[ENGINE_KEY]) });
});
browser.storage.local.onChanged.addListener((changes) => {
  const change = changes[ENGINE_KEY];
  if (change !== undefined) {
    setState({ engine: StoredEngineSchema.parse(change.newValue) });
  }
});

export async function setEngine(engine: EngineName) {
  await browser.storage.local.set({ [ENGINE_KEY]: engine });
}

/**
 * Starts a dictation, or finishes the one being recorded and appends its text
 * to the report's. Hiding the window while it runs drops it.
 */
export async function toggleDictation() {
  const { dictation } = state;
  switch (dictation.status) {
    case "off":
    case "failed": {
      // Open the microphone; the live text goes to the take still listening.
      const starting: DictationState = { status: "starting" };
      setState({ dictation: starting });
      let take: Take | undefined;
      const started = await ENGINES[state.engine].start((partial) => {
        const current = state.dictation;
        if (current.status === "listening" && current.take === take) {
          setState({ dictation: { ...current, partial } });
        }
      });
      if (state.dictation !== starting) {
        if (started.ok) {
          started.value.cancel();
        }
        return;
      }
      if (!started.ok) {
        setState({ dictation: { status: "failed", error: started.error } });
        return;
      }
      // Listen; finished by itself after the limit.
      const listening = started.value;
      take = listening;
      setState({
        dictation: {
          status: "listening",
          take: listening,
          since: performance.now(),
          partial: "",
        },
      });
      setTimeout(() => {
        const current = state.dictation;
        if (current.status === "listening" && current.take === listening) {
          void toggleDictation();
        }
      }, DICTATION_LIMIT_MS);
      return;
    }
    case "listening": {
      // Get the text and append it after a space.
      const transcribing: DictationState = { status: "transcribing" };
      setState({ dictation: transcribing });
      const result = await dictation.take.stop();
      if (state.dictation !== transcribing) {
        return;
      }
      if (!result.ok || result.value === "") {
        const error = result.ok
          ? "Nebyla rozpoznána žádná řeč. Zkuste mluvit blíž k mikrofonu."
          : result.error;
        setState({ dictation: { status: "failed", error } });
        return;
      }
      const { report } = state;
      if (report.status === "editing") {
        const message = report.draft.message.trimEnd();
        setDraft({
          message: message === "" ? result.value : `${message} ${result.value}`,
        });
      }
      setState({ dictation: { status: "off" } });
      return;
    }
    case "starting":
    case "transcribing":
      return;
  }
}

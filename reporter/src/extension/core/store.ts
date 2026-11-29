import { browser } from "wxt/browser";

import type { ClientConfig } from "../../shared/config.ts";
import { type HintResponse, UNAVAILABLE } from "../../shared/hint.ts";
import {
  AttachmentTypeSchema,
  type HintRequest,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  type ReportInput,
} from "../../shared/report.ts";
import {
  ENGINES,
  type EngineName,
  EngineNameSchema,
  type Take,
} from "./dictation.ts";
import { type NisFacts, nisFacts, screenTitle, userAudiences } from "./nis.ts";
import {
  collectRecording,
  extensionAlive,
  holdRecording,
  loadConfig,
  type Recording,
  requestHint,
  sendReport,
  waitForTicket,
} from "./transport.ts";

// The fields the user edits in the form, with their initial values. A new
// form field: add it to ReportInput, here, and to the form.
const EMPTY_FIELDS = {
  message: "",
  attachments: [],
} satisfies Partial<ReportInput>;
export type DraftFields = Pick<ReportInput, keyof typeof EMPTY_FIELDS>;

/**
 * The report being written: everything but the events, which the
 * recording holds, and the hint, which is the suggestion shown.
 */
export interface Draft extends Omit<ReportInput, "events" | "hint"> {
  /** The recorder's held buffer, as last collected. */
  recording: Recording;
  /** performance.now() when the report was opened. */
  opened: number;
}

export type ReportState =
  | { status: "idle" }
  | { status: "opening" }
  | { status: "editing"; draft: Draft }
  | { status: "sending"; draft: Draft }
  // `ticket`: the ALVAO ticket number; undefined while the server waits for
  // it, null when it did not come (the confirmation shows `id` then).
  | { status: "sent"; id: number; ticket?: string | null }
  | { status: "failed"; draft: Draft; error: string };

export type Tab = "report" | "docs";

/**
 * The help suggestion of the report being written (or just sent): being
 * asked for (again: the answer shown so far stays, as `previous`), the
 * server's answer (`solved` once the user says whether it helped), or no
 * answer at all.
 */
export type Suggestion =
  | { status: "off" }
  | { status: "loading"; previous: HintResponse | undefined }
  | { status: "done"; response: HintResponse; solved: boolean | undefined }
  | { status: "failed" };

/**
 * Speech being dictated into the report's text: `since` is performance.now()
 * at the start, `heard` whether any text came yet, `stopped` the take's
 * stop().
 */
export type DictationState =
  | { status: "off" }
  | { status: "starting" }
  | {
      status: "listening";
      take: Take;
      since: number;
      partial: string;
      heard: boolean;
    }
  | {
      status: "transcribing";
      take: Take;
      heard: boolean;
      stopped: Promise<void>;
    }
  | { status: "failed"; error: string };

/** The support window: shown or hidden (it keeps its content), its tab, the report. */
export interface State {
  shown: boolean;
  tab: Tab;
  /** The NIS screen the window was last opened over (nis.ts). */
  screen: string;
  /** The manuals' audiences the user's role prefers, best first (nis.ts). */
  audiences: string[];
  report: ReportState;
  /** The dictation engine of the form's switch, from extension storage. */
  engine: EngineName;
  /** The engines the server's settings allow, in the switch's order. */
  engines: EngineName[];
  /** Whether the server's settings let reports take images. */
  attachments: boolean;
  /** When the report asks for a help suggestion (the server's settings). */
  hintMode: ClientConfig["hint"];
  suggestion: Suggestion;
  dictation: DictationState;
}

let state: State = {
  shown: false,
  tab: "report",
  screen: "",
  audiences: [],
  report: { status: "idle" },
  engine: "whisper",
  // The server's default, until it tells otherwise.
  engines: ["google"],
  attachments: true,
  hintMode: "off",
  suggestion: { status: "off" },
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
  setState({
    shown: true,
    tab,
    screen: screenTitle(),
    audiences: userAudiences(),
  });
  if (tab === "report" && state.report.status === "idle") {
    void startReport();
  } else {
    void refreshRecording();
  }
}

/**
 * Hides the window and keeps everything: the report, its recording and a
 * running dictation. A sent report's confirmation is done with.
 */
export function minimize() {
  if (state.report.status === "sent") {
    stopHint();
  }
  setState({
    shown: false,
    report: state.report.status === "sent" ? { status: "idle" } : state.report,
  });
}

/**
 * Hides the window and drops the report: the dictation stops and the
 * recorder goes back to its rolling buffer. Not while it is being sent.
 */
export function discard() {
  if (state.report.status !== "sending") {
    // A dictation still starting sees it is off and stops itself.
    const { dictation } = state;
    if (
      dictation.status === "listening" ||
      dictation.status === "transcribing"
    ) {
      dictation.take.cancel();
    }
    holdRecording(false);
    stopHint();
    setState({
      shown: false,
      report: { status: "idle" },
      dictation: { status: "off" },
    });
  }
}

// The recorder holds its buffer from the click on: the problem happened just
// before it, and the user may go on showing it in the NIS while writing. The
// server's config comes meanwhile, so the form shows the allowed dictation
// and attachments at once; with the hint setting on "open", the help
// suggestion is asked for right away, from the recording alone. Discarding
// while the recording is collected cancels the report.
async function startReport() {
  const opening: ReportState = { status: "opening" };
  setState({ report: opening, suggestion: { status: "off" } });
  holdRecording(true);
  const opened = performance.now();
  const [recording, config] = await Promise.all([
    collectRecording(),
    loadConfig(),
  ]);
  if (state.report === opening) {
    // Everything attached automatically, captured with the recording: what
    // the page shows of the NIS session and the open patient (nis.ts).
    const page = {
      pageUrl: location.href,
      userAgent: navigator.userAgent,
      ...pageFacts(),
    };
    const allowed = config?.dictation;
    setState({
      engines:
        allowed === undefined
          ? state.engines
          : EngineNameSchema.options.filter((name) => allowed[name]),
      attachments: config?.attachments ?? state.attachments,
      hintMode: config?.hint ?? state.hintMode,
      report: {
        status: "editing",
        draft: {
          ...EMPTY_FIELDS,
          ...page,
          recording,
          opened,
        },
      },
    });
    if (state.hintMode === "open") {
      const { pageUrl, pageTitle } = page;
      void askHint({ pageUrl, pageTitle, message: "" });
    }
  }
}

type PageFacts = NisFacts & Required<Pick<ReportInput, "pageTitle">>;

/** The last read that found the NIS session (its user or version). */
let lastFacts: PageFacts | undefined;

// What the report reads off the page. A page without the NIS session (no
// user, no version) is not working, e.g. Chameleon crashed to a blank page
// before the report opened: the last read that had it stands in. With the
// session the page is read as it is, so no patient open is no patient.
function pageFacts(): PageFacts {
  const facts = { pageTitle: screenTitle(), ...nisFacts() };
  if (facts.nisUser === "" && facts.nisVersion === "") {
    return lastFacts ?? facts;
  }
  lastFacts = facts;
  return facts;
}

const PAGE_READ_MS = 2000;

/**
 * Keeps the page's facts remembered while the NIS works, for a report
 * opened after it broke; stops once the extension is reloaded under the
 * page. A read every 2 s is a few querySelector calls; a MutationObserver
 * would run on every change of a busy page.
 */
export function rememberPage() {
  const timer = setInterval(() => {
    if (extensionAlive()) {
      pageFacts();
    } else {
      clearInterval(timer);
    }
  }, PAGE_READ_MS);
}

// While the form is shown, what it says about the recording follows the
// recorder's growing buffer.
const RECORDING_REFRESH_MS = 2000;
setInterval(() => void refreshRecording(), RECORDING_REFRESH_MS);

async function refreshRecording() {
  const { report } = state;
  if (!state.shown || report.status !== "editing") {
    return;
  }
  const recording = await collectRecording();
  const current = state.report;
  if (
    current.status === "editing" &&
    current.draft.opened === report.draft.opened
  ) {
    setState({
      report: { ...current, draft: { ...current.draft, recording } },
    });
  }
}

export function setDraft(patch: Partial<DraftFields>) {
  const { report } = state;
  if (report.status === "editing") {
    setState({
      report: { ...report, draft: { ...report.draft, ...patch } },
    });
    if (patch.message !== undefined && state.hintMode === "open") {
      scheduleHint();
    }
  }
}

/**
 * Adds image files (pasted, dropped, picked) to the draft, as many as the
 * limits allow; returns why the others were left out, or "".
 */
export async function addAttachments(files: File[]): Promise<string> {
  const errors = new Set<string>();
  const added: ReportInput["attachments"] = [];
  for (const file of files) {
    const type = AttachmentTypeSchema.safeParse(file.type);
    if (!type.success) {
      errors.add("Jen obrázky (PNG, JPEG, WebP, GIF).");
    } else if (file.size > MAX_ATTACHMENT_BYTES) {
      errors.add(
        `Obrázek nad ${String(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB.`,
      );
    } else {
      const dataBase64 = new Uint8Array(await file.arrayBuffer()).toBase64();
      added.push({ name: file.name, type: type.data, dataBase64 });
    }
  }
  // The draft as it is now, after the files were read.
  const { report } = state;
  if (report.status !== "editing" || !state.attachments) {
    return "";
  }
  const { attachments } = report.draft;
  const room = MAX_ATTACHMENTS - attachments.length;
  if (added.length > room) {
    errors.add(`Nejvýše ${String(MAX_ATTACHMENTS)} obrázků.`);
  }
  setDraft({ attachments: [...attachments, ...added.slice(0, room)] });
  return [...errors].join(" ");
}

export function removeAttachment(index: number) {
  const { report } = state;
  if (report.status === "editing") {
    setDraft({
      attachments: report.draft.attachments.filter((_, at) => at !== index),
    });
  }
}

/**
 * Sends the draft; from the form, or again after a failure. A running
 * dictation finishes first, so its text goes with the report; one still
 * starting is dropped (it sees it is off and stops itself).
 */
export async function submit() {
  const { report: before } = state;
  if (before.status !== "editing" && before.status !== "failed") {
    return;
  }
  if (state.dictation.status === "starting") {
    setState({ dictation: { status: "off" } });
  }
  await finishDictation();
  // The draft with the dictated text; a second click meanwhile sees it sending.
  const { report } = state;
  if (report.status !== "editing" && report.status !== "failed") {
    return;
  }
  // The suggestion shown goes with the report; one still coming is dropped.
  stopHint();
  if (state.suggestion.status === "loading") {
    const { previous } = state.suggestion;
    setState({
      suggestion:
        previous === undefined
          ? { status: "off" }
          : { status: "done", response: previous, solved: undefined },
    });
  }
  const { suggestion } = state;
  // The recording up to now; once the report is in, the recorder lets go.
  const sending: ReportState = { status: "sending", draft: report.draft };
  setState({ report: sending });
  const draft = { ...report.draft, recording: await collectRecording() };
  const { recording, opened: _, ...fields } = draft;
  const message = fields.message.trim();
  const result = await sendReport({
    ...fields,
    message,
    events: recording.events,
    hint: suggestion.status === "done" ? suggestion.response : undefined,
  });
  if (result.ok) {
    holdRecording(false);
  }
  if (state.report === sending) {
    if (!result.ok) {
      setState({ report: { status: "failed", draft, error: result.message } });
    } else {
      // The ALVAO ticket's number follows once the server has it.
      const sent: ReportState = { status: "sent", id: result.id };
      void waitForTicket(result.id).then((ticket) => {
        if (state.report === sent) {
          setState({ report: { ...sent, ticket } });
        }
      });
      // The confirmation shows a suggestion only with the setting on "sent".
      setState({ report: sent, suggestion: { status: "off" } });
      if (state.hintMode === "sent") {
        const { pageUrl, pageTitle } = fields;
        void askHint({ pageUrl, pageTitle, message });
      }
    }
  }
}

// Help suggestion (shared/hint.ts)

/** A pause in typing this long asks again, with the text. */
const HINT_PAUSE_MS = 2000;
let hintTimer: ReturnType<typeof setTimeout> | undefined;
/** The one request in flight. */
let hintController: AbortController | undefined;
/** The text the last suggestion was asked for. */
let hintMessage: string | undefined;

/** Cancels a suggestion due or in flight; what is shown stays. */
function stopHint() {
  clearTimeout(hintTimer);
  hintController?.abort();
  hintController = undefined;
  hintMessage = undefined;
}

// Asks once the user stops typing, unless the text is what was asked for;
// never from a cache: the manuals change.
function scheduleHint() {
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    const { report } = state;
    if (
      report.status === "editing" &&
      report.draft.message.trim() !== hintMessage
    ) {
      const { pageUrl, pageTitle, message } = report.draft;
      void askHint({ pageUrl, pageTitle, message: message.trim() });
    }
  }, HINT_PAUSE_MS);
}

/**
 * How long the hint waits for the page's requests in flight: one answering
 * as the window opens (the error the user reports) goes in with its
 * outcome, not as a hang, which the server takes for a fault of the system.
 */
const HINT_SETTLE_MS = 1500;

// Asks for a suggestion with the recording as it is now (requests in
// flight settled) and the user's role's audiences; the previous request is
// aborted, and only the latest one's answer is shown.
async function askHint(request: Omit<HintRequest, "events" | "audiences">) {
  stopHint();
  const controller = new AbortController();
  hintController = controller;
  hintMessage = request.message;
  const { suggestion } = state;
  let previous: HintResponse | undefined;
  if (suggestion.status === "done") {
    previous = suggestion.response;
  } else if (suggestion.status === "loading") {
    previous = suggestion.previous;
  }
  setState({ suggestion: { status: "loading", previous } });
  const { events } = await collectRecording(HINT_SETTLE_MS);
  if (hintController !== controller) {
    return;
  }
  const response = await requestHint(
    { ...request, events, audiences: state.audiences },
    controller.signal,
  );
  if (hintController === controller) {
    hintController = undefined;
    // No answer from the server or the worker: the quiet "no suggestion";
    // "failed" (refresh the page) only once the extension is gone.
    let suggestion: Suggestion = { status: "failed" };
    if (response !== undefined || extensionAlive()) {
      suggestion = {
        status: "done",
        response: response ?? UNAVAILABLE,
        solved: undefined,
      };
    }
    setState({ suggestion });
  }
}

/** The answer to "Pomohlo to?"; solved, closing does not ask first. */
export function setSolved(solved: boolean) {
  const { suggestion } = state;
  if (suggestion.status === "done") {
    setState({ suggestion: { ...suggestion, solved } });
  }
}

// Dictation

// The engine setting is in extension storage, so every NIS tab follows it.
const ENGINE_KEY = "dictationEngine";

// A missing or unknown stored value is the default.
const StoredEngineSchema = EngineNameSchema.catch("whisper");
// A page whose extension was reloaded keeps the default engine.
if (extensionAlive()) {
  browser.storage.local
    .get(ENGINE_KEY)
    .then((items) => {
      setState({ engine: StoredEngineSchema.parse(items[ENGINE_KEY]) });
    })
    .catch(() => undefined);
  browser.storage.local.onChanged.addListener((changes) => {
    const change = changes[ENGINE_KEY];
    if (change !== undefined) {
      setState({ engine: StoredEngineSchema.parse(change.newValue) });
    }
  });
}

// Once the extension is reloaded under the page its storage throws; the
// switch then stays as it is (the window says to refresh the page).
export async function setEngine(engine: EngineName) {
  try {
    await browser.storage.local.set({ [ENGINE_KEY]: engine });
  } catch {
    return;
  }
}

/**
 * The engine dictation uses: the user's if the settings allow it, else the
 * allowed one; undefined when they allow none.
 */
export function dictationEngine({
  engine,
  engines,
}: State): EngineName | undefined {
  return engines.includes(engine) ? engine : engines[0];
}

/** The dictation's state while `take` runs, else undefined. */
function running(take: Take | undefined) {
  const { dictation } = state;
  switch (dictation.status) {
    case "listening":
    case "transcribing":
      return dictation.take === take ? dictation : undefined;
    case "off":
    case "starting":
    case "failed":
      return undefined;
  }
}

/** Appends dictated text to the report's, after a space. */
function appendText(text: string) {
  const { report } = state;
  if (report.status === "editing") {
    const message = report.draft.message.trimEnd();
    setDraft({ message: message === "" ? text : `${message} ${text}` });
  }
}

/**
 * Starts a dictation, or finishes the running one. Its text goes into the
 * report's as it is recognised; it runs until finished or dropped.
 */
export async function toggleDictation() {
  const { dictation } = state;
  switch (dictation.status) {
    case "off":
    case "failed": {
      // Open the microphone; only the take still running changes anything.
      const engine = dictationEngine(state);
      if (engine === undefined) {
        return;
      }
      const starting: DictationState = { status: "starting" };
      setState({ dictation: starting });
      let take: Take | undefined;
      const started = await ENGINES[engine].start({
        text(text) {
          const current = running(take);
          if (current !== undefined) {
            appendText(text);
            setState({ dictation: { ...current, heard: true } });
          }
        },
        partial(partial) {
          const current = running(take);
          if (current?.status === "listening") {
            setState({ dictation: { ...current, partial } });
          }
        },
        failed(error) {
          if (running(take) !== undefined) {
            setState({ dictation: { status: "failed", error } });
          }
        },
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
      take = started.value;
      setState({
        dictation: {
          status: "listening",
          take,
          since: performance.now(),
          partial: "",
          heard: false,
        },
      });
      return;
    }
    case "listening":
      await finishDictation();
      return;
    case "starting":
    case "transcribing":
      return;
  }
}

/** Finishes the running dictation; resolves once its last text is in the report's. */
async function finishDictation() {
  const { dictation } = state;
  if (dictation.status === "transcribing") {
    await dictation.stopped;
    return;
  }
  if (dictation.status !== "listening") {
    return;
  }
  // The last text comes in; no text at all is an error.
  const { take, heard } = dictation;
  const stopped = take.stop();
  setState({ dictation: { status: "transcribing", take, heard, stopped } });
  await stopped;
  const current = running(take);
  if (current !== undefined) {
    setState({
      dictation: current.heard
        ? { status: "off" }
        : {
            status: "failed",
            error:
              "Nebyla rozpoznána žádná řeč. Zkuste mluvit blíž k mikrofonu.",
          },
    });
  }
}

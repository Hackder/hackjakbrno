import { collectRecording, type Recording, sendReport } from "./transport.ts";

/** What the user is reporting; captured when the form opens. */
export interface Draft {
  message: string;
  recording: Recording;
  pageUrl: string;
  pageTitle: string;
}

export type ReportState =
  | { status: "closed" }
  | { status: "editing"; draft: Draft }
  | { status: "sending"; draft: Draft }
  | { status: "sent"; id: number }
  | { status: "failed"; draft: Draft; error: string };

let state: ReportState = { status: "closed" };
const listeners = new Set<() => void>();

function setState(next: ReportState) {
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getState(): ReportState {
  return state;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The recording is taken right away: the problem happened just before the
// click, and typing must not push it out of the buffer.
let opening = false;
export async function open() {
  if (state.status !== "closed" || opening) {
    return;
  }
  opening = true;
  const recording = await collectRecording();
  opening = false;
  setState({
    status: "editing",
    draft: {
      message: "",
      recording,
      pageUrl: location.href,
      pageTitle: document.title,
    },
  });
}

export function close() {
  setState({ status: "closed" });
}

export function setMessage(message: string) {
  if (state.status === "editing") {
    setState({ ...state, draft: { ...state.draft, message } });
  }
}

/** Sends the draft; from the form, or again after a failure. */
export async function submit() {
  if (state.status !== "editing" && state.status !== "failed") {
    return;
  }
  const draft = state.draft;
  setState({ status: "sending", draft });
  const result = await sendReport({
    message: draft.message.trim(),
    pageUrl: draft.pageUrl,
    pageTitle: draft.pageTitle,
    userAgent: navigator.userAgent,
    events: draft.recording.events,
  });
  setState(
    result.ok
      ? { status: "sent", id: result.id }
      : { status: "failed", draft, error: result.message },
  );
}

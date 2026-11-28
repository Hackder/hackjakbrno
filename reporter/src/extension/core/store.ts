import type { ReportInput } from "../../shared/report.ts";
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
  | { status: "closed" }
  | { status: "opening" }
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

// The recording and the page are taken right away: the problem happened just
// before the click, and typing must not push it out of the buffer. Closing
// while the recording is collected cancels the opening.
export async function open() {
  if (state.status !== "closed") {
    return;
  }
  const opening: ReportState = { status: "opening" };
  setState(opening);
  // Everything attached automatically, captured with the recording.
  const page = {
    pageUrl: location.href,
    pageTitle: document.title,
    userAgent: navigator.userAgent,
  };
  const recording = await collectRecording();
  // Read through getState: TypeScript keeps the narrowing from before the await.
  if (getState() === opening) {
    setState({
      status: "editing",
      draft: { ...EMPTY_FIELDS, ...page, recording },
    });
  }
}

/** Closes the window; not while a report is being sent. */
export function close() {
  if (state.status !== "sending") {
    setState({ status: "closed" });
  }
}

export function setDraft(patch: Partial<DraftFields>) {
  if (state.status === "editing") {
    setState({ ...state, draft: { ...state.draft, ...patch } });
  }
}

/** Sends the draft; from the form, or again after a failure. */
export async function submit() {
  if (state.status !== "editing" && state.status !== "failed") {
    return;
  }
  const { draft } = state;
  const sending: ReportState = { status: "sending", draft };
  setState(sending);
  const { recording, ...fields } = draft;
  const result = await sendReport({
    ...fields,
    message: fields.message.trim(),
    events: recording.events,
  });
  if (getState() === sending) {
    setState(
      result.ok
        ? { status: "sent", id: result.id }
        : { status: "failed", draft, error: result.message },
    );
  }
}

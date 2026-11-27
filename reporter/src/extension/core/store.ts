import { collectEvents, sendReport } from "./transport.ts";

export type ReportState =
  | { status: "closed" }
  | { status: "open" }
  | { status: "sending" }
  | { status: "sent"; id: number }
  | { status: "failed"; message: string };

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

export function open() {
  setState({ status: "open" });
}

export function close() {
  setState({ status: "closed" });
}

export async function submit(message: string) {
  setState({ status: "sending" });
  const events = await collectEvents();
  if (events === undefined) {
    setState({
      status: "failed",
      message:
        "Záznam práce není k dispozici. Obnovte stránku a zkuste to znovu.",
    });
    return;
  }
  const result = await sendReport({
    message,
    pageUrl: location.href,
    pageTitle: document.title,
    userAgent: navigator.userAgent,
    events,
  });
  setState(
    result.ok
      ? { status: "sent", id: result.id }
      : { status: "failed", message: result.message },
  );
}

import { useEffect, useRef, useState } from "preact/hooks";

import {
  close,
  getState,
  open,
  type ReportState,
  submit,
  subscribe,
} from "../core/store.ts";

function useReportState(): ReportState {
  const [state, setState] = useState(getState());
  useEffect(() => subscribe(() => setState(getState())), []);
  return state;
}

export function App() {
  const state = useReportState();
  return (
    <div class="root">
      {state.status === "closed" ? null : <Panel state={state} />}
      <button
        type="button"
        class="trigger"
        aria-expanded={state.status !== "closed"}
        onClick={state.status === "closed" ? open : close}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 1.5 15 14H1z" />
          <path class="mark" d="M8 6v3.5M8 11.5v.5" />
        </svg>
        Nahlásit problém
      </button>
    </div>
  );
}

interface PanelProps {
  state: Exclude<ReportState, { status: "closed" }>;
}

function Panel({ state }: PanelProps) {
  const [message, setMessage] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  useEffect(() => textarea.current?.focus(), []);

  const sending = state.status === "sending";
  return (
    <dialog class="panel" open aria-label="Nahlásit problém">
      {state.status === "sent" ? (
        <>
          <h2>Hlášení odesláno</h2>
          <p>IT oddělení ho eviduje pod číslem {state.id}. Děkujeme.</p>
          <div class="actions">
            <button type="button" class="primary" onClick={close}>
              Zavřít
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit(message);
          }}
        >
          <h2>Nahlásit problém</h2>
          <p>
            IT uvidí, co se na obrazovce dělo poslední dvě minuty, včetně chyb
            systému.
          </p>
          <textarea
            ref={textarea}
            rows={4}
            placeholder="Co se pokazilo? (nepovinné)"
            value={message}
            disabled={sending}
            onInput={(event) => setMessage(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                close();
              }
            }}
          />
          {state.status === "failed" ? (
            <p class="error">{state.message}</p>
          ) : null}
          <div class="actions">
            <button type="button" onClick={close} disabled={sending}>
              Zrušit
            </button>
            <button type="submit" class="primary" disabled={sending}>
              {sending ? "Odesílám…" : "Odeslat hlášení"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

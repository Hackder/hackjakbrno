import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import {
  close,
  type Draft,
  getState,
  open,
  type ReportState,
  setDraft,
  submit,
  subscribe,
} from "../core/store.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Window } from "./Window.tsx";

// The look of Chameleon itself: a button in the empty footer of its left
// menu, and the form in Chameleon's window frame above it.

function useReportState(): ReportState {
  const [state, setState] = useState(getState());
  useEffect(() => subscribe(() => setState(getState())), []);
  return state;
}

/** Focuses the element once it is mounted. */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}

const SUBMIT_KEY = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl";

export function App() {
  const state = useReportState();
  const trigger = useRef<HTMLButtonElement>(null);
  const shown = state.status !== "closed" && state.status !== "opening";
  return (
    <>
      {shown ? (
        <ReportWindow
          state={state}
          onUnmount={() => trigger.current?.focus()}
        />
      ) : null}
      <div class="dock">
        <button
          ref={trigger}
          type="button"
          class="dock-button"
          aria-expanded={shown}
          onClick={() => (state.status === "closed" ? void open() : close())}
        >
          <Icon name="warning" size={18} />
          Nahlásit problém
        </button>
      </div>
    </>
  );
}

type OpenState = Exclude<ReportState, { status: "closed" | "opening" }>;

interface ReportWindowProps {
  state: OpenState;
  /** Gives focus back to the dock button when the window closes. */
  onUnmount: () => void;
}

function ReportWindow({ state, onUnmount }: ReportWindowProps) {
  const unmount = useRef(onUnmount);
  useEffect(() => () => unmount.current(), []);
  const frame = FRAMES[state.status];
  return (
    <Window
      title={frame.title}
      icon={frame.icon}
      onClose={state.status === "sending" ? undefined : close}
    >
      <WindowContent state={state} />
    </Window>
  );
}

const FRAMES = {
  editing: { icon: "warning", title: "Nahlásit problém" },
  sending: { icon: "warning", title: "Nahlásit problém | Odesílám" },
  sent: { icon: "check", title: "Nahlásit problém | Odesláno" },
  failed: { icon: "warning", title: "Nahlásit problém | Neodesláno" },
} satisfies Record<OpenState["status"], { icon: IconName; title: string }>;

interface WindowContentProps {
  state: OpenState;
}

function WindowContent({ state }: WindowContentProps) {
  switch (state.status) {
    case "editing":
    case "sending":
      return (
        <ReportForm draft={state.draft} sending={state.status === "sending"} />
      );
    case "sent":
      return <Sent id={state.id} />;
    case "failed":
      return <Failed error={state.error} />;
  }
}

interface ReportFormProps {
  draft: Draft;
  sending: boolean;
}

function ReportForm({ draft, sending }: ReportFormProps) {
  const textarea = useFocusOnMount<HTMLTextAreaElement>();
  return (
    <div class="modal__body">
      <p class="prompt">Co se stalo? Stačí jedna věta.</p>
      <textarea
        ref={textarea}
        class="text"
        aria-label="Popis problému"
        value={draft.message}
        disabled={sending}
        onInput={(event) => setDraft({ message: event.currentTarget.value })}
        onKeyDown={(event) => {
          const modifier = event.ctrlKey || event.metaKey;
          if (event.key === "Enter" && modifier) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <Attachments draft={draft} />
      <div class="dialog-buttons">
        <button
          type="button"
          class="action-button action-button--green"
          disabled={sending}
          onClick={() => void submit()}
        >
          <Icon name="send" size={22} />
          {sending ? "Odesílám…" : `${SUBMIT_KEY}+Enter – Odeslat`}
        </button>
      </div>
    </div>
  );
}

interface AttachmentsProps {
  draft: Draft;
}

function Attachments({ draft }: AttachmentsProps) {
  const { recording } = draft;
  const errors = [
    recording.failedRequests > 0
      ? `neúspěšné požadavky ${String(recording.failedRequests)}×`
      : "",
    recording.consoleErrors > 0
      ? `chyby v konzoli ${String(recording.consoleErrors)}×`
      : "",
  ].filter((part) => part !== "");
  return (
    <div class="attach">
      <h3>Automaticky se přiloží</h3>
      <dl>
        <dt>Záznam obrazovky</dt>
        <dd>
          {recording.events.length > 0
            ? `posledních ${String(recording.seconds)} s před otevřením`
            : "není k dispozici"}
        </dd>
        <dt>Chyby systému</dt>
        <dd>{errors.length > 0 ? errors.join(", ") : "žádné nezachyceny"}</dd>
        <dt>Stránka</dt>
        <dd>{draft.pageTitle === "" ? draft.pageUrl : draft.pageTitle}</dd>
      </dl>
    </div>
  );
}

interface SentProps {
  id: number;
}

function Sent({ id }: SentProps) {
  const ref = useFocusOnMount<HTMLButtonElement>();
  return (
    <div class="modal__body">
      <Status tone="ok">
        <h3>Hlášení odesláno</h3>
        <p>IT oddělení ho dostalo i se záznamem obrazovky.</p>
        <p class="ref-label">Číslo hlášení</p>
        <p class="ref">{id}</p>
      </Status>
      <div class="dialog-buttons">
        <button
          ref={ref}
          type="button"
          class="action-button action-button--green"
          onClick={close}
        >
          <Icon name="check" size={22} />
          Esc – Zavřít
        </button>
      </div>
    </div>
  );
}

interface FailedProps {
  error: string;
}

function Failed({ error }: FailedProps) {
  const ref = useFocusOnMount<HTMLButtonElement>();
  return (
    <div class="modal__body">
      <Status tone="error">
        <h3>Hlášení se nepodařilo odeslat</h3>
        <p>{error}</p>
        <p>Text i záznam zůstávají, můžete to zkusit znovu.</p>
      </Status>
      <div class="dialog-buttons">
        <button
          type="button"
          class="action-button action-button--red"
          onClick={close}
        >
          <Icon name="closeCircle" size={22} />
          Esc – Zavřít
        </button>
        <button
          ref={ref}
          type="button"
          class="action-button action-button--orange"
          onClick={() => void submit()}
        >
          <Icon name="refresh" size={22} />
          Zkusit znovu
        </button>
      </div>
    </div>
  );
}

interface StatusProps {
  tone: "ok" | "error";
  children: ComponentChildren;
}

function Status({ tone, children }: StatusProps) {
  return (
    <div class={`status ${tone}`} role={tone === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

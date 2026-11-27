import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import {
  close,
  type Draft,
  getState,
  open,
  type ReportState,
  setMessage,
  submit,
  subscribe,
} from "../core/store.ts";

// The look of Chameleon itself: a button in the empty footer of its left
// menu, and the form in Chameleon's window frame (its WindowFrame/Modal:
// title bar, window icons, action buttons), dragged the way it drags.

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
  return (
    <>
      {state.status === "closed" ? null : (
        <ReportWindow
          state={state}
          onUnmount={() => trigger.current?.focus()}
        />
      )}
      <div class="dock">
        <button
          ref={trigger}
          type="button"
          class="dock-button"
          aria-expanded={state.status !== "closed"}
          onClick={() => (state.status === "closed" ? void open() : close())}
        >
          <Icon name="warning" size={18} />
          Nahlásit problém
        </button>
      </div>
    </>
  );
}

type OpenState = Exclude<ReportState, { status: "closed" }>;

interface ReportWindowProps {
  state: OpenState;
  /** Gives focus back to the dock button when the window closes. */
  onUnmount: () => void;
}

function ReportWindow({ state, onUnmount }: ReportWindowProps) {
  const ref = useRef<HTMLElement>(null);
  // Where the user dragged it, relative to its spot above the dock. Purely
  // presentational, so it lives here (like Chameleon's Modal keeps its own
  // offset) and resets when the window closes.
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const unmount = useRef(onUnmount);
  useEffect(() => () => unmount.current(), []);

  // Esc closes, except while sending. (Chameleon's own dialogs ignore Esc;
  // ours keeps it so the form is quick to dismiss.)
  useEffect(() => {
    const element = ref.current;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && getState().status !== "sending") {
        close();
      }
    }
    element?.addEventListener("keydown", onKeyDown);
    return () => element?.removeEventListener("keydown", onKeyDown);
  }, []);

  // Chameleon's title-bar drag (WindowFrame.track "move"): the DOM follows
  // the pointer, the pointer is kept inside the viewport and never above the
  // point where the title bar was grabbed, so the title bar stays reachable.
  function drag(event: PointerEvent) {
    const element = ref.current;
    const onButton =
      event.target instanceof Element &&
      event.target.closest("button") !== null;
    if (element === null || event.button !== 0 || onButton) {
      return;
    }
    event.preventDefault();
    const style = element.style;
    const start = offset;
    const top = event.clientY - element.getBoundingClientRect().top;
    let next = start;
    function move(moveEvent: PointerEvent) {
      const px = Math.min(Math.max(moveEvent.clientX, 0), window.innerWidth);
      const py = Math.min(Math.max(moveEvent.clientY, top), window.innerHeight);
      next = {
        x: start.x + px - event.clientX,
        y: start.y + py - event.clientY,
      };
      style.setProperty("translate", `${String(next.x)}px ${String(next.y)}px`);
    }
    function end() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (next !== start) {
        setOffset(next);
      }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  const frame = FRAMES[state.status];
  return (
    <section
      ref={ref}
      class="window"
      aria-label={frame.title}
      style={{ translate: `${String(offset.x)}px ${String(offset.y)}px` }}
    >
      <div class="titlebar" onPointerDown={drag}>
        <h2 class="titlebar__text">
          <Icon name={frame.icon} size={14} /> {frame.title}
        </h2>
        <span class="window-icons">
          <span class="window-icon window-icon--olive">
            <Icon name="chat" size={16} />
          </span>
          {state.status === "sending" ? null : (
            <button
              type="button"
              class="window-icon window-icon--red"
              aria-label="Zavřít"
              title="Zavřít"
              onClick={close}
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </span>
      </div>
      <WindowContent state={state} />
    </section>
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
        onInput={(event) => setMessage(event.currentTarget.value)}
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

// Chameleon's line icons (its shell/icons.tsx), plus "send" for our button.
const ICONS = {
  warning: "M12 3L2 21h20zM12 10v5M12 18v.5",
  check: "M4 12l5 5L20 6",
  close: "M5 5l14 14M19 5L5 19",
  closeCircle: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM8 8l8 8M16 8l-8 8",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5",
  chat: "M3 4h13v9H8l-3 3v-3H3zM8 16v2h9l3 3v-3h1V9h-3",
  send: "M3 11.5 21 3l-6.5 18-3-7.5L3 11.5Z",
};
type IconName = keyof typeof ICONS;

interface IconProps {
  name: IconName;
  size: number;
}

function Icon({ name, size }: IconProps) {
  return (
    <svg
      class="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={2}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

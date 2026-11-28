import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import type { HintManual } from "../../shared/hint.ts";
import { NIS_MENU, SEGMENT_MS } from "../core/config.ts";
import {
  addAttachments,
  discard,
  type Draft,
  minimize,
  type ReportState,
  setDraft,
  show,
  submit,
  type Suggestion,
  type Tab,
} from "../core/store.ts";
import { loadManuals } from "../core/transport.ts";
import { Dictation } from "./Dictation.tsx";
import { Docs, Reader, type Reading } from "./Docs.tsx";
import { Hint } from "./Hint.tsx";
import { ImageButton, ImageList } from "./Images.tsx";
import { Icon } from "./icons.tsx";
import { useStoreState } from "./useStoreState.ts";
import { Window } from "./Window.tsx";

// The look of Chameleon itself: two items in the empty footer of its left
// menu, and one window with their two tabs in Chameleon's frame above them.

/** Focuses the element once it is mounted. */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}

/**
 * Keeps the dock as wide as Chameleon's left menu while it is resized, and
 * follows the menu to a new element when Chameleon re-renders it. Sets the
 * style directly, so a drag does not re-render the window.
 */
function useMenuWidth(dock: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    let menu: Element | null = null;
    const sizes = new ResizeObserver(([entry]) => {
      // A crashed page unmounts the menu; the dock keeps its last width.
      const menu = entry?.target;
      const width = menu?.getBoundingClientRect().width ?? 0;
      if (menu?.isConnected !== true || width === 0) {
        return;
      }
      dock.current?.style.setProperty("width", `${String(width)}px`);
    });
    function follow() {
      const found = document.querySelector(NIS_MENU);
      if (found !== null && found !== menu) {
        menu = found;
        sizes.disconnect();
        sizes.observe(found);
      }
    }
    const tree = new MutationObserver(follow);
    tree.observe(document.body, { childList: true, subtree: true });
    follow();
    return () => {
      tree.disconnect();
      sizes.disconnect();
    };
  }, [dock]);
}

// How long the dock stays up after the pointer leaves the mark and the dock.
const CONCEAL_MS = 250;

interface Layers {
  mark: HTMLElement;
  dock: HTMLElement;
  frame: HTMLElement;
}

/**
 * Layers our UI against the page. The window (frame) and the corner mark
 * live in the browser's top layer, above anything the page draws. The dock
 * sits behind the page's windows and dialogs; it comes up (into the top
 * layer, under our window) while the pointer is on the mark, then the dock,
 * or focus is in either, until Esc. A modal dialog the page opens lands
 * above the top layer, so then we raise ourselves again. Returns the cleanup.
 */
function layer({ mark, dock, frame }: Layers): () => void {
  let hovered = false;
  let focused = false;
  let conceal: ReturnType<typeof setTimeout> | undefined;

  // Showing moves an element to the top of the top layer, so all of ours
  // are shown again, bottom to top; that would blur the focused one, so it
  // gets focus back.
  function raise() {
    const root = mark.getRootNode();
    const active = (root instanceof ShadowRoot ? root : document).activeElement;
    for (const element of [dock, frame, mark]) {
      if (element.matches(":popover-open")) {
        element.hidePopover();
      }
      if (element !== dock || hovered || focused) {
        element.showPopover();
      }
    }
    if (active instanceof HTMLElement) {
      active.focus({ preventScroll: true });
    }
  }
  function update() {
    if (hovered || focused) {
      clearTimeout(conceal);
    }
    if ((hovered || focused) !== dock.matches(":popover-open")) {
      raise();
    }
  }

  const off = new AbortController();
  const { signal } = off;
  mark.addEventListener(
    "pointerenter",
    () => {
      hovered = true;
      update();
    },
    { signal },
  );
  // The dock keeps itself up, but only the mark brings it up.
  dock.addEventListener(
    "pointerenter",
    () => {
      hovered ||= dock.matches(":popover-open");
      update();
    },
    { signal },
  );
  for (const element of [mark, dock]) {
    element.addEventListener(
      "pointerleave",
      () => {
        clearTimeout(conceal);
        conceal = setTimeout(() => {
          hovered = false;
          update();
        }, CONCEAL_MS);
      },
      { signal },
    );
    element.addEventListener(
      "focusin",
      () => {
        focused = true;
        update();
      },
      { signal },
    );
    element.addEventListener(
      "focusout",
      ({ relatedTarget }) => {
        focused =
          relatedTarget instanceof Node &&
          (mark.contains(relatedTarget) || dock.contains(relatedTarget));
        update();
      },
      { signal },
    );
    element.addEventListener(
      "keydown",
      ({ key }) => {
        if (key === "Escape") {
          hovered = false;
          focused = false;
          update();
        }
      },
      { signal },
    );
  }
  const modals = new MutationObserver((records) => {
    if (
      records.some(
        (r) => r.target instanceof Element && r.target.matches("dialog:modal"),
      )
    ) {
      raise();
    }
  });
  modals.observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: ["open"],
  });
  raise();
  return () => {
    modals.disconnect();
    off.abort();
    clearTimeout(conceal);
  };
}

const SUBMIT_KEY = `${navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl"}↵`;
// A report holds one to two recorder segments.
const RECORDING_HINT = `IT dostane i záznam posledních ${String((2 * SEGMENT_MS) / 1000)} s`;
// Closing asks first when the report has text or has been open this long.
const CONFIRM_AFTER_MS = 5000;

export function App() {
  const state = useStoreState();
  const dock = useRef<HTMLElement>(null);
  const mark = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLElement>(null);
  const docsEntry = useRef<HTMLButtonElement>(null);
  const reportEntry = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const { shown, tab, report, dictation } = state;
  // Closing a report with something in it asks first, in the report tab.
  const [confirming, setConfirming] = useState(false);
  useMenuWidth(dock);
  useEffect(() => {
    if (
      mark.current !== null &&
      dock.current !== null &&
      frame.current !== null
    ) {
      return layer({
        mark: mark.current,
        dock: dock.current,
        frame: frame.current,
      });
    }
    return undefined;
  }, []);

  // F1 opens the manuals, or focuses their search; only when the page did
  // not handle the key itself (Chameleon binds F1 on some screens). Our
  // shadow root keeps its keys from the page, so it listens there too.
  useEffect(() => {
    const targets = [window, docsEntry.current?.getRootNode() ?? window];
    function onKeyDown(event: Event) {
      if (
        event instanceof KeyboardEvent &&
        event.key === "F1" &&
        !event.defaultPrevented
      ) {
        event.preventDefault();
        show("docs");
        search.current?.focus();
      }
    }
    for (const target of targets) {
      target.addEventListener("keydown", onKeyDown);
    }
    return () => {
      for (const target of targets) {
        target.removeEventListener("keydown", onKeyDown);
      }
    };
  }, []);

  // Both give focus back to the entry of the window's tab.
  function hideWindow(close: boolean) {
    setConfirming(false);
    if (close) {
      discard();
    } else {
      minimize();
    }
    (tab === "docs" ? docsEntry : reportEntry).current?.focus();
  }

  // Close (×, Zrušit) drops the report and its recording; it asks first
  // when there is text, an image or more than a few seconds of showing the
  // problem.
  function close() {
    const draft =
      report.status === "editing" || report.status === "failed"
        ? report.draft
        : undefined;
    const hasText = draft !== undefined && draft.message.trim() !== "";
    const hasImages = (draft?.attachments.length ?? 0) > 0;
    const recorded =
      draft !== undefined &&
      performance.now() - draft.opened > CONFIRM_AFTER_MS;
    // A suggestion that solved the problem: nothing left to report.
    const solved =
      state.suggestion.status === "done" && state.suggestion.solved === true;
    const worthKeeping = hasText || hasImages || recorded;
    if (worthKeeping && !solved && !confirming) {
      show("report");
      setConfirming(true);
    } else {
      hideWindow(true);
    }
  }

  // Esc only minimizes: a stray key must not lose a report, and a running
  // dictation goes on while the user shows the problem. In the
  // confirmation it goes back to the report.
  function escape() {
    if (confirming) {
      setConfirming(false);
    } else {
      hideWindow(false);
    }
  }

  function toggle(entry: Tab) {
    if (shown && tab === entry) {
      hideWindow(false);
    } else {
      show(entry);
    }
  }

  // A report in progress (also while minimized) and a live dictation show
  // on the dock entry.
  const drafting = report.status !== "idle" && report.status !== "sent";
  const dictating =
    dictation.status === "listening" || dictation.status === "transcribing";
  let reportStatus: string | undefined;
  let marker: "live" | "draft" | undefined;
  if (dictating) {
    reportStatus = "Diktuje se…";
    marker = "live";
  } else if (drafting) {
    reportStatus = "Rozepsané hlášení";
    marker = "draft";
  }
  const reportLabel =
    reportStatus === undefined
      ? "Nahlásit problém"
      : `Nahlásit problém: ${reportStatus}`;

  return (
    <>
      <Window
        frame={frame}
        label="Podpora Chameleon"
        shown={shown}
        bar={
          <div class="tabs" role="tablist">
            <button
              type="button"
              class="tab"
              role="tab"
              aria-selected={tab === "report"}
              onClick={() => show("report")}
            >
              <Icon name="report" size={14} />
              Nahlásit problém
            </button>
            <button
              type="button"
              class="tab"
              role="tab"
              aria-selected={tab === "docs"}
              onClick={() => show("docs")}
            >
              <Icon name="docs" size={14} />
              Návody
            </button>
          </div>
        }
        onMinimize={() => hideWindow(false)}
        onClose={report.status === "sending" ? undefined : close}
        onEscape={escape}
        onSubmit={
          tab === "report" && report.status === "editing" && !confirming
            ? () => void submit()
            : undefined
        }
      >
        <div class="tabpanel" role="tabpanel" hidden={tab !== "report"}>
          {confirming ? (
            <ConfirmDiscard
              onBack={() => setConfirming(false)}
              onDiscard={close}
            />
          ) : (
            <ReportContent
              report={report}
              suggestion={state.suggestion}
              images={state.attachments}
              onClose={close}
            />
          )}
        </div>
        <div class="tabpanel" role="tabpanel" hidden={tab !== "docs"}>
          <Docs
            active={shown && tab === "docs"}
            screen={state.screen}
            audiences={state.audiences}
            search={search}
          />
        </div>
      </Window>
      {/* Both entries are one row recipe; the report entry is set in a
          heavier weight. Narrow (Chameleon's collapsed menu), the labels
          hide and the aria-labels and tooltips name the entries; the state
          marker on the icon stays. The corner mark before them brings the
          dock up when the page covers it (layer()). */}
      <button
        ref={mark}
        type="button"
        class="mark"
        popover="manual"
        aria-label="Zobrazit Návody a Nahlásit problém"
        title="Návody a Nahlásit problém"
      />
      <nav ref={dock} class="dock" aria-label="Podpora" popover="manual">
        <button
          ref={docsEntry}
          type="button"
          class="dock-entry"
          aria-expanded={shown && tab === "docs"}
          aria-label="Návody k obrazovce"
          title="Návody k této obrazovce (F1)"
          onClick={() => toggle("docs")}
        >
          <span class="dock-entry__icon">
            <Icon name="docs" size={20} />
          </span>
          <span class="dock-entry__text">Návody k obrazovce</span>
          <kbd>F1</kbd>
        </button>
        <button
          ref={reportEntry}
          type="button"
          class="dock-entry dock-entry--primary"
          aria-expanded={shown && tab === "report"}
          aria-label={reportLabel}
          title={`${reportLabel} (${RECORDING_HINT})`}
          onClick={() => toggle("report")}
        >
          <span class="dock-entry__icon">
            <Icon name="report" size={20} />
            {marker === undefined ? null : (
              <span
                class={`dock-entry__marker dock-entry__marker--${marker}`}
              />
            )}
          </span>
          <span class="dock-entry__text">
            Nahlásit problém
            {reportStatus === undefined ? null : <small>{reportStatus}</small>}
          </span>
        </button>
      </nav>
    </>
  );
}

interface ReportContentProps {
  report: ReportState;
  suggestion: Suggestion;
  /** Whether the settings let the report take images. */
  images: boolean;
  onClose: () => void;
}

// The report's pane, or the reader of a suggestion's manual over it (the
// pane stays mounted, hidden, so it keeps its scroll and focus).
function ReportContent({
  report,
  suggestion,
  images,
  onClose,
}: ReportContentProps) {
  const [reading, setReading] = useState<Reading>();
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), [reading]);
  // A new report starts without the last one's reader.
  useEffect(() => {
    if (report.status === "opening") {
      setReading(undefined);
    }
  }, [report.status]);

  // The manual's facts (format, pages) from the list; without it, from the anchor.
  function open({ id, title, anchor, label }: HintManual) {
    void loadManuals().then((manuals) => {
      const manual = manuals?.find((listed) => listed.id === id) ?? {
        id,
        title,
        section: "",
        audience: "",
        screens: "",
        format: anchor.startsWith("page=") ? "pdf" : "markdown",
        pages: null,
      };
      setReading({ manual, at: { anchor, label } });
    });
  }

  let content;
  switch (report.status) {
    case "idle":
    case "opening":
      content = <div class="pane" />;
      break;
    case "editing":
    case "sending":
      content = (
        <ReportForm
          draft={report.draft}
          sending={report.status === "sending"}
          suggestion={suggestion}
          images={images}
          onOpen={open}
          onClose={onClose}
        />
      );
      break;
    case "sent":
      content = (
        <Sent
          id={report.id}
          ticket={report.ticket}
          suggestion={suggestion}
          onOpen={open}
          onClose={onClose}
        />
      );
      break;
    case "failed":
      content = <Failed error={report.error} onClose={onClose} />;
      break;
  }
  return (
    <>
      <div class="pane" hidden={reading !== undefined}>
        {content}
      </div>
      {reading !== undefined && (
        <div class="pane">
          <Reader
            reading={reading}
            back={back}
            backLabel="Zpět k hlášení"
            onBack={() => setReading(undefined)}
          />
        </div>
      )}
    </>
  );
}

interface ReportFormProps {
  draft: Draft;
  sending: boolean;
  suggestion: Suggestion;
  images: boolean;
  onOpen: (manual: HintManual) => void;
  onClose: () => void;
}

/** Whether a drag carries files (not text or a link from the page). */
function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") === true;
}

function ReportForm({
  draft,
  sending,
  suggestion,
  images,
  onOpen,
  onClose,
}: ReportFormProps) {
  const textarea = useFocusOnMount<HTMLTextAreaElement>();
  const [imageError, setImageError] = useState("");
  // Files dragged over the form: a drop overlay covers it.
  const [dropping, setDropping] = useState(false);

  function attach(files: File[]) {
    void addAttachments(files).then(setImageError);
  }

  // Pasting an image (Win+Shift+S puts a snip on the clipboard) or dropping
  // files attaches them, when the settings allow images; only inside the
  // form, so the NIS page keeps its own paste and drop. Pasted text goes
  // into the text box as usual.
  const taking = images && !sending;
  return (
    <div
      class="pane"
      onPaste={(event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (files.length > 0 && taking) {
          event.preventDefault();
          event.stopPropagation();
          attach(files);
        }
      }}
      onDragEnter={(event) => {
        if (hasFiles(event) && taking) {
          setDropping(true);
        }
      }}
    >
      {dropping && (
        <div
          class="drop"
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={() => setDropping(false)}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setDropping(false);
            attach([...(event.dataTransfer?.files ?? [])]);
          }}
        >
          <Icon name="image" size={28} />
          Přiložit obrázek
        </div>
      )}
      <div class="body">
        <label class="field">
          <span class="field__label">
            Co se stalo? <span>Stačí jedna věta.</span>
          </span>
          <textarea
            ref={textarea}
            value={draft.message}
            disabled={sending}
            onInput={(event) =>
              setDraft({ message: event.currentTarget.value })
            }
          />
        </label>
        <Dictation field={textarea} />
        <ImageList draft={draft} sending={sending} error={imageError} />
        <Attachments draft={draft} />
        <Hint
          suggestion={suggestion}
          read={readByHint(draft)}
          sent={false}
          onOpen={onOpen}
        />
      </div>
      <div class="actions">
        {images && (
          <ImageButton draft={draft} sending={sending} onAttach={attach} />
        )}
        <button type="button" class="btn" disabled={sending} onClick={onClose}>
          {suggestion.status === "done" && suggestion.solved === true
            ? "Zavřít"
            : "Zrušit"}
        </button>
        <button
          type="button"
          class="btn btn--green"
          disabled={sending}
          onClick={() => void submit()}
        >
          {sending ? (
            <>
              <Icon name="spinner" size={16} />
              Odesílám…
            </>
          ) : (
            <>
              <Icon name="send" size={16} />
              Odeslat <kbd>{SUBMIT_KEY}</kbd>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

/** What the suggestion is made from, as its loading state names it. */
function readByHint({ pageTitle, pageUrl, message, recording }: Draft) {
  const errors = recording.failedRequests + recording.consoleErrors;
  return [
    `Záznam obrazovky: ${pageTitle === "" ? pageUrl : pageTitle}`,
    errors > 0 ? `Chyby systému: ${String(errors)}×` : "",
    message.trim() === "" ? "" : "Váš popis",
  ].filter((item) => item !== "");
}

/** Seconds as "42 s" or "3 min 05 s". */
function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes === 0
    ? `${String(rest)} s`
    : `${String(minutes)} min ${String(rest).padStart(2, "0")} s`;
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
      ? `konzole ${String(recording.consoleErrors)}×`
      : "",
  ].filter((part) => part !== "");
  return (
    <section class="attach">
      <h3>Automaticky se přiloží</h3>
      <ul>
        <li>
          <Icon name="check" size={16} />
          Záznam obrazovky
          <span class="meta">
            {recording.events.length > 0
              ? `${duration(recording.seconds)}, nahrává se dál`
              : "není k dispozici"}
          </span>
        </li>
        <li>
          <Icon name="check" size={16} />
          Chyby systému
          {errors.length > 0 ? (
            errors.map((error) => (
              <span key={error} class="chip">
                {error}
              </span>
            ))
          ) : (
            <span class="meta">žádné nezachyceny</span>
          )}
        </li>
        <li>
          <Icon name="check" size={16} />
          Stránka
          <span class="meta">
            {draft.pageTitle === "" ? draft.pageUrl : draft.pageTitle}
          </span>
        </li>
      </ul>
    </section>
  );
}

interface ConfirmDiscardProps {
  onBack: () => void;
  onDiscard: () => void;
}

function ConfirmDiscard({ onBack, onDiscard }: ConfirmDiscardProps) {
  const ref = useFocusOnMount<HTMLButtonElement>();
  return (
    <div class="pane">
      <Result tone="error">
        <h3>Zahodit rozepsané hlášení?</h3>
        <p>
          Napsaný text, obrázky i záznam obrazovky se ztratí. Okno můžete místo
          toho minimalizovat (Esc) a hlášení dokončit později.
        </p>
      </Result>
      <div class="actions">
        <button type="button" class="btn btn--orange" onClick={onDiscard}>
          Zahodit
        </button>
        <button ref={ref} type="button" class="btn" onClick={onBack}>
          Zpět k hlášení <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}

interface SentProps {
  id: number;
  ticket: string | null | undefined;
  suggestion: Suggestion;
  onOpen: (manual: HintManual) => void;
  onClose: () => void;
}

function Sent({ id, ticket, suggestion, onOpen, onClose }: SentProps) {
  const ref = useFocusOnMount<HTMLButtonElement>();
  // ALVAO's ticket number once the server has it, else our report's.
  let number: ComponentChildren = "Zakládám tiket…";
  if (ticket === null) {
    number = (
      <>
        Číslo hlášení <b>{id}</b>
      </>
    );
  } else if (ticket !== undefined) {
    number = (
      <>
        Číslo tiketu <b>{ticket}</b>
      </>
    );
  }
  return (
    <div class="pane">
      <Result
        tone="ok"
        after={<Hint suggestion={suggestion} read={[]} sent onOpen={onOpen} />}
      >
        <h3>Hlášení odesláno</h3>
        <p>IT oddělení ho dostalo i se záznamem obrazovky.</p>
        <span class="result__number">{number}</span>
      </Result>
      <div class="actions">
        <button
          ref={ref}
          type="button"
          class="btn btn--green"
          onClick={onClose}
        >
          Zavřít <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}

interface FailedProps {
  error: string;
  onClose: () => void;
}

function Failed({ error, onClose }: FailedProps) {
  const ref = useFocusOnMount<HTMLButtonElement>();
  return (
    <div class="pane">
      <Result tone="error">
        <h3>Hlášení se nepodařilo odeslat</h3>
        <p>
          <code>{error}</code>
        </p>
        <p>Text i záznam zůstávají uložené, můžete to zkusit znovu.</p>
      </Result>
      <div class="actions">
        <button type="button" class="btn" onClick={onClose}>
          Zavřít
        </button>
        <button
          ref={ref}
          type="button"
          class="btn btn--orange"
          onClick={() => void submit()}
        >
          <Icon name="retry" size={16} />
          Zkusit znovu
        </button>
      </div>
    </div>
  );
}

interface ResultProps {
  tone: "ok" | "error";
  children: ComponentChildren;
  /** Under the result, e.g. the suggestion after sending. */
  after?: ComponentChildren;
}

function Result({ tone, children, after }: ResultProps) {
  return (
    <div class="body">
      <div
        class={`result result--${tone}`}
        role={tone === "error" ? "alert" : "status"}
      >
        <span class="result__badge">
          <Icon name={tone === "ok" ? "check" : "bang"} size={24} />
        </span>
        {children}
      </div>
      {after}
    </div>
  );
}

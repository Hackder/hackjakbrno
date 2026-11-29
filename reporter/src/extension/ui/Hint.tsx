import type { ComponentChildren } from "preact";
import type { HintManual, HintResponse } from "../../shared/hint.ts";
import { setSolved, type Suggestion } from "../core/store.ts";
import { NOT_RESPONDING } from "../core/transport.ts";
import { Icon } from "./icons.tsx";

// The help suggestion under the report form (or under the confirmation,
// with the setting on "sent"). The first time, while it is looked for,
// what is being read; then the tip, the manuals it comes from (which open
// in the report tab's reader) and its steps. Asked again (the user
// paused typing), the answer shown stays, dimmed, until the new one
// replaces it. Not sure or nothing found: a card saying there is no
// suggestion yet, with a prompt to describe the problem (after sending:
// nothing), also when the server or the extension's worker gave no answer;
// the extension gone (reloaded under the page): the same card asking to
// refresh the page; a fault of the system: one neutral line.
// The cited manuals show with every kind.

interface HintProps {
  suggestion: Suggestion;
  /** What the loading state names as already read (the page, errors, text). */
  read: string[];
  /** The report is already sent: no prompt to describe, no "Pomohlo to?". */
  sent: boolean;
  onOpen: (manual: HintManual) => void;
}

export function Hint({ suggestion, read, sent, onOpen }: HintProps) {
  switch (suggestion.status) {
    case "off":
      return null;
    case "failed":
      return sent ? null : (
        <section class="suggest" aria-live="polite">
          <p class="suggest__head">
            <Icon name="bang" size={16} />
            {NOT_RESPONDING}
          </p>
        </section>
      );
    case "loading":
      // Nothing shown so far (or nothing to show): the full loading state.
      return suggestion.previous === undefined ||
        suggestion.previous.status === "unavailable" ? (
        <Seek read={read} />
      ) : (
        <Answer
          response={suggestion.previous}
          solved={undefined}
          busy
          sent={sent}
          onOpen={onOpen}
        />
      );
    case "done":
      return (
        <Answer
          response={suggestion.response}
          solved={suggestion.solved}
          busy={false}
          sent={sent}
          onOpen={onOpen}
        />
      );
  }
}

function Seek({ read }: { read: string[] }) {
  return (
    <section class="suggest" aria-live="polite" aria-busy="true">
      <div class="seek">
        <p class="seek__title">
          <Icon name="spinner" size={16} />
          Hledám možné řešení v návodech…
        </p>
        <ul class="seek__steps">
          {read.map((item) => (
            <li key={item}>
              <Icon name="check" size={14} />
              <span>{item}</span>
            </li>
          ))}
          <li data-now>
            <Icon name="chevron" size={14} />
            <span>Procházím návody</span>
          </li>
        </ul>
        <div class="seek__ghost" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>
    </section>
  );
}

interface AnswerProps {
  response: HintResponse;
  solved: boolean | undefined;
  /** Being asked again: dimmed, with a small spinner. */
  busy: boolean;
  sent: boolean;
  onOpen: (manual: HintManual) => void;
}

function Answer({ response, solved, busy, sent, onOpen }: AnswerProps) {
  const { status, kind, text, steps, manuals } = response;
  if (status === "unavailable") {
    return sent ? null : <NoHint busy={busy}>{null}</NoHint>;
  }
  // The manuals it comes from, for every kind, right under the text, so
  // the link to the manual is in view without scrolling.
  const refs = manuals.length > 0 && (
    <div class="refs">
      <h4>{manuals.length === 1 ? "Podle návodu" : "Podle návodů"}</h4>
      <ul>
        {manuals.map((manual) => (
          <li key={`${String(manual.id)} ${manual.anchor}`}>
            <button type="button" class="ref" onClick={() => onOpen(manual)}>
              <Icon name="file" size={16} />
              <span class="ref__title">
                {manual.title}
                {manual.label !== "" && <small>{manual.label}</small>}
              </span>
              <span class="ref__kind">
                {manual.anchor.startsWith("page=") ? "PDF" : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
  if (kind === "porucha") {
    return (
      <Quiet
        busy={busy}
        text="Vypadá to na chybu systému. IT dostane podrobnosti se záznamem."
      >
        {refs}
      </Quiet>
    );
  }
  if (status === "none" || kind === "nejasne") {
    if (!sent) {
      return <NoHint busy={busy}>{refs}</NoHint>;
    }
    return (
      refs !== false && (
        <Quiet busy={busy} text="">
          {refs}
        </Quiet>
      )
    );
  }
  return (
    <section class="suggest" aria-live="polite" aria-busy={busy}>
      <p class="suggest__head">
        <Icon name={busy ? "spinner" : "bulb"} size={16} />
        {kind === "uzivatel"
          ? "Možné řešení"
          : "Vypadá to na požadavek na změnu"}
        {manuals.length > 0 && <small>z návodů, ověřte si ho</small>}
      </p>
      <div class="answer">
        <p class="answer__lead">{text}</p>
        {refs}
        {steps.length > 0 && (
          <ol class="answer__steps">
            {steps.map((step) => (
              <li key={step}>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
      {kind === "uzivatel" && !sent && <Helped solved={solved} busy={busy} />}
    </section>
  );
}

// "Pomohlo to?": solved, the report may be closed without sending (and
// closing does not ask first); either way it can still be sent.
function Helped({
  solved,
  busy,
}: {
  solved: boolean | undefined;
  /** The answer is being replaced: not to be rated now. */
  busy: boolean;
}) {
  if (solved !== undefined) {
    return (
      <p class="helped__done">
        <Icon name="check" size={14} />
        {solved
          ? "Díky. Hlášení teď můžete zavřít bez odeslání."
          : "Díky. Odešlete hlášení, IT se na to podívá."}
      </p>
    );
  }
  return (
    <div class="helped">
      <span class="helped__q">Pomohlo to?</span>
      <button
        type="button"
        class="btn btn--small"
        disabled={busy}
        onClick={() => setSolved(false)}
      >
        Nepomohlo
      </button>
      <button
        type="button"
        class="btn btn--small btn--green"
        disabled={busy}
        onClick={() => setSolved(true)}
      >
        <Icon name="check" size={14} />
        Vyřešeno
      </button>
    </div>
  );
}

/** No suggestion (yet): a card like the answer's, asking for more detail. */
function NoHint({
  busy,
  children,
}: {
  busy: boolean;
  /** The manuals' citations, if any. */
  children: ComponentChildren;
}) {
  return (
    <section class="suggest" aria-live="polite" aria-busy={busy}>
      <p class="suggest__head">
        <Icon name={busy ? "spinner" : "bulb"} size={16} />
        Zatím pro vás nemám návrh řešení
      </p>
      <div class="answer">
        <p class="answer__lead">
          Zkuste problém popsat podrobněji: co jste dělali a co se stalo.
          Hlášení můžete odeslat i tak.
        </p>
        {children}
      </div>
    </section>
  );
}

/** One neutral line ("" for none), and the manuals' citations under it. */
function Quiet({
  text,
  busy,
  children,
}: {
  text: string;
  busy: boolean;
  children: ComponentChildren;
}) {
  return (
    <section class="suggest" aria-live="polite" aria-busy={busy}>
      {text !== "" && (
        <p class="quiet">
          <Icon name={busy ? "spinner" : "docs"} size={16} />
          {text}
        </p>
      )}
      {children}
    </section>
  );
}

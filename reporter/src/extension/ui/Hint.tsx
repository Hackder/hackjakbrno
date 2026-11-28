import type { HintManual, HintResponse } from "../../shared/hint.ts";
import { setSolved, type Suggestion } from "../core/store.ts";
import { Icon } from "./icons.tsx";

// The help suggestion under the report form (or under the confirmation,
// with the setting on "sent"): while it is looked for, what is being
// looked at; then the tip, its steps and the manuals it comes from, which
// open in the report tab's reader. Nothing found or no answer is one quiet
// line: the report goes on either way.

interface HintProps {
  suggestion: Suggestion;
  /** What the loading state names as already read (the page, errors, text). */
  read: string[];
  /** The report is already sent: no "Pomohlo to?", no "Odešlete". */
  sent: boolean;
  onOpen: (manual: HintManual) => void;
}

/** The heading of a hint by what the problem looks like. */
const HEADS = {
  uzivatel: "Možné řešení",
  nejasne: "Možné řešení",
  porucha: "Vypadá to na chybu systému",
  pozadavek: "Vypadá to na požadavek na změnu",
} satisfies Record<HintResponse["kind"], string>;

export function Hint({ suggestion, read, sent, onOpen }: HintProps) {
  const then = sent
    ? "IT se na to podívá."
    : "Odešlete hlášení, IT se na to podívá.";
  switch (suggestion.status) {
    case "off":
      return null;
    case "loading":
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
    case "failed":
      return <Quiet text={`Možné řešení teď nejde vyhledat. ${then}`} />;
    case "done":
      break;
  }
  const { response, solved } = suggestion;
  switch (response.status) {
    case "unavailable":
      return <Quiet text={`Možné řešení teď nejde vyhledat. ${then}`} />;
    case "none":
      return (
        <Quiet
          text={
            response.kind === "porucha"
              ? `Vypadá to na chybu systému, opraví ji IT. ${sent ? "" : "Odešlete hlášení."}`
              : `V návodech se k tomu nic nenašlo. ${then}`
          }
        />
      );
    case "hint":
      break;
  }
  const { kind, text, steps, manuals } = response;
  const solvable = kind === "uzivatel" || kind === "nejasne";
  return (
    <section class="suggest" aria-live="polite">
      <p class="suggest__head">
        <Icon name="bulb" size={16} />
        {HEADS[kind]}
        {manuals.length > 0 && <small>z návodů, ověřte si ho</small>}
      </p>
      <div class="answer">
        <p class="answer__lead">{text}</p>
        {steps.length > 0 && (
          <ol class="answer__steps">
            {steps.map((step) => (
              <li key={step}>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        )}
        {manuals.length > 0 && (
          <div class="refs">
            <h4>{manuals.length === 1 ? "Podle návodu" : "Podle návodů"}</h4>
            <ul>
              {manuals.map((manual) => (
                <li key={`${String(manual.id)} ${manual.anchor}`}>
                  <button
                    type="button"
                    class="ref"
                    onClick={() => onOpen(manual)}
                  >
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
        )}
      </div>
      {solvable && !sent && <Helped solved={solved} />}
    </section>
  );
}

// "Pomohlo to?": solved, the report may be closed without sending (and
// closing does not ask first); either way it can still be sent.
function Helped({ solved }: { solved: boolean | undefined }) {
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
        onClick={() => setSolved(false)}
      >
        Nepomohlo
      </button>
      <button
        type="button"
        class="btn btn--small btn--green"
        onClick={() => setSolved(true)}
      >
        <Icon name="check" size={14} />
        Vyřešeno
      </button>
    </div>
  );
}

function Quiet({ text }: { text: string }) {
  return (
    <section class="suggest" aria-live="polite">
      <p class="quiet">
        <Icon name="docs" size={16} />
        {text}
      </p>
    </section>
  );
}

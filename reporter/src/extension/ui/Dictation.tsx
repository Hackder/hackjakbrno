import type { RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";

import { ENGINES } from "../core/dictation.ts";
import {
  type DictationState,
  dictationEngine,
  setEngine,
  toggleDictation,
} from "../core/store.ts";
import { Icon } from "./icons.tsx";
import { useStoreState } from "./useStoreState.ts";

// Dictation under the report's text box: the button, the engine switch, the
// live text (Google only) and errors. The text box stays usable throughout.
// The switch is there only when the settings allow both engines, the whole
// dictation only when they allow one.

interface DictationProps {
  field: RefObject<HTMLTextAreaElement | null>;
}

export function Dictation({ field }: DictationProps) {
  const state = useStoreState();
  const { engines, dictation } = state;
  const engine = dictationEngine(state);
  const idle = dictation.status === "off" || dictation.status === "failed";

  // A finished dictation hands the text box the focus, caret at the end.
  // Also on mount, where the form focuses the empty box anyway.
  useEffect(() => {
    const textarea = field.current;
    if (dictation.status === "off" && textarea !== null) {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }, [dictation, field]);

  if (engine === undefined) {
    return null;
  }
  return (
    <div class="dictation">
      <button
        type="button"
        class="btn btn--ghost dictation__button"
        aria-pressed={dictation.status === "listening"}
        disabled={
          dictation.status === "starting" || dictation.status === "transcribing"
        }
        onClick={() => void toggleDictation()}
      >
        <ButtonContent dictation={dictation} />
      </button>
      {engines.length > 1 ? (
        <div
          class="dictation__engines"
          role="radiogroup"
          aria-label="Rozpoznávání řeči"
        >
          {engines.map((name) => (
            <label key={name}>
              <input
                type="radio"
                name="dictation-engine"
                checked={engine === name}
                disabled={!idle}
                onChange={() => void setEngine(name)}
              />
              {ENGINES[name].label}
            </label>
          ))}
        </div>
      ) : null}
      {dictation.status === "listening" && dictation.partial !== "" ? (
        <p class="dictation__partial">{dictation.partial}</p>
      ) : null}
      {dictation.status === "failed" ? (
        <p class="dictation__error" role="alert">
          {dictation.error}
        </p>
      ) : null}
    </div>
  );
}

interface ButtonContentProps {
  dictation: DictationState;
}

function ButtonContent({ dictation }: ButtonContentProps) {
  switch (dictation.status) {
    case "off":
    case "failed":
      return (
        <>
          <Icon name="mic" size={16} />
          Diktovat
        </>
      );
    case "starting":
      return (
        <>
          <Icon name="spinner" size={16} />
          Spouštím…
        </>
      );
    case "listening":
      return (
        <>
          <Icon name="stop" size={16} />
          Hotovo <Elapsed since={dictation.since} />
        </>
      );
    case "transcribing":
      return (
        <>
          <Icon name="spinner" size={16} />
          Přepisuji…
        </>
      );
  }
}

interface ElapsedProps {
  /** performance.now() at the start. */
  since: number;
}

/** Minutes and seconds since `since`, as 0:07. */
function Elapsed({ since }: ElapsedProps) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <span class="dictation__time">
      {`${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")}`}
    </span>
  );
}

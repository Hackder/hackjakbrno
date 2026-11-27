import { useSyncExternalStore } from "react";

import { displayDate, displayDateTime } from "../../../shared/clock.ts";
import { type StaffRef, staffFormalName } from "../../../shared/api/common.ts";
import {
  type RtData,
  type RtSection,
} from "../../../shared/api/radiotherapy.ts";
import { useShell } from "../../shell/state.tsx";
import "./rt.css";

/**
 * Pieces shared by the RT screens (Radioterapie a požadavky, Karta
 * radioterapie, Nová žádanka RT): the form and preview renderers for the
 * field lists in shared/api/radiotherapy.ts, and which series the Karta
 * radioterapie window shows.
 */

/** Tabs of Karta radioterapie (its right-hand navigation). */
export type RtTab =
  | "pacient"
  | "konzilia"
  | "lokalizace"
  | "simulace"
  | "kontroly"
  | "zpravy"
  | "ozarovani"
  | "ukonceni"
  | "zadanka-ozareni"
  | "toxicita"
  | "zadanky";

interface RtCardTarget {
  seriesId: number | null;
  tab: RtTab;
  /** Counts openings, so opening the same series again resets the card. */
  opened: number;
}
let cardTarget: RtCardTarget = { seriesId: null, tab: "konzilia", opened: 0 };
const listeners = new Set<() => void>();

/** The series and tab Karta radioterapie shows (the last one opened). */
export function useRtCardTarget() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => cardTarget,
  );
}

/** Returns `open(seriesId, tab)`: shows the series in the Karta radioterapie window. */
export function useOpenRtCard() {
  const shell = useShell();
  return (seriesId: number, tab: RtTab) => {
    cardTarget = { seriesId, tab, opened: cardTarget.opened + 1 };
    for (const listener of listeners) {
      listener();
    }
    shell.openScreen("karta-radioterapie");
  };
}

/**
 * A Chameleon form: label/control pairs two per row, red labels for
 * required fields, textareas across the row, "?" buttons for pickers.
 */
export function RtFields({
  sections,
  data,
  onChange,
  readOnly = false,
  pickers,
  sectionRefs,
}: {
  sections: readonly RtSection[];
  data: RtData;
  onChange: (key: string, value: string) => void;
  readOnly?: boolean;
  /** Field key → opens its picker ("?" button next to the field). */
  pickers?: Record<string, () => void>;
  /** Section title → its element, for the jump buttons (Žádost, Klasifikace). */
  sectionRefs?: Map<string, HTMLElement>;
}) {
  return (
    <div className="rt-form">
      {sections.map((section) => (
        <fieldset
          key={section.title ?? ""}
          className="rt-form__section"
          ref={(element) => {
            if (element !== null && section.title !== null) {
              sectionRefs?.set(section.title, element);
            }
          }}
        >
          {section.title === null ? null : (
            <legend className="rt-form__title">{section.title}</legend>
          )}
          {section.fields.map((field) => {
            const value = data[field.key] ?? "";
            const disabled = readOnly || field.input === "readonly";
            const picker = pickers?.[field.key];
            let control;
            switch (field.input) {
              case "textarea": {
                control = (
                  <textarea
                    value={value}
                    disabled={disabled}
                    onChange={(event) =>
                      onChange(field.key, event.target.value)
                    }
                  />
                );
                break;
              }
              case "select": {
                control = (
                  <select
                    value={value}
                    disabled={disabled}
                    onChange={(event) =>
                      onChange(field.key, event.target.value)
                    }
                  >
                    <option value="">?</option>
                    {(field.options ?? []).map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                );
                break;
              }
              case "toggle": {
                const on = value === "ANO";
                control = (
                  <button
                    type="button"
                    className="rt-form__toggle"
                    aria-pressed={on}
                    disabled={disabled}
                    onClick={() => onChange(field.key, on ? "NE" : "ANO")}
                  >
                    {on ? "ANO" : "NE"}
                  </button>
                );
                break;
              }
              case "text":
              case "date":
              case "number":
              case "readonly": {
                control = (
                  <input
                    type={field.input === "readonly" ? "text" : field.input}
                    value={value}
                    disabled={disabled}
                    onChange={(event) =>
                      onChange(field.key, event.target.value)
                    }
                  />
                );
                break;
              }
            }
            return (
              <label
                key={field.key}
                className={`rt-form__field rt-form__field--${field.input}`}
              >
                <span
                  className={
                    field.required === true
                      ? "rt-form__label is-required"
                      : "rt-form__label"
                  }
                >
                  {field.label}
                </span>
                <span className="rt-form__control">
                  {control}
                  {picker === undefined ? null : (
                    <button
                      type="button"
                      className="rt-form__pick"
                      disabled={readOnly}
                      onClick={picker}
                    >
                      ??
                    </button>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}

/** A record or request as read-only text ("Konzilium: 27.03.2025 09:57, autor: …", then the filled fields). */
export function RtPreview({
  title,
  sections,
  entry: { createdAt, author, data },
}: {
  title: string;
  sections: readonly RtSection[];
  entry: { createdAt: string; author: StaffRef; data: RtData };
}) {
  return (
    <div className="rt-preview">
      <p>
        <u>
          <b>{title}:</b>
        </u>{" "}
        <b>{displayDateTime(createdAt)}</b>, autor:{" "}
        <b>{staffFormalName(author)}</b>
      </p>
      {sections.map((section) => (
        <div key={section.title ?? ""}>
          {section.title === null ? null : (
            <p>
              <u>
                <b>{section.title}</b>
              </u>
            </p>
          )}
          {section.fields
            .filter((field) => (data[field.key] ?? "") !== "")
            .map((field) =>
              field.input === "textarea" ? (
                <p key={field.key}>
                  <u>{field.label}:</u>
                  <br />
                  {data[field.key]}
                </p>
              ) : (
                <p key={field.key}>
                  {field.label}:{" "}
                  <b>
                    {field.input === "date"
                      ? displayDate(data[field.key] ?? null)
                      : data[field.key]}
                  </b>
                </p>
              ),
            )}
        </div>
      ))}
    </div>
  );
}

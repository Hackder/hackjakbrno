import { useRef } from "preact/hooks";

import { ATTACHMENT_TYPES, MAX_ATTACHMENTS } from "../../shared/report.ts";
import { type Draft, removeAttachment } from "../core/store.ts";
import { Icon } from "./icons.tsx";

// Images attached to the report (what the replay cannot see: a print
// dialog, another program). A small picker button in the form's footer;
// the thumbnails, each with a remove button, only once there are some.
// Pasting and dropping go through the form (App.tsx).

interface ImageButtonProps {
  draft: Draft;
  sending: boolean;
  onAttach: (files: File[]) => void;
}

export function ImageButton({ draft, sending, onAttach }: ImageButtonProps) {
  const picker = useRef<HTMLInputElement>(null);
  const full = draft.attachments.length >= MAX_ATTACHMENTS;
  const label = full
    ? `Nejvýše ${String(MAX_ATTACHMENTS)} obrázků`
    : "Přiložit obrázek (lze i vložit Ctrl+V nebo přetáhnout)";
  return (
    <>
      <button
        type="button"
        class="btn btn--ghost btn--icon images__button"
        aria-label={label}
        title={label}
        disabled={sending || full}
        onClick={() => picker.current?.click()}
      >
        <Icon name="image" size={18} />
      </button>
      <input
        ref={picker}
        type="file"
        accept={ATTACHMENT_TYPES.join(",")}
        multiple
        hidden
        onChange={(event) => {
          const input = event.currentTarget;
          onAttach([...(input.files ?? [])]);
          input.value = "";
        }}
      />
    </>
  );
}

interface ImageListProps {
  draft: Draft;
  sending: boolean;
  /** Why files were turned away; "" when none were. */
  error: string;
}

export function ImageList({ draft, sending, error }: ImageListProps) {
  const { attachments } = draft;
  if (attachments.length === 0 && error === "") {
    return null;
  }
  return (
    <section class="images">
      {attachments.length > 0 && (
        <ul class="images__list">
          {attachments.map((attachment, index) => (
            <li
              key={`${String(index)}-${attachment.name}`}
              class="images__item"
            >
              <img
                src={`data:${attachment.type};base64,${attachment.dataBase64}`}
                alt={attachment.name}
                title={attachment.name}
              />
              <button
                type="button"
                class="images__remove"
                aria-label={`Odebrat ${attachment.name}`}
                title="Odebrat"
                disabled={sending}
                onClick={() => removeAttachment(index)}
              >
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error !== "" && (
        <p class="images__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

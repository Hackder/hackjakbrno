import type { Busy } from "../post.ts";
import { TextField } from "./form.tsx";
import { Confirm } from "./popover.tsx";

/**
 * A write-only secret (a password, an API key): what is stored is never
 * rendered, only that it is there and maybe its end, as the empty field's
 * placeholder. Typing replaces it; left empty, the field keeps it. Where
 * nothing stored is valid, a quiet Smazat inside the field clears it after
 * asking. A new `id` (after a save) empties the field.
 */
export function SecretField({
  id,
  label,
  name,
  hint,
  error,
  saved,
  autocomplete = "off",
  clear,
}: {
  id: string;
  label: string;
  name: string;
  hint?: string | undefined;
  error?: string | undefined;
  /** Null: nothing is stored; else the stored value's end, "" if unknown. */
  saved: string | null;
  autocomplete?: string;
  /** Clears the stored value; shown while there is one. */
  clear?: { busy: Busy; action: string; description: string } | undefined;
}) {
  return (
    <TextField
      id={id}
      label={label}
      name={name}
      type="password"
      value=""
      autocomplete={autocomplete}
      placeholder={
        saved === null
          ? "Nic není uloženo"
          : `Uloženo${saved === "" ? "" : ` ••••${saved}`}`
      }
      hint={
        saved === null
          ? hint
          : `${hint === undefined ? "" : `${hint} `}Prázdné pole ponechá uložené.`
      }
      error={error}
      trailing={
        saved !== null && clear !== undefined ? (
          <Confirm
            id={`${id}-clear`}
            label="Smazat"
            title={`Smazat uložené pole „${label}“?`}
            description={clear.description}
            confirmLabel="Smazat"
            busy={clear.busy}
            action={clear.action}
          />
        ) : undefined
      }
    />
  );
}

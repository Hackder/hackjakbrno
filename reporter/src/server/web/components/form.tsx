import type { PropsWithChildren } from "hono/jsx";
import { cn } from "../../utils.ts";
import type { Busy } from "../post.ts";
import { BusyLabel } from "./busy.tsx";

// The portal's form controls: one component per kind, so every form looks
// the same. Fields are a <label> around their control, with an optional hint
// and the server's validation error under it.

const BUTTON = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  outline:
    "border-input bg-background hover:bg-accent hover:text-accent-foreground border",
};

/**
 * A button running an action under its busy state (src/server/web/post.ts):
 * `click` is its `data-on:click`; a submit button runs its form's instead.
 * Without `busy` it is a plain button (the login page's, which has no
 * scripts). `class` sizes it.
 */
export function Button({
  label,
  variant,
  busy,
  click,
  submit = false,
  class: className,
}: {
  label: string;
  variant: keyof typeof BUTTON;
  busy?: Busy;
  click?: string;
  submit?: boolean;
  class?: string;
}) {
  return (
    <button
      type={submit ? "submit" : "button"}
      class={cn(
        "inline-flex h-8 shrink-0 items-center justify-center rounded-md px-3 text-sm font-medium transition-colors",
        BUTTON[variant],
        className,
      )}
      data-on:click={click}
      data-attr:aria-busy={busy?.aria}
    >
      <BusyLabel label={label} />
    </button>
  );
}

interface FieldProps {
  label: string;
  hint?: string | undefined;
  /** The server's verdict on the last submitted value. */
  error?: string | undefined;
}

function Field({
  label,
  hint,
  error,
  children,
}: PropsWithChildren<FieldProps>) {
  return (
    <label class="block">
      <span class="text-sm font-medium">{label}</span>
      {children}
      {hint !== undefined && (
        <span class="text-muted-foreground mt-1.5 block text-sm">{hint}</span>
      )}
      {error !== undefined && (
        <span class="text-destructive mt-1.5 block text-sm" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

const CONTROL =
  "border-input bg-background focus-visible:ring-ring aria-invalid:border-destructive mt-1.5 block w-full rounded-md border px-3 outline-none focus-visible:ring-2";

/**
 * A one-line field. A morph changes its value only when the rendered
 * `value` does, so a re-render keeps what the user is typing; a new `id`
 * makes it a new, empty element.
 */
export function TextField({
  name,
  value,
  type = "text",
  id,
  required = false,
  autocomplete,
  autofocus = false,
  ...field
}: FieldProps & {
  name: string;
  value: string;
  type?: "text" | "url" | "password";
  id?: string;
  required?: boolean;
  autocomplete?: string;
  autofocus?: boolean;
}) {
  return (
    <Field {...field}>
      <input
        id={id}
        type={type}
        name={name}
        value={value}
        required={required}
        autocomplete={autocomplete}
        autofocus={autofocus}
        aria-invalid={field.error !== undefined}
        class={cn(CONTROL, "h-10")}
      />
    </Field>
  );
}

/** A multi-line field; keeps what the user types like <TextField>. */
export function TextArea({
  name,
  value,
  rows,
  ...field
}: FieldProps & { name: string; value: string; rows: number }) {
  return (
    <Field {...field}>
      <textarea
        name={name}
        rows={rows}
        aria-invalid={field.error !== undefined}
        class={cn(CONTROL, "py-2 font-mono text-sm")}
      >
        {value}
      </textarea>
    </Field>
  );
}

/** A choice of `options` ([value, label]); keeps the user's pick like <TextField>. */
export function Select({
  name,
  value,
  options,
  ...field
}: FieldProps & {
  name: string;
  value: string;
  options: [string, string][];
}) {
  return (
    <Field {...field}>
      <select
        name={name}
        aria-invalid={field.error !== undefined}
        class={cn(CONTROL, "h-10")}
      >
        {options.map(([option, label]) => (
          <option key={option} value={option} selected={option === value}>
            {label}
          </option>
        ))}
      </select>
    </Field>
  );
}

import type { PropsWithChildren } from "hono/jsx";
import type { JSX } from "hono/jsx/jsx-runtime";
import { cn, exhaustiveCheck } from "../../utils.ts";
import type { Busy } from "../post.ts";
import type { FormState } from "../session.ts";
import { Badge } from "./badge.tsx";
import { BusyIcon, BusyLabel } from "./busy.tsx";
import { Icon, type IconKind } from "./icon.tsx";
import { SEGMENT, Segmented } from "./segmented.tsx";

// The portal's form controls: one component per kind, so every form looks
// the same. Fields are a <label> around their control, with an optional hint
// and the server's validation error under it.

const BUTTON = {
  primary: "bg-accent text-white hover:bg-accent-hover",
  secondary:
    "bg-surface text-fg border-line-strong hover:bg-subtle border shadow-[0_1px_0_rgb(26_34_43/0.04)]",
  danger: "bg-danger text-white hover:brightness-95",
  ghost: "text-fg-2 hover:bg-subtle hover:text-fg",
  "ghost-danger": "text-danger hover:bg-danger-soft",
};

const BUTTON_SIZE = {
  md: "h-8 px-3 text-sm",
  sm: "h-7 px-2.5 text-xs",
};

/**
 * A button: an action under its busy state (src/server/web/post.ts), a
 * link (`href`), or the opener of a popover (`popover`, see ./popover.tsx).
 * `click` is its `data-on:click`; a submit button runs its form's instead.
 * Without `busy` it is a plain button (the login page's, which has no
 * scripts). A busy button's icon, or its label when it has none, turns into
 * the spinner. `class` sizes it.
 */
export function Button({
  label,
  variant,
  size = "md",
  icon,
  trailingIcon,
  busy,
  click,
  submit = false,
  save = false,
  testsSaved = false,
  href,
  external = false,
  disabled = false,
  popover,
  class: className,
}: {
  label: string;
  variant: keyof typeof BUTTON;
  size?: keyof typeof BUTTON_SIZE;
  icon?: IconKind;
  /** After the label ("Další ›"); not a busy state's. */
  trailingIcon?: IconKind;
  busy?: Busy;
  click?: string;
  submit?: boolean;
  /**
   * A form's save (a submit button): disabled until a field differs from
   * what is saved, and leaving the page asks first while one does
   * (`data-unsaved` in static/script.js).
   */
  save?: boolean;
  /**
   * Acts on what its form has saved (a connection test): disabled while
   * the form has unsaved changes (the form's `save` button does it).
   */
  testsSaved?: boolean;
  href?: string;
  /** `href` is outside the portal (ALVAO, a file): it opens in a new tab. */
  external?: boolean;
  disabled?: boolean;
  /** The id of the popover it opens, or closes ("hide") from inside it. */
  popover?: { id: string; action?: "hide" };
  class?: string;
}) {
  const classes = cn(
    // Pressed, it gives a little (120 ms, not under reduced motion).
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[color,background-color,border-color,scale] duration-150 ease-out select-none active:scale-[0.97] active:duration-100 disabled:pointer-events-none disabled:opacity-45 motion-reduce:active:scale-100",
    BUTTON_SIZE[size],
    BUTTON[variant],
    // Its tooltip says why it is disabled, so it still takes the pointer.
    testsSaved &&
      "disabled:pointer-events-auto disabled:cursor-default disabled:bg-surface disabled:active:scale-100",
    className,
  );
  const content = (
    <>
      {icon === undefined ? (
        <BusyLabel label={label} />
      ) : (
        <>
          <BusyIcon icon={icon} class="text-[1.15em]" />
          {label}
        </>
      )}
      {trailingIcon !== undefined && (
        <Icon icon={trailingIcon} class="text-[1.15em]" aria-hidden="true" />
      )}
    </>
  );
  if (href !== undefined && !disabled) {
    return (
      <a
        href={href}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener noreferrer" : undefined}
        class={classes}
      >
        {content}
      </a>
    );
  }
  return (
    <button
      type={submit || save ? "submit" : "button"}
      class={classes}
      disabled={disabled || save}
      data-unsaved={save ? "" : undefined}
      data-tests-saved={testsSaved ? "" : undefined}
      data-preserve-attr={save || testsSaved ? "disabled title" : undefined}
      data-on:click={click}
      data-attr:aria-busy={busy?.aria}
      popovertarget={popover?.id}
      popovertargetaction={popover?.action}
    >
      {content}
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
    <label class="flex min-w-0 flex-col gap-1.5">
      <span class="text-xs font-medium">{label}</span>
      {children}
      {hint !== undefined && <span class="text-fg-3 text-2xs">{hint}</span>}
      <FieldError error={error} />
    </label>
  );
}

function FieldError({ error }: { error: string | undefined }) {
  if (error === undefined) {
    return null;
  }
  return (
    <span class="text-danger text-2xs flex items-center gap-1" role="alert">
      <Icon icon="warning-circle" class="text-xs" aria-hidden="true" />
      {error}
    </span>
  );
}

const CONTROL =
  "bg-surface border-line-strong text-fg placeholder:text-fg-3 hover:border-fg-3 focus:border-accent focus:ring-accent/15 aria-invalid:border-danger aria-invalid:focus:ring-danger/15 w-full rounded-md border px-3 text-sm transition-colors outline-none focus:ring-3";

/**
 * A one-line field. A morph changes its value only when the rendered
 * `value` does, so a re-render keeps what the user is typing; a new `id`
 * makes it a new, empty element. `trailing` (a small button) sits inside
 * its right end, centred.
 */
export function TextField({
  name,
  value,
  type = "text",
  id,
  required = false,
  autocomplete,
  autofocus = false,
  placeholder,
  trailing,
  ...field
}: FieldProps & {
  name: string;
  value: string;
  type?: "text" | "url" | "password" | "number";
  id?: string | undefined;
  required?: boolean | undefined;
  autocomplete?: string;
  autofocus?: boolean;
  placeholder?: string;
  trailing?: JSX.Element | undefined;
}) {
  return (
    <Field {...field}>
      <span class="relative block">
        <input
          id={id}
          type={type}
          name={name}
          value={value}
          required={required}
          autocomplete={autocomplete}
          autofocus={autofocus}
          placeholder={placeholder}
          aria-invalid={field.error !== undefined}
          class={cn(CONTROL, "h-9", trailing !== undefined && "pr-20")}
        />
        {trailing !== undefined && (
          <span class="absolute inset-y-0 right-1 flex items-center">
            {trailing}
          </span>
        )}
      </span>
    </Field>
  );
}

/**
 * A multi-line field (a prompt), collapsed to one row: its label and hint
 * and whether its value is `edited` or the default. The row opens it in
 * place (a native <details>); closed, its textarea is still in the form and
 * sent. A morph keeps it open or closed as the user left it, and keeps what
 * they type like <TextField>; with an error it renders open.
 */
export function TextArea({
  label,
  hint,
  error,
  name,
  value,
  rows,
  edited,
}: FieldProps & {
  name: string;
  value: string;
  rows: number;
  edited: boolean;
}) {
  const invalid = error !== undefined;
  return (
    <details
      open={invalid}
      data-preserve-attr={invalid ? undefined : "open"}
      class="group border-line rounded-lg border"
    >
      <summary class="hover:bg-subtle/60 focus-visible:outline-accent flex cursor-pointer list-none items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-150 group-open:rounded-b-none focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden">
        <Icon
          icon="caret-right"
          aria-hidden="true"
          class="text-fg-3 shrink-0 text-xs transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
        />
        <span class="mr-auto">
          <RowLabel label={label} hint={hint} />
        </span>
        <Badge variant={edited ? "accent" : "neutral"}>
          {edited ? "Upraveno" : "Výchozí"}
        </Badge>
      </summary>
      <div class="flex flex-col gap-1.5 px-3 pt-1 pb-3">
        <textarea
          name={name}
          rows={rows}
          aria-label={label}
          aria-invalid={invalid}
          class={cn(CONTROL, "py-2 font-mono text-xs leading-relaxed")}
        >
          {value}
        </textarea>
        <FieldError error={error} />
      </div>
    </details>
  );
}

/**
 * A choice of `options` ([value, label]); keeps the user's pick like
 * <TextField>. The native arrow is replaced by a caret inside the field,
 * which the text never runs under.
 */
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
      <span class="relative block">
        <select
          name={name}
          aria-invalid={field.error !== undefined}
          class={cn(CONTROL, "h-9 cursor-pointer appearance-none pr-9")}
        >
          {options.map(([option, label]) => (
            <option key={option} value={option} selected={option === value}>
              {label}
            </option>
          ))}
        </select>
        <Icon
          icon="caret-down"
          aria-hidden="true"
          class="text-fg-3 pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs"
        />
      </span>
    </Field>
  );
}

/**
 * An on/off setting as one row: its label and hint on the left, a checkbox
 * drawn as a switch on the right, which a form sends ("on") only when it is
 * on. Its own fields (`children`) sit under the row and show only while it
 * is on (input.css); hidden, they are still sent. A morph changes it only
 * when the rendered `checked` does, so a re-render keeps the user's flip
 * like <TextField>.
 */
export function SwitchField({
  label,
  hint,
  name,
  checked,
  children,
}: PropsWithChildren<{
  label: string;
  hint?: string | undefined;
  name: string;
  checked: boolean;
}>) {
  return (
    <div data-switch class="flex flex-col gap-4">
      <label class="flex min-w-0 cursor-pointer items-center justify-between gap-4">
        <RowLabel label={label} hint={hint} />
        <span class="relative flex shrink-0">
          <input
            type="checkbox"
            name={name}
            checked={checked}
            class="peer absolute inset-0 m-0 cursor-pointer opacity-0"
          />
          <span
            aria-hidden="true"
            class="bg-line-strong peer-checked:bg-accent peer-hover:brightness-95 peer-focus-visible:ring-accent/25 pointer-events-none h-5 w-9 rounded-full transition-colors duration-150 peer-focus-visible:ring-3 after:mt-0.5 after:ml-0.5 after:block after:size-4 after:rounded-full after:bg-white after:shadow-[0_1px_2px_rgb(26_34_43/0.2)] after:transition-transform after:duration-150 peer-checked:after:translate-x-4 motion-reduce:after:transition-none"
          />
        </span>
      </label>
      {children !== undefined && <div data-when-on>{children}</div>}
    </div>
  );
}

/** A row's name and hint, left of its control (a switch, a choice). */
function RowLabel({
  label,
  hint,
}: {
  label: string;
  hint?: string | undefined;
}) {
  return (
    <span class="flex min-w-0 flex-col gap-1">
      <span class="text-xs font-medium">{label}</span>
      {hint !== undefined && <span class="text-fg-3 text-2xs">{hint}</span>}
    </span>
  );
}

/** One option of a <ChoiceField>. */
export interface ChoiceOption {
  value: string;
  label: string;
  /** Its own fields: shown while it is chosen. */
  content?: JSX.Element | undefined;
  /** Shown while it is not chosen (e.g. clearing what it has stored). */
  idle?: JSX.Element | undefined;
}

/**
 * One of a few exclusive options (at most three) as one row: label and
 * hint on the left, a segmented control of radios on the right. Under it
 * only the chosen option's fields (input.css); the others' are hidden but
 * still sent, so switching back and forth loses nothing. A morph keeps the
 * user's pick like <SwitchField>.
 */
export function ChoiceField({
  label,
  hint,
  name,
  value,
  options,
}: {
  label: string;
  hint?: string | undefined;
  name: string;
  value: string;
  options: ChoiceOption[];
}) {
  return (
    <div data-choice class="flex flex-col gap-4">
      {/* The options go under the label when both do not fit beside. */}
      <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div class="min-w-0 flex-1 basis-56">
          <RowLabel label={label} hint={hint} />
        </div>
        <Segmented label={label}>
          {options.map((option, index) => (
            <label key={option.value} class={SEGMENT}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={option.value === value}
                data-index={String(index)}
                class="sr-only"
              />
              {option.label}
            </label>
          ))}
        </Segmented>
      </div>
      {options.map(
        (option, index) =>
          option.content !== undefined && (
            <div key={option.value} data-panel={String(index)}>
              {option.content}
            </div>
          ),
      )}
      {options.map(
        (option, index) =>
          option.idle !== undefined && (
            <div key={option.value} data-idle={String(index)}>
              {option.idle}
            </div>
          ),
      )}
    </div>
  );
}

/** "Uloženo" or "Neuloženo", in a form's footer. */
export function FormOutcome({ state }: { state: FormState | undefined }) {
  switch (state?.kind) {
    case undefined:
      return null;
    case "saved":
      return (
        <output class="text-ok flex items-center gap-1 text-xs">
          <Icon icon="check-circle" class="text-sm" aria-hidden="true" />
          Uloženo
        </output>
      );
    case "invalid":
      return (
        <p class="text-danger flex items-center gap-1 text-xs" role="alert">
          <Icon icon="warning-circle" class="text-sm" aria-hidden="true" />
          Neuloženo: opravte označená pole.
        </p>
      );
    default:
      return exhaustiveCheck(state);
  }
}

const PICKER = {
  zone: "border-line-strong hover:border-fg-3 data-over:border-accent data-over:bg-accent-soft flex flex-col items-center gap-1 rounded-lg border border-dashed px-6 py-7 text-center transition-colors duration-150",
  button: cn(
    BUTTON_SIZE.md,
    BUTTON.secondary,
    "inline-flex items-center gap-1.5 rounded-md font-medium whitespace-nowrap",
  ),
  icon: cn(
    BUTTON.ghost,
    "inline-flex size-7 items-center justify-center rounded-md text-sm transition-colors duration-150",
  ),
};

/**
 * Files for its form (a multipart one, posted with `busy(...).submit`): a
 * transparent file input over the whole control, so a click opens the
 * file dialog and files dropped on it fill it; a choice submits the form
 * at once. `look`: a dashed drop area with a hint, a secondary button, or
 * a small icon button (its label the tooltip). A new `id` makes it a new,
 * empty input (after a successful upload), so the same file can be chosen
 * again.
 */
export function FilePicker({
  id,
  name,
  label,
  hint,
  accept,
  multiple = false,
  look = "button",
  busy,
}: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  accept: string;
  multiple?: boolean;
  look?: keyof typeof PICKER;
  busy: Busy;
}) {
  const zone = look === "zone";
  return (
    <label
      data-attr:aria-busy={busy.aria}
      data-on:dragenter="el.toggleAttribute('data-over', true)"
      data-on:dragleave="el.toggleAttribute('data-over', false)"
      data-on:drop="el.toggleAttribute('data-over', false)"
      title={look === "icon" ? label : undefined}
      class={cn(
        "has-[:focus-visible]:outline-accent relative cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
        PICKER[look],
      )}
    >
      <input
        id={id}
        type="file"
        name={name}
        accept={accept}
        multiple={multiple}
        data-on:change="el.files.length > 0 && el.form.requestSubmit()"
        class="absolute inset-0 cursor-pointer opacity-0"
      />
      <BusyIcon
        icon="upload-simple"
        class={zone ? "text-fg-3 mb-1 text-2xl" : "text-[1.15em]"}
      />
      <span
        class={cn(zone && "text-sm font-medium", look === "icon" && "sr-only")}
      >
        {label}
      </span>
      {hint !== undefined && <span class="text-fg-3 text-2xs">{hint}</span>}
    </label>
  );
}

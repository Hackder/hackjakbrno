import { type ReactNode, useContext, useEffect, useEffectEvent } from "react";

import { useFaultedAction } from "../faults.tsx";
import { Icon, type IconName } from "../shell/icons.tsx";
import { WindowContext } from "../shell/state.tsx";

/**
 * The right-hand action column. Children are ActionButtons plus optional
 * `<div className="action-gap" />` spacers, `<div className="action-label">`
 * captions and a `<div className="action-bottom">` group pinned to the bottom.
 */
export function ActionPanel({
  caption,
  children,
}: {
  caption: string;
  children: ReactNode;
}) {
  return (
    <aside className="action-panel" aria-label={caption}>
      <div className="action-panel__caption">{caption}</div>
      {children}
    </aside>
  );
}

type ActionTone =
  | "blue"
  | "green"
  | "red"
  | "lavender"
  | "mint"
  | "yellow"
  | "olive"
  | "orange"
  | "state";

interface ActionButtonProps {
  /** Stable id: fault targeting uses it as the actionId. */
  id: string;
  label: string;
  /** "F3" makes the label "F3-<label>" and binds the key while the window is active. */
  fkey?: string;
  icon?: IconName;
  tone: ActionTone;
  disabled?: boolean;
  /** Smaller variant (the čekárna state buttons). */
  small?: boolean;
  /** Icon-only square button; the label becomes its tooltip (Nová událost icon column). */
  iconOnly?: boolean;
  /** Absent for the buttons the mock shows but does not implement. */
  onClick?: () => void;
}

/** A panel button; clicks and its F-key go through fault injection. */
export function ActionButton({
  id,
  label,
  fkey,
  icon,
  tone,
  disabled = false,
  small = false,
  iconOnly = false,
  onClick,
}: ActionButtonProps) {
  const run = useFaultedAction(id, onClick ?? (() => undefined));
  const active = useContext(WindowContext)?.active ?? true;
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === fkey && !disabled) {
      event.preventDefault();
      run();
    }
  });
  useEffect(() => {
    if (!active || fkey === undefined) {
      return undefined;
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, fkey]);
  return (
    <button
      type="button"
      className={`action-button action-button--${tone}${small ? " action-button--small" : ""}${iconOnly ? " action-button--icon" : ""}`}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      disabled={disabled}
      data-action-id={id}
      onClick={run}
    >
      {icon === undefined ? null : <Icon name={icon} size={small ? 18 : 26} />}
      {iconOnly ? null : (
        <span>{fkey === undefined ? label : `${fkey}-${label}`}</span>
      )}
    </button>
  );
}

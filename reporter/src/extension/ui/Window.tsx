import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import { Icon, type IconName } from "./icons.tsx";

// Chameleon's window frame (its WindowFrame/Modal): title bar with the
// window icons, dragged by the title bar the way Chameleon drags.

interface WindowProps {
  title: string;
  icon: IconName;
  /** Close button and Esc; without it the window cannot be closed. */
  onClose: (() => void) | undefined;
  children: ComponentChildren;
}

export function Window({ title, icon, onClose, children }: WindowProps) {
  const ref = useRef<HTMLElement>(null);
  // Where the user dragged it, relative to its spot in the stylesheet. Purely
  // presentational, so it lives here (like Chameleon's Modal keeps its own
  // offset) and resets when the window unmounts.
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  // Esc closes. (Chameleon's own dialogs ignore Esc; ours keep it so they
  // are quick to dismiss.)
  useEffect(() => {
    const element = ref.current;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose?.();
      }
    }
    element?.addEventListener("keydown", onKeyDown);
    return () => element?.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Chameleon's title-bar drag (WindowFrame.track "move"): the DOM follows
  // the pointer, the pointer is kept inside the viewport and never above the
  // point where the title bar was grabbed, so the title bar stays reachable.
  function drag(event: PointerEvent) {
    const element = ref.current;
    const onButton =
      event.target instanceof Element &&
      event.target.closest("button") !== null;
    if (element === null || event.button !== 0 || onButton) {
      return;
    }
    event.preventDefault();
    const style = element.style;
    const start = offset;
    const top = event.clientY - element.getBoundingClientRect().top;
    let next = start;
    function move(moveEvent: PointerEvent) {
      const px = Math.min(Math.max(moveEvent.clientX, 0), window.innerWidth);
      const py = Math.min(Math.max(moveEvent.clientY, top), window.innerHeight);
      next = {
        x: start.x + px - event.clientX,
        y: start.y + py - event.clientY,
      };
      style.setProperty("translate", `${String(next.x)}px ${String(next.y)}px`);
    }
    function end() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (next !== start) {
        setOffset(next);
      }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  return (
    <section
      ref={ref}
      class="window"
      aria-label={title}
      style={{ translate: `${String(offset.x)}px ${String(offset.y)}px` }}
    >
      <div class="titlebar" onPointerDown={drag}>
        <h2 class="titlebar__text">
          <Icon name={icon} size={14} /> {title}
        </h2>
        <span class="window-icons">
          <span class="window-icon window-icon--olive">
            <Icon name="chat" size={16} />
          </span>
          {onClose === undefined ? null : (
            <button
              type="button"
              class="window-icon window-icon--red"
              aria-label="Zavřít"
              title="Zavřít"
              onClick={onClose}
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </span>
      </div>
      {children}
    </section>
  );
}

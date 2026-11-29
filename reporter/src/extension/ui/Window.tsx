import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";

import { Icon } from "./icons.tsx";

// Chameleon's window frame (its WindowFrame/Modal): a title bar to drag it
// by, with tabs, minimize, maximize and close buttons, and edges and corners
// to resize it from. Only the user moves or resizes it; its top-left corner is its
// anchor. Hidden, it keeps its content, place and size.

interface WindowProps {
  /** The window's element; App.tsx keeps it in the top layer. */
  frame: RefObject<HTMLElement | null>;
  label: string;
  shown: boolean;
  /** The title bar's content: the tabs. */
  bar: ComponentChildren;
  /** Minimize button. */
  onMinimize: () => void;
  /** Close button; without it the button is disabled. */
  onClose: (() => void) | undefined;
  /** Esc, from anywhere in the window. */
  onEscape: () => void;
  /** Ctrl/⌘+Enter, from anywhere in the window. */
  onSubmit: (() => void) | undefined;
  children: ComponentChildren;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MIN_W = 360;
const MIN_H = 260;
// Height of the dock in styles.css (.dock): the window opens above it.
const DOCK_H = 101;
const EDGES = ["n", "s", "e", "w", "nw", "ne", "sw", "se"] as const;
type Grip = (typeof EDGES)[number] | "move";

function clamp(value: number, [min, max]: readonly [number, number]): number {
  return Math.min(Math.max(value, min), max);
}

/** The rect, moved and shrunk only as far as needed to be inside the viewport. */
function inViewport({ x, y, w, h }: Rect): Rect {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fitW = clamp(w, [Math.min(MIN_W, vw), vw]);
  const fitH = clamp(h, [Math.min(MIN_H, vh), vh]);
  return {
    x: clamp(x, [0, vw - fitW]),
    y: clamp(y, [0, vh - fitH]),
    w: fitW,
    h: fitH,
  };
}

// Over the left menu and calendar, just above the dock, left of the grid.
// Tall enough for the text box and a whole help suggestion (text, three
// steps, the manual, "Pomohlo to?") without scrolling; fits a 768 px screen.
function initialRect(): Rect {
  const h = 650;
  return inViewport({
    x: 8,
    y: window.innerHeight - DOCK_H - 8 - h,
    w: 400,
    h,
  });
}

export function Window({
  frame: ref,
  label,
  shown,
  bar,
  onMinimize,
  onClose,
  onEscape,
  onSubmit,
  children,
}: WindowProps) {
  // Position and size are presentational, so they live here (like
  // Chameleon's Modal keeps its own); the window stays mounted.
  const [rect, setRect] = useState(initialRect);
  const [maximized, setMaximized] = useState(false);
  // While dragging, frames (the PDF reader) must not take the pointer's
  // moves; pointer capture does not reach into the PDF viewer.
  const [dragging, setDragging] = useState(false);

  // A smaller viewport pushes the window back inside it.
  useEffect(() => {
    function onResize() {
      setRect((current) => inViewport(current));
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Esc for the window's owner, Ctrl/⌘+Enter submits. (Chameleon's own
  // dialogs ignore Esc; ours keep it so they are quick to get out of the way.)
  useEffect(() => {
    const element = ref.current;
    function onKeyDown(event: KeyboardEvent) {
      const modifier = event.ctrlKey || event.metaKey;
      if (event.key === "Escape") {
        onEscape();
      } else if (event.key === "Enter" && modifier && onSubmit !== undefined) {
        event.preventDefault();
        onSubmit();
      }
    }
    element?.addEventListener("keydown", onKeyDown);
    return () => element?.removeEventListener("keydown", onKeyDown);
  }, [ref, onEscape, onSubmit]);

  // Moves the window (title bar) or one of its edges (grips) with the
  // pointer, within the viewport and never below the minimum size.
  function track(event: PointerEvent, grip: Grip) {
    const onButton =
      event.target instanceof Element &&
      event.target.closest("button") !== null;
    if (event.button !== 0 || onButton || maximized) {
      return;
    }
    event.preventDefault();
    setDragging(true);
    const start = rect;
    function move(moveEvent: PointerEvent) {
      const dx = moveEvent.clientX - event.clientX;
      const dy = moveEvent.clientY - event.clientY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const next = { ...start };
      if (grip === "move") {
        next.x = clamp(start.x + dx, [0, vw - start.w]);
        next.y = clamp(start.y + dy, [0, vh - start.h]);
      } else {
        const right = start.x + start.w;
        const bottom = start.y + start.h;
        if (grip.includes("e")) {
          next.w = clamp(start.w + dx, [MIN_W, vw - start.x]);
        }
        if (grip.includes("s")) {
          next.h = clamp(start.h + dy, [MIN_H, vh - start.y]);
        }
        if (grip.includes("w")) {
          next.x = clamp(start.x + dx, [0, right - MIN_W]);
          next.w = right - next.x;
        }
        if (grip.includes("n")) {
          next.y = clamp(start.y + dy, [0, bottom - MIN_H]);
          next.h = bottom - next.y;
        }
      }
      setRect(next);
    }
    function end() {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  // Maximized, styles.css fills the viewport; the rect waits for restore.
  return (
    <section
      ref={ref}
      class={`window${maximized ? " window--max" : ""}${dragging ? " window--dragging" : ""}`}
      aria-label={label}
      popover="manual"
      hidden={!shown}
      tabIndex={-1}
      // A control disabled while focused (dictation starting, sending)
      // drops the focus to the page, where Esc and Ctrl/⌘+Enter no longer
      // reach the window: the window takes it back.
      onFocusOut={(event) => {
        const { target, relatedTarget } = event;
        if (
          relatedTarget === null &&
          target instanceof Element &&
          target.matches(":disabled")
        ) {
          ref.current?.focus();
        }
      }}
      style={
        maximized
          ? undefined
          : {
              left: `${String(rect.x)}px`,
              top: `${String(rect.y)}px`,
              width: `${String(rect.w)}px`,
              height: `${String(rect.h)}px`,
            }
      }
    >
      <div
        class="titlebar"
        onPointerDown={(event) => track(event, "move")}
        onDblClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("button") === null
          ) {
            setMaximized(!maximized);
          }
        }}
      >
        {bar}
        <button
          type="button"
          class="titlebar__button"
          aria-label="Minimalizovat"
          title="Minimalizovat (Esc), rozepsané hlášení zůstane"
          onClick={onMinimize}
        >
          <Icon name="minimize" size={16} />
        </button>
        <button
          type="button"
          class="titlebar__button"
          aria-label={maximized ? "Obnovit" : "Zvětšit"}
          title={maximized ? "Obnovit velikost" : "Zvětšit na celou obrazovku"}
          onClick={() => setMaximized(!maximized)}
        >
          <Icon name={maximized ? "restore" : "maximize"} size={16} />
        </button>
        <button
          type="button"
          class="titlebar__button titlebar__close"
          aria-label="Zavřít"
          title="Zavřít"
          disabled={onClose === undefined}
          onClick={onClose}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      {children}
      {maximized ? null : (
        <>
          <span class="grip" />
          {EDGES.map((edge) => (
            <span
              key={edge}
              class={`resize resize--${edge}`}
              onPointerDown={(event) => track(event, edge)}
            />
          ))}
        </>
      )}
    </section>
  );
}

import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
} from "react";

import { Icon, type IconName } from "./icons.tsx";

/** Position (CSS `translate`) and size of a floating window, in px. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const minWidth = 360;
const minHeight = 200;
const edges = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;
type Edge = (typeof edges)[number];

interface WindowFrameProps {
  title: string;
  icon?: IconName;
  /** Placement/sizing class: `window` (shell window), `modal …`, `error-dialog`. */
  className: string;
  /** Renders an open modal `<dialog>` instead of a `<section>`. */
  modal?: boolean;
  /** Where the frame floats; `null` leaves placement to CSS (maximized, or a modal's default spot). */
  rect: Rect | null;
  /** Edge/corner handles resize it (`rect` then also sets the size). */
  resizable?: boolean;
  zIndex?: number;
  /** Final rect after a drag by the title bar or a resize. */
  onRect: (rect: Rect) => void;
  onTitleDoubleClick?: () => void;
  onPointerDown?: () => void;
  /** Title-bar buttons left of the red ×. */
  buttons?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

/**
 * The Chameleon window frame, shared by shell windows and modals: dark title
 * bar (icon, title, buttons, red ×) over the body. While dragging, the DOM
 * follows the pointer directly (inline `translate`/`width`/`height`, so
 * session replay records it); `onRect` gets the result once at the end.
 */
export function WindowFrame({
  title,
  icon = "window",
  className,
  modal = false,
  rect,
  resizable = false,
  zIndex,
  onRect,
  onTitleDoubleClick,
  onPointerDown,
  buttons,
  onClose,
  children,
}: WindowFrameProps) {
  const ref = useRef<HTMLDialogElement>(null);

  function track(event: ReactPointerEvent, edge: Edge | "move") {
    const element = ref.current;
    if (element === null || event.button !== 0 || onButton(event)) {
      return;
    }
    event.preventDefault();
    const style = element.style;
    const start = {
      ...(rect ?? { x: 0, y: 0 }),
      width: element.offsetWidth,
      height: element.offsetHeight,
    };
    // The pointer stays inside the area the frame lives in; a moved frame keeps its title bar inside too.
    const area = (element.parentElement ?? element).getBoundingClientRect();
    const top =
      edge === "move"
        ? area.top + event.clientY - element.getBoundingClientRect().top
        : area.top;
    let next = start;
    function move(moveEvent: PointerEvent) {
      const px = Math.min(Math.max(moveEvent.clientX, area.left), area.right);
      const py = Math.min(Math.max(moveEvent.clientY, top), area.bottom);
      const dx = px - event.clientX;
      const dy = py - event.clientY;
      // Moving shifts the frame; resizing keeps the minimum size.
      if (edge === "move") {
        next = { ...start, x: start.x + dx, y: start.y + dy };
      } else {
        const right = start.x + start.width;
        const bottom = start.y + start.height;
        const x = edge.includes("w")
          ? Math.min(start.x + dx, right - minWidth)
          : start.x;
        const y = edge.includes("n")
          ? Math.min(start.y + dy, bottom - minHeight)
          : start.y;
        next = {
          x,
          y,
          width: edge.includes("e")
            ? Math.max(minWidth, start.width + dx)
            : right - x,
          height: edge.includes("s")
            ? Math.max(minHeight, start.height + dy)
            : bottom - y,
        };
      }
      style.setProperty("translate", `${next.x}px ${next.y}px`);
      if (resizable) {
        style.setProperty("width", `${next.width}px`);
        style.setProperty("height", `${next.height}px`);
      }
    }
    function end() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (next !== start) {
        onRect(next);
      }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  const floating = rect !== null;
  const Tag = modal ? "dialog" : "section";
  return (
    <Tag
      ref={ref}
      open={modal ? true : undefined}
      aria-modal={modal ? true : undefined}
      className={`${className}${floating ? " is-floating" : ""}`}
      aria-label={title}
      style={{
        zIndex,
        translate: floating ? `${rect.x}px ${rect.y}px` : undefined,
        width: floating && resizable ? rect.width : undefined,
        height: floating && resizable ? rect.height : undefined,
      }}
      onPointerDown={onPointerDown}
    >
      <div
        className="titlebar"
        onPointerDown={(event) => track(event, "move")}
        onDoubleClick={(event) => {
          if (!onButton(event)) {
            onTitleDoubleClick?.();
          }
        }}
      >
        <h2 className="titlebar__text">
          <Icon name={icon} size={14} /> {title}
        </h2>
        <span className="window-icons">
          {buttons}
          <button
            type="button"
            className="window-icon window-icon--red"
            aria-label="Zavřít"
            title="Zavřít"
            onClick={onClose}
          >
            <Icon name="close" size={16} />
          </button>
        </span>
      </div>
      {children}
      {floating && resizable
        ? edges.map((edge) => (
            <div
              key={edge}
              className={`frame-edge frame-edge--${edge}`}
              aria-hidden="true"
              onPointerDown={(event) => track(event, edge)}
            />
          ))
        : null}
    </Tag>
  );
}

/** Title-bar buttons keep their clicks: no drag, no maximize. */
function onButton(event: { target: EventTarget }): boolean {
  return (
    event.target instanceof Element && event.target.closest("button") !== null
  );
}

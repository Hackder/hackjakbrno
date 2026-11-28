import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  formatDayMonth,
  formatTime,
  now,
  weekdayName,
} from "../../shared/clock.ts";
import { patientName, patientSummaryLine } from "../../shared/api/patients.ts";
import { useApiErrors } from "../api.ts";
import { WarningDialog } from "../kit/Modal.tsx";
import { ScreenErrorBoundary, useRenderFault } from "../faults.tsx";
import { screenComponents } from "../screens/registry.ts";
import {
  type MenuItem,
  patientNavScreens,
  screenCatalogue,
  type ScreenId,
  topMenu,
} from "./catalogue.ts";
import { Icon } from "./icons.tsx";
import { PatientPicker } from "./PatientPicker.tsx";
import { WindowFrame } from "./WindowFrame.tsx";
import {
  type ShellWindow,
  usePatient,
  useSession,
  useShell,
  WindowContext,
} from "./state.tsx";

/** The whole Chameleon frame: header, menu bar, window list, the windows, dialogs. */
export function Shell() {
  const shell = useShell();
  const { windows, activeId, picker } = shell.state;
  const active = windows.find((w) => w.id === activeId) ?? null;
  const shellRef = useRef<HTMLDivElement>(null);
  const [sidebarWidth, setSidebarWidth] = useState(storedSidebarWidth);
  const collapsed = sidebarWidth === SIDEBAR_COLLAPSED;
  return (
    <div
      ref={shellRef}
      className={collapsed ? "shell is-collapsed" : "shell"}
      style={{ gridTemplateColumns: `${String(sidebarWidth)}px 1fr` }}
    >
      <Header window={active} />
      <div className="brand">Chameleon</div>
      <MenuBar />
      <nav className="window-list" aria-label="Otevřená okna">
        <div
          className="window-list__menu"
          title={collapsed ? "MENU" : undefined}
        >
          <Icon name="dots" size={14} /> <span>MENU</span>
        </div>
        {windows.map((w) => (
          <WindowListItem
            key={w.id}
            window={w}
            active={w.id === activeId}
            collapsed={collapsed}
          />
        ))}
      </nav>
      <SidebarResizer
        shellRef={shellRef}
        width={sidebarWidth}
        onResize={(width) => {
          setSidebarWidth(width);
          localStorage.setItem(SIDEBAR_KEY, String(width));
        }}
      />
      <main className="windows">
        {windows.map((w) => (
          <WindowContext
            key={w.id}
            value={{ window: w, active: w.id === activeId }}
          >
            <WindowView
              window={w}
              active={w.id === activeId}
              zIndex={shell.state.stack.indexOf(w.id) + 1}
            />
          </WindowContext>
        ))}
      </main>
      {picker === null ? null : (
        <PatientPicker
          onClose={() => shell.closePicker()}
          onPick={(patient) => shell.openScreen(picker.screenId, patient.id)}
        />
      )}
      <ErrorDialog />
    </div>
  );
}

// The MENU column is resizable from its right edge; dragged narrower than
// half-way between the collapsed and the minimum width, it collapses to icons.
const SIDEBAR_KEY = "chameleon.sidebarWidth";
const SIDEBAR_DEFAULT = 230;
const SIDEBAR_COLLAPSED = 56;
const SIDEBAR_MIN = 150;
const SIDEBAR_MAX = 420;

function sidebarWidthFor(raw: number): number {
  return raw < (SIDEBAR_COLLAPSED + SIDEBAR_MIN) / 2
    ? SIDEBAR_COLLAPSED
    : Math.round(Math.min(Math.max(raw, SIDEBAR_MIN), SIDEBAR_MAX));
}

function storedSidebarWidth(): number {
  const stored = Number(localStorage.getItem(SIDEBAR_KEY) ?? SIDEBAR_DEFAULT);
  return Number.isFinite(stored) ? sidebarWidthFor(stored) : SIDEBAR_DEFAULT;
}

/**
 * The drag handle on the MENU column's right edge. While dragging it writes
 * the width straight onto the shell (like window drags) and commits it on
 * release; double-click toggles collapsed / default width.
 */
function SidebarResizer({
  shellRef,
  width,
  onResize,
}: {
  shellRef: RefObject<HTMLDivElement | null>;
  width: number;
  onResize: (width: number) => void;
}) {
  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const shell = shellRef.current;
    if (event.button !== 0 || shell === null) {
      return;
    }
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    let next = width;
    function onMove(move: PointerEvent) {
      next = sidebarWidthFor(width + move.clientX - startX);
      shell?.style.setProperty(
        "grid-template-columns",
        `${String(next)}px 1fr`,
      );
      shell?.classList.toggle("is-collapsed", next === SIDEBAR_COLLAPSED);
    }
    function onUp() {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      onResize(next);
    }
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  }
  return (
    <div
      className="sidebar-resizer"
      aria-hidden="true"
      title="Táhněte pro změnu šířky menu"
      onPointerDown={onPointerDown}
      onDoubleClick={() =>
        onResize(
          width === SIDEBAR_COLLAPSED ? SIDEBAR_DEFAULT : SIDEBAR_COLLAPSED,
        )
      }
    />
  );
}

function Header({ window }: { window: ShellWindow | null }) {
  const shell = useShell();
  const session = useSession();
  const patient = usePatient(window?.patientId ?? null);
  const [clock, setClock] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setClock(now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  const date = clock.toPlainDate();
  return (
    <header className="header">
      <button type="button" className="header__print" aria-label="Tisk">
        <Icon name="printer" size={40} />
      </button>
      <button
        type="button"
        className="header__patient"
        onClick={() => shell.pickPatient()}
      >
        <span
          className={
            patient === null ? "header__name is-empty" : "header__name"
          }
        >
          {patient === null
            ? "Bez pacienta"
            : [patient.title, patientName(patient)]
                .filter((part) => part !== null)
                .join(" ")}
        </span>
        <span className="header__hint">klikněte pro výběr pacienta</span>
      </button>
      <button
        type="button"
        className="header__id"
        onClick={() => {
          if (patient !== null) {
            shell.openScreen("identifikace", patient.id);
          }
        }}
      >
        <span
          className={patient === null ? "header__rc is-empty" : "header__rc"}
        >
          {patient === null
            ? "ID | Číslo"
            : `${patient.birthNumber} | ${patient.flag ?? ""}`}
        </span>
        <span className="header__hint is-dim">Identifikace</span>
      </button>
      <div className="header__right">
        <div className="header__status">
          <span>
            {weekdayName(date)} {formatDayMonth(date)}{" "}
            {formatTime(clock.toPlainTime())} [{date.weekOfYear}.týden]
          </span>
          <span>
            {session === undefined
              ? ""
              : `${session.user?.login ?? ""}(${session.user?.role ?? ""}) | ${session.department?.code ?? ""} | `}
            <button type="button" className="header__link">
              Exit
            </button>
          </span>
          <span className="header__online" aria-hidden="true" />
        </div>
        <div className="header__version">
          <span>{session?.version}</span>
          <button type="button" className="header__link">
            Nastavení
          </button>
        </div>
      </div>
    </header>
  );
}

/** The green menu bar; `open` is the path of open (sub)menus, hover follows it like a desktop menu. */
function MenuBar() {
  const shell = useShell();
  const [open, setOpen] = useState<readonly string[]>([]);
  useEffect(() => {
    if (open.length === 0) {
      return undefined;
    }
    function close() {
      setOpen([]);
    }
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [open]);

  function run(item: MenuItem) {
    if ("screen" in item) {
      shell.openScreen(item.screen);
    } else if ("command" in item && item.command === "pick-patient") {
      shell.pickPatient();
    } else if ("command" in item) {
      shell.close(shell.state.activeId);
    }
  }

  function list(items: readonly MenuItem[], path: readonly string[]) {
    return (
      <ul className="menubar__dropdown" role="menu">
        {items.map((item) => {
          const itemPath = [...path, item.label];
          const expanded = open[path.length] === item.label;
          const sub = "items" in item ? item.items : null;
          return (
            <li key={item.label} role="none">
              <button
                type="button"
                role="menuitem"
                aria-haspopup={sub === null ? undefined : "menu"}
                aria-expanded={sub === null ? undefined : expanded}
                disabled={
                  !("screen" in item || "command" in item || sub !== null)
                }
                onMouseEnter={() => setOpen(itemPath)}
                onClick={(event) => {
                  if (sub === null) {
                    run(item);
                  } else {
                    event.stopPropagation();
                    setOpen(itemPath);
                  }
                }}
              >
                {item.label}
                {sub === null ? null : <Icon name="chevronRight" size={16} />}
              </button>
              {sub !== null && expanded ? list(sub, itemPath) : null}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <nav className="menubar" aria-label="Hlavní nabídka">
      {topMenu.map((menu) => (
        <div className="menubar__entry" key={menu.label}>
          <button
            type="button"
            aria-expanded={open[0] === menu.label}
            onMouseEnter={() => {
              if (open.length > 0) {
                setOpen([menu.label]);
              }
            }}
            onClick={(event) => {
              event.stopPropagation();
              setOpen(open[0] === menu.label ? [] : [menu.label]);
            }}
          >
            {menu.label}
          </button>
          {open[0] === menu.label ? list(menu.items, [menu.label]) : null}
        </div>
      ))}
    </nav>
  );
}

/** "Karta Hukill Jesus 61" for cards, the screen title otherwise. */
function windowTitle(
  window: ShellWindow,
  patient: ReturnType<typeof usePatient>,
) {
  const screen = screenCatalogue[window.screenId];
  if (screen.scope === "patient") {
    const name =
      patient === null
        ? "Karta"
        : `Karta ${patientName(patient)} ${String(patient.cardNo)}`;
    return { name, lines: [window.title ?? screen.title, ...window.detail] };
  }
  return { name: screen.title, lines: window.detail };
}

function WindowListItem({
  window,
  active,
  collapsed,
}: {
  window: ShellWindow;
  active: boolean;
  collapsed: boolean;
}) {
  const shell = useShell();
  const title = windowTitle(window, usePatient(window.patientId));
  const isCard = screenCatalogue[window.screenId].scope === "patient";
  // Collapsed, the labels are hidden: the tooltip and the name carry them.
  const label = collapsed ? [title.name, ...title.lines].join("\n") : undefined;
  return (
    <button
      type="button"
      className="window-list__item"
      aria-current={active}
      aria-label={label}
      title={label}
      onClick={() => shell.activate(window.id)}
    >
      <Icon name={isCard ? "idCard" : "monitor"} size={38} />
      <span>
        <span className="window-list__name">{title.name}</span>
        {title.lines.map((line) => (
          <span className="window-list__line" key={line}>
            {line}
          </span>
        ))}
      </span>
    </button>
  );
}

/**
 * One MDI window: maximized by default, or floating (drag by the title bar,
 * resize from the edges). Title-bar buttons: blue = maximize/restore,
 * olive = cascade all windows, purple = decorative, red × = close.
 */
function WindowView({
  window,
  active,
  zIndex,
}: {
  window: ShellWindow;
  active: boolean;
  zIndex: number;
}) {
  const shell = useShell();
  const patient = usePatient(window.patientId);
  const title = windowTitle(window, patient);
  const screen = screenCatalogue[window.screenId];
  const screenTitle = window.title ?? screen.title;
  function toggleMaximized() {
    shell.setFrame(window.id, {
      ...window.frame,
      maximized: !window.frame.maximized,
    });
  }
  const body = (
    <ScreenErrorBoundary key={window.screenId}>
      <ScreenFrame screenId={window.screenId} />
    </ScreenErrorBoundary>
  );
  // Card navigation: modules this card opened first, then the rest.
  const nav = [
    ...window.opened,
    ...patientNavScreens.filter((id) => !window.opened.includes(id)),
  ];
  return (
    <WindowFrame
      title={[title.name, ...title.lines].join(" | ")}
      icon={screen.scope === "patient" ? "idCard" : "window"}
      className={active ? "window is-active" : "window"}
      rect={window.frame.maximized ? null : window.frame}
      resizable
      zIndex={zIndex}
      onRect={(rect) =>
        shell.setFrame(window.id, { ...rect, maximized: false })
      }
      onTitleDoubleClick={toggleMaximized}
      onPointerDown={() => {
        if (!active) {
          shell.activate(window.id);
        }
      }}
      onClose={() => shell.close(window.id)}
      buttons={
        <>
          <button
            type="button"
            className="window-icon window-icon--blue"
            aria-label={window.frame.maximized ? "Obnovit" : "Maximalizovat"}
            title={window.frame.maximized ? "Obnovit" : "Maximalizovat"}
            onClick={toggleMaximized}
          >
            <Icon name="popout" size={16} />
          </button>
          <button
            type="button"
            className="window-icon window-icon--olive"
            aria-label="Uspořádat okna"
            title="Uspořádat okna"
            onClick={() => shell.cascade()}
          >
            <Icon name="chat" size={16} />
          </button>
          <span className="window-icon window-icon--purple">
            <Icon name="gear" size={16} />
          </span>
        </>
      }
    >
      {screen.scope === "global" ? (
        <div className="window__body">{body}</div>
      ) : (
        <div className="card">
          <div className="card__patient">
            <div>
              <div className="card__name">
                {patient === null ? "" : patientName(patient)}
              </div>
              <div className="card__summary">
                {patient === null ? "" : patientSummaryLine(patient)}
              </div>
            </div>
            <div className="card__module">{screenTitle}</div>
          </div>
          <div className="titlebar card__bar">
            <span className="titlebar__text">
              {[screenTitle, ...window.detail].join(" | ")}
            </span>
            <CardBarIcons onClose={() => shell.close(window.id)} />
          </div>
          <div className="card__screen">{body}</div>
          <nav className="card__nav" aria-label="Moduly karty pacienta">
            <div className="card__nav-top" />
            {nav.map((id) => (
              <button
                type="button"
                key={id}
                aria-current={id === window.screenId}
                onClick={() =>
                  shell.openScreen(id, window.patientId ?? undefined)
                }
              >
                <Icon name={screenCatalogue[id].icon} size={38} />
                <span>
                  {id === window.screenId
                    ? screenTitle
                    : screenCatalogue[id].title}
                </span>
              </button>
            ))}
          </nav>
        </div>
      )}
    </WindowFrame>
  );
}

/** Renders the screen; a render fault targeting it throws here. */
function ScreenFrame({ screenId }: { screenId: ScreenId }) {
  useRenderFault();
  const Screen = screenComponents[screenId];
  return <Screen />;
}

/** The card's inner module bar icons (red × closes the card). */
function CardBarIcons({ onClose }: { onClose: () => void }) {
  return (
    <span className="window-icons">
      <span className="window-icon window-icon--olive">
        <Icon name="chat" size={16} />
      </span>
      <span className="window-icon window-icon--purple">
        <Icon name="gear" size={16} />
      </span>
      <button
        type="button"
        className="window-icon window-icon--red"
        aria-label="Zavřít okno"
        onClick={onClose}
      >
        <Icon name="close" size={16} />
      </button>
    </span>
  );
}

/** Failed API calls surface as the app's own "Varování" message. */
function ErrorDialog() {
  const { errors, dismiss } = useApiErrors();
  return errors.length === 0 ? null : (
    <WarningDialog messages={[...new Set(errors)]} onClose={dismiss} />
  );
}

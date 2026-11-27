import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
} from "react";

import { type Patient } from "../../shared/api/patients.ts";
import { api, call, setActiveScreenHeader } from "../api.ts";
import { type ScreenId, screenCatalogue } from "./catalogue.ts";
import { type Rect } from "./WindowFrame.tsx";

/**
 * Shell state: the open windows (left MENU column), which one is active and
 * which patient each one shows. Navigation is in-memory only; the URL never
 * changes. A window showing a `patient` screen is that patient's card.
 */
export interface ShellWindow {
  id: number;
  screenId: ScreenId;
  patientId: number | null;
  /** Modules this card opened, in order (they lead the card's navigation). */
  opened: readonly ScreenId[];
  /** Extra title parts a screen sets, e.g. ["27.11.2026 na oddělení A-ONK2", "celkem 3"]. */
  detail: readonly string[];
  /** Replaces the catalogue title while set ("Oprava instrukce Chemo plán / #374630"). */
  title: string | null;
  /** Where the window floats when restored; `maximized` fills the windows area. */
  frame: Rect & { maximized: boolean };
}

interface ShellState {
  /** In opening order (the MENU column). */
  windows: readonly ShellWindow[];
  /** Window ids back to front; the last one is the active window. */
  stack: readonly number[];
  nextId: number;
  /** Patient picker open; after picking, open the card on this screen. */
  picker: { screenId: ScreenId } | null;
}

type ShellAction =
  | { type: "open"; screenId: ScreenId; patientId: number | null }
  | { type: "activate"; windowId: number }
  | { type: "close"; windowId: number }
  | { type: "set-patient"; windowId: number; patientId: number | null }
  | { type: "set-detail"; windowId: number; detail: readonly string[] }
  | { type: "set-title"; windowId: number; title: string | null }
  | { type: "set-frame"; windowId: number; frame: ShellWindow["frame"] }
  | { type: "cascade" }
  | { type: "picker"; screenId: ScreenId | null };

function reduce(state: ShellState, action: ShellAction): ShellState {
  switch (action.type) {
    case "open": {
      const active = state.windows.find((w) => w.id === state.stack.at(-1));
      const isPatientScreen =
        screenCatalogue[action.screenId].scope === "patient";
      const patientId = action.patientId ?? active?.patientId ?? null;
      if (isPatientScreen && patientId === null) {
        return { ...state, picker: { screenId: action.screenId } };
      }
      // A patient screen goes into that patient's card; a global one is a singleton window.
      const existing = state.windows.find((w) =>
        isPatientScreen
          ? w.patientId === patientId &&
            screenCatalogue[w.screenId].scope === "patient"
          : w.screenId === action.screenId,
      );
      if (existing !== undefined) {
        const opened = existing.opened.includes(action.screenId)
          ? existing.opened
          : [...existing.opened, action.screenId];
        const changed: ShellWindow = {
          ...existing,
          screenId: action.screenId,
          opened,
          detail: existing.screenId === action.screenId ? existing.detail : [],
          title: existing.screenId === action.screenId ? existing.title : null,
        };
        return {
          ...state,
          picker: null,
          stack: raise(state.stack, existing.id),
          windows: state.windows.map((w) =>
            w.id === existing.id ? changed : w,
          ),
        };
      }
      const created: ShellWindow = {
        id: state.nextId,
        screenId: action.screenId,
        patientId: isPatientScreen ? patientId : null,
        opened: [action.screenId],
        detail: [],
        title: null,
        frame: { ...cascadeRect(state.nextId), maximized: true },
      };
      return {
        ...state,
        picker: null,
        windows: [...state.windows, created],
        stack: [...state.stack, created.id],
        nextId: state.nextId + 1,
      };
    }
    case "activate": {
      return { ...state, stack: raise(state.stack, action.windowId) };
    }
    case "close": {
      return {
        ...state,
        windows: state.windows.filter((w) => w.id !== action.windowId),
        stack: state.stack.filter((id) => id !== action.windowId),
      };
    }
    case "set-frame": {
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.windowId ? { ...w, frame: action.frame } : w,
        ),
      };
    }
    case "cascade": {
      // Restores every window, stacked diagonally in z-order.
      return {
        ...state,
        windows: state.windows.map((w) => ({
          ...w,
          frame: {
            ...cascadeRect(state.stack.indexOf(w.id)),
            maximized: false,
          },
        })),
      };
    }
    case "set-patient": {
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.windowId ? { ...w, patientId: action.patientId } : w,
        ),
      };
    }
    case "set-detail": {
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.windowId ? { ...w, detail: action.detail } : w,
        ),
      };
    }
    case "set-title": {
      return {
        ...state,
        windows: state.windows.map((w) =>
          w.id === action.windowId ? { ...w, title: action.title } : w,
        ),
      };
    }
    case "picker": {
      return {
        ...state,
        picker: action.screenId === null ? null : { screenId: action.screenId },
      };
    }
  }
}

/** Moves a window to the top of the z-order (it becomes active). */
function raise(stack: readonly number[], windowId: number): number[] {
  return [...stack.filter((id) => id !== windowId), windowId];
}

/** The n-th cascade position: windows step down-right, wrapping after 8. */
function cascadeRect(n: number): Rect {
  return {
    x: 24 + (n % 8) * 30,
    y: 16 + (n % 8) * 30,
    width: 1200,
    height: 680,
  };
}

const initialState: ShellState = {
  windows: [
    {
      id: 1,
      screenId: "objednavani",
      patientId: null,
      opened: ["objednavani"],
      detail: ["Ambulance č.2"],
      title: null,
      frame: { ...cascadeRect(1), maximized: true },
    },
    {
      id: 2,
      screenId: "cekarna",
      patientId: null,
      opened: ["cekarna"],
      detail: [],
      title: null,
      frame: { ...cascadeRect(2), maximized: true },
    },
  ],
  stack: [1, 2],
  nextId: 3,
  picker: null,
};

interface ShellApi {
  state: ShellState & { activeId: number };
  /** Opens a screen; patient screens open in the card of `patientId` (default: the active window's patient). */
  openScreen: (screenId: ScreenId, patientId?: number) => void;
  activate: (windowId: number) => void;
  close: (windowId: number) => void;
  /** Sets the patient of a global window (Zvolit pacienta); the header follows it. */
  setPatient: (windowId: number, patientId: number | null) => void;
  setDetail: (windowId: number, detail: readonly string[]) => void;
  setTitle: (windowId: number, title: string | null) => void;
  /** Moves/resizes or maximizes/restores a window. */
  setFrame: (windowId: number, frame: ShellWindow["frame"]) => void;
  /** Restores all windows and cascades them. */
  cascade: () => void;
  /** Opens the patient picker; picking opens the card on `screenId`. */
  pickPatient: (screenId?: ScreenId) => void;
  closePicker: () => void;
}

const ShellContext = createContext<ShellApi | null>(null);

export function ShellProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reduce, initialState);
  // Actions only dispatch, so they are created once and stay stable.
  const actions = useMemo<Omit<ShellApi, "state">>(
    () => ({
      openScreen(screenId, patientId) {
        dispatch({ type: "open", screenId, patientId: patientId ?? null });
      },
      activate(windowId) {
        dispatch({ type: "activate", windowId });
      },
      close(windowId) {
        dispatch({ type: "close", windowId });
      },
      setPatient(windowId, patientId) {
        dispatch({ type: "set-patient", windowId, patientId });
      },
      setDetail(windowId, detail) {
        dispatch({ type: "set-detail", windowId, detail });
      },
      setTitle(windowId, title) {
        dispatch({ type: "set-title", windowId, title });
      },
      setFrame(windowId, frame) {
        dispatch({ type: "set-frame", windowId, frame });
      },
      cascade() {
        dispatch({ type: "cascade" });
      },
      pickPatient(screenId = "kompletni-dokumentace") {
        dispatch({ type: "picker", screenId });
      },
      closePicker() {
        dispatch({ type: "picker", screenId: null });
      },
    }),
    [],
  );
  const activeId = state.stack.at(-1) ?? 0;
  const shell = useMemo<ShellApi>(
    () => ({ state: { ...state, activeId }, ...actions }),
    [state, activeId, actions],
  );
  const activeScreen =
    state.windows.find((w) => w.id === activeId)?.screenId ?? "";
  // Layout effect: runs before the new screen's queries start (passive effects).
  useLayoutEffect(() => {
    setActiveScreenHeader(activeScreen);
  }, [activeScreen]);
  return <ShellContext value={shell}>{children}</ShellContext>;
}

export function useShell(): ShellApi {
  const shell = useContext(ShellContext);
  if (shell === null) {
    throw new Error("useShell() outside <ShellProvider>");
  }
  return shell;
}

/** The window a screen renders in (provided by the shell around every screen). */
export const WindowContext = createContext<{
  window: ShellWindow;
  active: boolean;
} | null>(null);

/** For screens: their window, whether it is the visible one, and its patient. */
export function useWindow() {
  const context = useContext(WindowContext);
  if (context === null) {
    throw new Error("useWindow() outside a shell window");
  }
  const patient = usePatient(context.window.patientId);
  return { ...context, patient };
}

/** For screens: sets the title-bar detail parts ("Čekárna | <parts…>"). */
export function useWindowTitle(...parts: string[]): void {
  const { setDetail } = useShell();
  const context = useContext(WindowContext);
  const windowId = context?.window.id ?? 0;
  const key = parts.join("\u0000");
  useEffect(() => {
    setDetail(windowId, key === "" ? [] : key.split("\u0000"));
  }, [setDetail, windowId, key]);
}

/** For screens whose title depends on their state: replaces the catalogue title. */
export function useScreenTitle(title: string | null): void {
  const { setTitle } = useShell();
  const windowId = useContext(WindowContext)?.window.id ?? 0;
  useEffect(() => {
    setTitle(windowId, title);
  }, [setTitle, windowId, title]);
}

export function usePatient(patientId: number | null): Patient | null {
  const query = useQuery({
    queryKey: ["patient", patientId],
    queryFn: async () =>
      call(api.patients[":id"].$get({ param: { id: String(patientId) } })),
    enabled: patientId !== null,
  });
  return query.data?.patient ?? null;
}

export function useSession() {
  return useQuery({
    queryKey: ["session"],
    queryFn: async () => call(api.session.$get()),
    staleTime: Infinity,
  }).data;
}

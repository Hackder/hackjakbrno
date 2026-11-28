import {
  Component,
  type ReactNode,
  useContext,
  useSyncExternalStore,
} from "react";

import {
  type Fault,
  type FaultKind,
  FaultStreamEventSchema,
  rollFault,
} from "../shared/faults.ts";
import { blockThread, jsonParse } from "../shared/std.ts";
import { queryClient } from "./api.ts";
import { WarningDialog } from "./kit/Modal.tsx";
import { WindowContext } from "./shell/state.tsx";

/**
 * Client side of fault injection. One SSE stream per tab delivers the fault
 * list (and admin "trigger now" commands); screens consult it through
 * useFaultedAction / useRenderFault. The shell already applies both to every
 * screen render and every ActionButton, so most screens need nothing extra.
 */

let faults: readonly Fault[] = [];
const listeners = new Set<() => void>();

/** Opens the stream; `app` tabs also execute triggers and refetch after a DB reset. */
export function connectFaultStream(role: "app" | "admin"): void {
  const source = new EventSource("/admin-api/fault-stream");
  source.addEventListener("message", (message: MessageEvent<string>) => {
    const parsed = jsonParse(message.data);
    const event = parsed.ok
      ? FaultStreamEventSchema.safeParse(parsed.value)
      : null;
    if (event?.success !== true) {
      return;
    }
    const data = event.data;
    if (data.type === "faults") {
      faults = data.faults;
      for (const listener of listeners) {
        listener();
      }
    } else if (data.type === "db_reset" || data.type === "user_changed") {
      void queryClient.invalidateQueries();
    } else if (role === "app") {
      const text = data.trigger.message ?? "Chameleon: neočekávaná chyba";
      switch (data.trigger.kind) {
        case "uncaught_error": {
          setTimeout(() => {
            throw new Error(text);
          });
          break;
        }
        case "unhandled_rejection": {
          void Promise.reject(new Error(text));
          break;
        }
        case "console_error": {
          console.error(text);
          break;
        }
        case "ui_freeze": {
          blockThread(data.trigger.delayMs ?? 5000);
          break;
        }
      }
    }
  });
}

/** Live fault list (admin page). */
export function useFaults(): readonly Fault[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => faults,
  );
}

/** Finds an enabled fault of these kinds for the target, rolls it and reports the hit. */
function fire(
  kinds: readonly FaultKind[],
  screenId: string,
  actionId: string | null,
): Fault | null {
  const fault = faults.find(
    (candidate) =>
      kinds.includes(candidate.kind) &&
      (candidate.screenId === null || candidate.screenId === screenId) &&
      (candidate.actionId === null || candidate.actionId === actionId) &&
      rollFault(candidate),
  );
  if (fault === undefined) {
    return null;
  }
  // A beacon, not fetch: a bug reporter recording the page's requests must
  // not see the fault injection (it would name the fault in the replay).
  navigator.sendBeacon(`/admin-api/faults/${String(fault.id)}/hit`);
  return fault;
}

/**
 * Wraps a user action (button, row double-click…) so js_exception,
 * unhandled_rejection and ui_freeze faults targeting this screen + action
 * fire when the user performs it. ActionButton does this for its `id`.
 */
export function useFaultedAction<Args extends unknown[]>(
  actionId: string,
  handler: (...args: Args) => void,
): (...args: Args) => void {
  const screenId = useContext(WindowContext)?.window.screenId ?? "";
  return (...args: Args) => {
    const fault = fire(
      ["js_exception", "unhandled_rejection", "ui_freeze"],
      screenId,
      actionId,
    );
    if (fault?.kind === "js_exception") {
      throw new TypeError(
        fault.message ?? "Cannot read properties of undefined",
      );
    }
    if (fault?.kind === "unhandled_rejection") {
      void Promise.reject(new Error(fault.message ?? "Akce selhala"));
      return;
    }
    if (fault?.kind === "ui_freeze") {
      blockThread(fault.delayMs ?? 5000);
    }
    handler(...args);
  };
}

/** Thrown for render_crash_message: ScreenErrorBoundary shows it as the app's own error. */
class ScreenCrash extends Error {}

/** Keys of renders that crashed; they keep crashing until the user dismisses it. */
const crashes = new Map<string, { kind: FaultKind; message: string }>();

/**
 * Call at the top of a render. A matching render_crash throws a plain error
 * (no boundary catches it: React unmounts the app, white screen);
 * render_crash_message throws one the screen's boundary shows as a dialog.
 * `part` targets a sub-part of the screen via the fault's actionId.
 */
export function useRenderFault(part: string | null = null): void {
  const context = useContext(WindowContext);
  const screenId = context?.window.screenId ?? "";
  const key = `${String(context?.window.id ?? 0)}:${screenId}:${part ?? ""}`;
  if (!crashes.has(key)) {
    const fault = fire(
      ["render_crash", "render_crash_message"],
      screenId,
      part,
    );
    if (fault === null) {
      return;
    }
    crashes.set(key, {
      kind: fault.kind,
      message: fault.message ?? "Neočekávaná chyba",
    });
  }
  const crash = crashes.get(key);
  if (crash?.kind === "render_crash_message") {
    throw new ScreenCrash(crash.message, { cause: key });
  }
  throw new TypeError(
    crash?.message ?? "Cannot read properties of null (reading 'map')",
  );
}

/**
 * Shows render_crash_message crashes in the app's "Varování" dialog; rethrows
 * anything else. After OK the module stays empty until it is opened again.
 */
interface BoundaryState {
  error: Error | null;
  dismissed: boolean;
}

export class ScreenErrorBoundary extends Component<
  { children: ReactNode },
  BoundaryState
> {
  override state: BoundaryState = { error: null, dismissed: false };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error, dismissed: false };
  }

  override render(): ReactNode {
    const error = this.state.error;
    if (error === null) {
      return this.props.children;
    }
    // Anything but our own crash propagates: no boundary above, so React unmounts the app.
    if (!(error instanceof ScreenCrash)) {
      throw error;
    }
    if (this.state.dismissed) {
      return null;
    }
    return (
      <WarningDialog
        messages={[error.message]}
        onClose={() => {
          crashes.delete(String(error.cause));
          this.setState({ dismissed: true });
        }}
      />
    );
  }
}

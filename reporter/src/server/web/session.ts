import assert from "node:assert/strict";
import type { HonoRequest } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";
import { readSignalsRequired } from "../datastar.tsx";
import type { MetricFailure } from "../state.ts";
import type { TaskTest } from "../model-test.ts";
import type { MetricsRange } from "./metrics.tsx";
import type { ReportRange } from "./reports.tsx";

// Per-session UI state. A view session is one browser tab: the page load
// mints an id, and every action and the /updates stream carry it as a
// Datastar signal, so two tabs keep their own UI state. This is UI state
// only; the shared state lives in src/server/state.ts. Knowing a view session id
// grants nothing.

/** The report list's filter and page, from its URL (./reports.tsx). */
export interface ReportsFilter {
  range: ReportRange;
  onlyErrors: boolean;
  /** From 1. */
  page: number;
}

/** The metrics page's filter, from its URL (./metrics.tsx). */
export interface MetricsFilter {
  range: MetricsRange;
  /** A page origin; null: every instance. */
  instance: string | null;
  /** A request name; null: every request. */
  name: string | null;
  failure: MetricFailure;
}

/** Which page the tab shows; set by the route that loaded it. */
export type Page =
  | ({ kind: "reports" } & ReportsFilter)
  | { kind: "report"; id: number }
  | ({ kind: "metrics" } & MetricsFilter)
  /**
   * The manuals' tree, filtered to what `query` (from the URL, then typed)
   * finds; `uploaded`: what this tab's last upload added and refused.
   */
  | {
      kind: "docs";
      query: string;
      uploaded?: Uploaded;
      /** Branches opened or closed on this tab, by key (./docs.tsx). */
      expanded?: Expanded;
      /** The same during this query, which opens all it shows. */
      searchExpanded?: Expanded;
      /** Manuals uploaded on this tab: their facts open in the tree. */
      editing?: number[];
      /** Their forms' outcomes, by id. */
      forms?: Partial<Record<string, FormState>>;
    }
  /**
   * A manual, its PDF opened at `page` (`page=N`, from the URL); `form`: its
   * facts' form's outcome, `fileError`: the file replacement's.
   */
  | {
      kind: "doc";
      id: number;
      page?: string;
      form?: FormState;
      fileError?: string;
    }
  /** Every shared component, in development only. */
  | { kind: "components" }
  /**
   * By form: a settings system's id ("model", "alvao", ...), "new-user",
   * `user-${id}`; missing ones are untouched.
   */
  | {
      kind: "settings";
      forms: Partial<Record<string, FormState>>;
      /**
       * The last "Otestovat" of each tested group on this tab, by
       * `system.group`; a save clears them (stale then).
       */
      tests?: Partial<Record<string, TaskTest>>;
    };

/** The manuals tree's branches opened or closed on a tab, by key. */
export type Expanded = Partial<Record<string, boolean>>;

/** An upload's outcome on this tab; `at` (epoch ms) empties its input. */
export interface Uploaded {
  at: number;
  added: number;
  /** Why each refused file was refused. */
  errors: string[];
}

/** A settings form's outcome on this tab: shown until the next. */
export type FormState =
  /** `at` (epoch ms) keys what a save empties, e.g. a password field. */
  | { kind: "saved"; at: number }
  /** Messages by field name. */
  | { kind: "invalid"; errors: Record<string, string> };

/** A saved form's state, now. */
export function savedForm(): FormState {
  return { kind: "saved", at: Temporal.Now.instant().epochMilliseconds };
}

/** A rejected form's state: the first message of each field. */
export function invalidForm(error: z.ZodError): FormState {
  return {
    kind: "invalid",
    errors: Object.fromEntries(
      error.issues
        .toReversed()
        .map((issue) => [String(issue.path[0]), issue.message]),
    ),
  };
}

/** Records a settings form's outcome on the tab it came from. */
export function setForm(
  session: ViewSession,
  key: string,
  state: FormState,
): void {
  mutateView(session, (view) => {
    const forms = view.page.kind === "settings" ? view.page.forms : {};
    view.page = { kind: "settings", forms: { ...forms, [key]: state } };
  });
}

/** What one tab shows. Add a page's UI state (an open form, a filter) here. */
export interface ViewState {
  page: Page;
}

/** What a page load starts its view session from. */
export interface ViewSeed {
  page: Page;
}

/** A view session the server knows: the tab's id and its state. */
export interface ViewSession {
  id: string;
  view: ViewState;
}

/** An open stream's hold on its view session; see `ViewSessions.hold`. */
export interface HeldView {
  session: ViewSession;
  /** The stream has ended; call exactly once. */
  release: () => void;
}

/**
 * Every view session the server knows. Only a page load creates one
 * (`open`), from its route; nothing else ever makes view state up. An id
 * the server does not know (it restarted since the page loaded, or forgot
 * an idle tab) is a stale tab, and the tab reloads, which starts a fresh
 * session the same way. Re-seeding from the stream instead would be a
 * second seeding path for state that is not durable.
 *
 * Bounded memory without timers: idle sessions sit in a hashmap-swap LRU.
 * When `active` fills up it becomes `old` and a fresh map takes over;
 * sessions still in use are promoted back on access, everything else is
 * dropped with the next swap. A session with an open stream is not idle:
 * it is held outside the LRU until its last stream ends, so the tab that
 * shows it is never left rendering from a session the server forgot. Held
 * sessions are bounded by the open streams.
 */
export class ViewSessions {
  readonly #capacity: number;
  #active = new Map<string, ViewState>();
  #old = new Map<string, ViewState>();
  readonly #held = new Map<string, { view: ViewState; streams: number }>();

  public constructor(capacity: number) {
    this.#capacity = capacity;
  }

  /** A page load's new view session. */
  public open(seed: ViewSeed): ViewSession {
    const id = crypto.randomUUID();
    const view: ViewState = { page: seed.page };
    this.#remember(id, view);
    return { id, view };
  }

  /** The session, if the server knows it; marks it as recently used. */
  public find(id: string): ViewSession | undefined {
    const view =
      this.#held.get(id)?.view ?? this.#active.get(id) ?? this.#promote(id);
    return view === undefined ? undefined : { id, view };
  }

  /**
   * For a stream, when it opens: keeps its session out of the LRU until
   * the hold is released, so no number of other page loads drops it
   * meanwhile. Several streams of one tab (a reconnect overlapping the
   * stream it replaces) share the hold.
   */
  public hold(id: string): HeldView | undefined {
    let entry = this.#held.get(id);
    if (entry === undefined) {
      const view = this.#active.get(id) ?? this.#old.get(id);
      if (view === undefined) {
        return undefined;
      }
      this.#active.delete(id);
      this.#old.delete(id);
      entry = { view, streams: 0 };
      this.#held.set(id, entry);
    }
    entry.streams += 1;
    const held = entry;
    let released = false;
    return {
      session: { id, view: held.view },
      release: () => {
        assert(!released, "a stream releases its hold once, when it ends");
        released = true;
        held.streams -= 1;
        if (held.streams === 0) {
          // Idle again: back into the LRU as its most recent entry.
          this.#held.delete(id);
          this.#remember(id, held.view);
        }
      },
    };
  }

  #promote(id: string): ViewState | undefined {
    const view = this.#old.get(id);
    if (view !== undefined) {
      this.#old.delete(id);
      this.#remember(id, view);
    }
    return view;
  }

  #remember(id: string, view: ViewState): void {
    if (this.#active.size >= this.#capacity) {
      this.#old = this.#active;
      this.#active = new Map();
    }
    this.#active.set(id, view);
  }
}

const viewSessions = new ViewSessions(1000);

/** A page load's new view session, showing `seed.page`. */
export function openView(seed: ViewSeed): ViewSession {
  return viewSessions.open(seed);
}

/** See `ViewSessions.hold`. */
export function holdView(sessionId: string): HeldView | undefined {
  return viewSessions.hold(sessionId);
}

/**
 * The view session an action came from. One the server does not know is
 * refused with 410 Gone, changing nothing: the tab is stale, and
 * static/script.js reloads it, as its stream does.
 */
export function knownView(sessionId: string): ViewSession {
  const session = viewSessions.find(sessionId);
  if (session === undefined) {
    throw new HTTPException(410, {
      message: "This tab's view session is gone; reload the page",
    });
  }
  return session;
}

type Listener = () => void;
const listeners = new Map<Listener, string>();

/** Notified when this session's view state changes. */
export function subscribeView(
  sessionId: string,
  listener: Listener,
): () => void {
  listeners.set(listener, sessionId);
  return () => listeners.delete(listener);
}

/** The only way view state changes; re-renders just that session. */
export function mutateView(
  session: ViewSession,
  fn: (view: ViewState) => void,
): void {
  fn(session.view);
  for (const [listener, id] of listeners) {
    if (id === session.id) {
      listener();
    }
  }
}

export const sessionSignals = z.object({ sessionid: z.string().min(1) });

/**
 * The session id every action and the stream carry as a signal. An action
 * that changes view state uses `viewSessionOf`.
 */
export async function sessionOf(req: HonoRequest): Promise<string> {
  return (await readSignalsRequired(req, sessionSignals)).sessionid;
}

/** The view session an action came from; see `knownView`. */
export async function viewSessionOf(req: HonoRequest): Promise<ViewSession> {
  return knownView(await sessionOf(req));
}

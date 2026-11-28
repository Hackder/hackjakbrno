import type { ClientConfig } from "../../shared/config.ts";
import type { ReportInput } from "../../shared/report.ts";

// Origins of the NIS the extension runs on. Add the real NIS here.
export const NIS_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

export const SERVER_URL = "http://127.0.0.1:5190";

// Match patterns. WXT dev registers content scripts through chrome.scripting,
// which refuses ports in patterns, so these cover every port of a host and
// both content scripts check `isNisPage()` first (this keeps them off the
// portal, which shares the host).
function matchPattern(origin: string): string {
  const url = new URL(origin);
  return `${url.protocol}//${url.hostname}/*`;
}
export const HOST_MATCHES = NIS_ORIGINS.map(matchPattern);
export const SERVER_MATCH = matchPattern(SERVER_URL);

export function isNisPage(): boolean {
  return NIS_ORIGINS.includes(location.origin);
}

// Chameleon's left menu (resizable, icons only when narrow): the dock
// covers its footer and follows its width.
export const NIS_MENU = ".window-list";

// Tag of the shadow host that holds our UI; the recorder blocks it.
export const UI_TAG = "hack-reporter-ui";

// The recorder's rolling buffer: two segments, each starting with a full
// snapshot. Measured on the chameleon mock: a full snapshot is 180-225 KB of
// JSON (22-27 KB gzipped), use adds 1-5 KB/s (0.1-0.5 KB/s gzipped).
// A segment lasts SEGMENT_MS, so a report covers one to two of them; the cap
// on its incremental JSON is ~3x the heaviest measured 10 s, so it only cuts
// a segment short on bursts.
export const SEGMENT_MS = 10_000;
export const SEGMENT_INCREMENTAL_CHARS = 150_000;

// While a report is open the recorder holds its buffer: the segments it had
// when the report opened (the pre-roll) stay, and everything after is kept
// too, in segments of HELD_SEGMENT_MS (fewer full snapshots). Of that, only
// the last HELD_MAX_MS stays: older segments are dropped (the portal's
// player skips the gap), so a window left open for an hour stays a few MB.
export const HELD_SEGMENT_MS = 60_000;
export const HELD_MAX_MS = 10 * 60_000;

// Metrics leave the page every METRICS_FLUSH_MS, or sooner once this many
// wait; the page never holds more.
export const METRICS_FLUSH_MS = 10_000;
export const METRICS_FLUSH_EVENTS = 200;

// The screen the user is on, for the manuals "Pro tuto obrazovku":
// Chameleon's active window (a patient card's module, else the window's
// title up to its details), else the tab's title.
export function screenTitle(): string {
  const active = document.querySelector(".window.is-active");
  const title =
    active?.querySelector(".card__module")?.textContent ??
    active?.getAttribute("aria-label")?.split(" | ")[0] ??
    document.title;
  return title.trim();
}

/**
 * The logged-in NIS user and their department, read off the page where the
 * server's settings say (shared/config.ts): the element's text, cut by the
 * pattern when there is one. The user is its group `user`, else its first
 * group, else the whole match; the department its group `department`. ""
 * for what the settings, the element or a match miss, or when the selector
 * or pattern is invalid: the report then goes without them.
 */
export function nisSession(
  where: ClientConfig["nisUser"],
): Required<Pick<ReportInput, "nisUser" | "nisDepartment">> {
  const none = { nisUser: "", nisDepartment: "" };
  if (where === undefined || where.selector === "") {
    return none;
  }
  try {
    const text = (
      document.querySelector(where.selector)?.textContent ?? ""
    ).trim();
    if (where.pattern === "") {
      return { nisUser: text, nisDepartment: "" };
    }
    const match = new RegExp(where.pattern, "u").exec(text);
    return {
      nisUser: (match?.groups?.user ?? match?.[1] ?? match?.[0] ?? "").trim(),
      nisDepartment: (match?.groups?.department ?? "").trim(),
    };
  } catch {
    return none;
  }
}

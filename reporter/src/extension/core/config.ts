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
  return (
    NIS_ORIGINS.includes(location.origin) &&
    // The mock Chameleon's fault-injection page (/admin, /admin.html).
    !location.pathname.startsWith("/admin")
  );
}

// Chameleon's left menu (resizable, icons only when narrow): the dock
// covers its footer and follows its width.
export const NIS_MENU = ".window-list";

// Tag of the shadow host that holds our UI; the recorder blocks it.
export const UI_TAG = "hack-reporter-ui";

// The recorder's rolling buffer: two segments, each starting with a full
// snapshot. A segment lasts SEGMENT_MS, so a report's pre-roll is one to
// two minutes. Measured on 73 reports from the chameleon mock: a full
// snapshot is 180-490 KB of JSON (22-40 KB gzipped); use adds a median
// 4.5 KB/s (0.45 KB/s gzipped), up to 40-65 KB/s (3-5.5 KB/s) in bursts of
// fast clicking. The cap on a segment's incremental JSON (~120 KB gzipped)
// cuts it short only under sustained heavy use, so a pre-roll stays under
// ~0.35 MB gzipped.
export const SEGMENT_MS = 60_000;
export const SEGMENT_INCREMENTAL_CHARS = 1_500_000;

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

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

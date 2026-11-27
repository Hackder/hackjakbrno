// Origins of the NIS the extension runs on. Add the real NIS here.
export const NIS_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

// Content script match patterns. WXT dev registers content scripts through
// chrome.scripting, which refuses ports in patterns, so these cover every
// port of the NIS hosts and both content scripts check `isNisPage()` first
// (this keeps them off the portal on :5190).
export const HOST_MATCHES = NIS_ORIGINS.map(
  (origin) => `${new URL(origin).protocol}//${new URL(origin).hostname}/*`,
);

export function isNisPage(): boolean {
  return NIS_ORIGINS.includes(location.origin);
}

export const SERVER_URL = "http://127.0.0.1:5190";
// Port-less for the same reason; covers SERVER_URL.
export const SERVER_MATCH = "http://127.0.0.1/*";

// Tag of the shadow host that holds our UI; the recorder blocks it.
export const UI_TAG = "hack-reporter-ui";

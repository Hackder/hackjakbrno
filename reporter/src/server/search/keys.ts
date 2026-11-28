import type { ReportInput } from "../../shared/report.ts";
import { extractContext } from "../triage/context.ts";

// What a report is compared by (its search fields, KINDS.report in
// search.ts), the same for both search backends; and the normalisation of
// errors that makes two occurrences of one bug equal. Kept stable: other
// modules (e.g. a digest of reports) import `normalise` and
// `errorSignature`.

/** The embedding models read about 128 tokens; the start matters most. */
const MAX_TEXT = 1000;

/** What a report is compared by. */
export interface ReportKeys {
  screen: string;
  /** The latest console error and failed request, normalised; "": none. */
  signature: string;
  description: string;
  /** Every console error and failed request, normalised, one per line. */
  errors: string;
}

/** A report's keys, from its words and recording. */
export function reportKeys(
  input: Pick<ReportInput, "message" | "pageTitle" | "pageUrl" | "events">,
): ReportKeys {
  const { screen, recording } = extractContext(input);
  const errors = (recording?.consoleErrors ?? []).map(normalise);
  const requests = (recording?.requests ?? [])
    .filter((request) => request.status === 0 || request.status >= 400)
    .map((request) => {
      const path = URL.parse(request.url)?.pathname ?? request.url;
      return `${request.method} ${normalise(path)} ${String(request.status)}`;
    });
  return {
    screen,
    signature: errorSignature(errors, requests),
    description: input.message.trim().slice(0, MAX_TEXT),
    errors: [...errors, ...requests].join("\n").slice(0, MAX_TEXT),
  };
}

/**
 * The bug a recording ends in, from its normalised console errors and
 * failed requests ("METHOD /path STATUS"), oldest first: the latest of each,
 * " | " between; "" when it has neither. The latest, because the recording
 * is a rolling window: its end, where the user pressed the button, is the
 * problem; its start is arbitrary.
 */
export function errorSignature(errors: string[], requests: string[]): string {
  return [errors.at(-1), requests.at(-1)]
    .filter((part) => part !== undefined)
    .join(" | ");
}

/**
 * An error as every occurrence of the same bug logs it: lower case, without
 * what varies (host and port, query string, line:column, uuids, timestamps,
 * hashes, numbers).
 */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[a-z][a-z\d+.-]*:\/\/[^/\s]+/g, "")
    .replace(/\?[^\s)]*/g, "")
    .replace(/(:\d+){1,2}(?=\)|\s|$)/g, "")
    .replace(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g, "#")
    .replace(/\d{4}-\d\d-\d\dt[\d:.]+z?/g, "#")
    .replace(/\b(?=[a-z_-]*\d)(?=[\d_-]*[a-z])[a-z\d_-]{8,}\b/g, "#")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

import { z } from "zod/v4";
import type { ReportInput } from "../shared/report.ts";
import { irisQuery } from "./iris.ts";
import type { Settings } from "./settings.ts";
import { extractContext } from "./triage/context.ts";

// Similar reports in InterSystems IRIS (reporter/iris/): each report is
// stored as its error signature, its user's words and its error text;
// IRIS turns the two texts into vectors itself (EMBEDDING columns, a
// multilingual sentence model), and one SQL query ranks the other reports
// against one of them. The only module that knows about IRIS (with
// iris.ts); state.ts decides when to call it.

/** The model reads about 128 tokens; the start of the text matters most. */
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
  // The latest of each: the recording is a rolling window, so its end, where
  // the user pressed the button, is the problem; its start is arbitrary.
  const signature = [errors.at(-1), requests.at(-1)]
    .filter((part) => part !== undefined)
    .join(" | ");
  return {
    screen,
    signature,
    description: input.message.trim().slice(0, MAX_TEXT),
    errors: [...errors, ...requests].join("\n").slice(0, MAX_TEXT),
  };
}

/**
 * An error as every occurrence of the same bug logs it: lower case, without
 * what varies (host and port, query string, line:column, uuids, timestamps,
 * hashes, numbers).
 */
function normalise(text: string): string {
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

/** Adds or replaces report `id`; IRIS embeds its two texts on the write. */
export async function index(
  iris: Settings["iris"],
  id: number,
  keys: ReportKeys,
): Promise<void> {
  // "" is stored as NULL: no signature, no text to compare.
  await irisQuery(
    iris,
    z.unknown(),
    `INSERT OR UPDATE INTO Similarity.Report
       (ReportId, Screen, Signature, Description, Errors) VALUES (?, ?, ?, ?, ?)`,
    [id, keys.screen, keys.signature, keys.description, keys.errors],
  );
}

/**
 * Below this, different problems: in the measured set (reporter/decisions.md)
 * different bugs scored up to 0.55, a text-only report against the same bug
 * reported with errors 0.56 to 0.79.
 */
const MIN_SCORE = 0.6;
/** Added for the same screen; small: the screen alone is no reason. */
const SAME_SCREEN = 0.05;

/** Similar reports a search returns at most. */
const LIMIT = 5;

const HitSchema = z.object({
  ReportId: z.coerce.number(),
  Reason: z.enum(["sameError", "words", "errors"]),
  Score: z.coerce.number(),
});

export interface Hit {
  id: number;
  /** Why it matched: the same signature, or the closer side. */
  reason: z.infer<typeof HitSchema>["Reason"];
  /**
   * Cosine similarity of the closer side (1 = the same meaning) plus the
   * same-screen bonus, at most 1; what is held against MIN_SCORE.
   */
  score: number;
}

/**
 * The reports most like report `id`, best first: the same error signature
 * first; then by the closer of words-to-words and errors-to-errors, plus a
 * bonus for the same screen, at least MIN_SCORE. Nothing for a report that
 * is not indexed yet.
 */
export async function search(
  iris: Settings["iris"],
  id: number,
): Promise<Hit[]> {
  // A NULL text still has a vector (of ""), so a missing side counts 0;
  // NULL = NULL is not true, so reports without errors share no signature.
  const rows = await irisQuery(
    iris,
    HitSchema,
    `SELECT TOP ${String(LIMIT)} ReportId,
         CASE WHEN SameError = 1 THEN 'sameError'
           WHEN Words >= Errors THEN 'words' ELSE 'errors' END AS Reason,
         SameError + CASE WHEN Words >= Errors THEN Words ELSE Errors END
           + ${String(SAME_SCREEN)} * SameScreen AS Score
       FROM (SELECT r.ReportId,
           CASE WHEN r.Signature = t.Signature THEN 1 ELSE 0 END AS SameError,
           CASE WHEN r.Description IS NULL OR t.Description IS NULL THEN 0
             ELSE VECTOR_COSINE(r.DescEmb, t.DescEmb) END AS Words,
           CASE WHEN r.Errors IS NULL OR t.Errors IS NULL THEN 0
             ELSE VECTOR_COSINE(r.ErrorEmb, t.ErrorEmb) END AS Errors,
           CASE WHEN r.Screen = t.Screen THEN 1 ELSE 0 END AS SameScreen
         FROM Similarity.Report r, Similarity.Report t
         WHERE t.ReportId = ? AND r.ReportId <> t.ReportId)
       ORDER BY Score DESC`,
    [id],
  );
  return rows
    .filter((row) => row.Reason === "sameError" || row.Score >= MIN_SCORE)
    .map((row) => ({
      id: row.ReportId,
      reason: row.Reason,
      score: Math.min(row.Score, 1),
    }));
}

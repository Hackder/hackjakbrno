import { z } from "zod/v4";
import { jsonParse } from "../../shared/std.ts";
import {
  type Backend,
  type Fields,
  type Hit,
  type Kind,
  KINDS,
  type Query,
  SAME_BOOST,
} from "./kinds.ts";

// The search in InterSystems IRIS (reporter/iris/), for reports: each is
// stored as its error signature, its user's words and its error text; IRIS
// turns the two texts into vectors itself (EMBEDDING columns, a
// multilingual sentence model), and one SQL query ranks the other reports
// against one of them. IRIS is reached over HTTP: one SQL statement per
// call through the Atelier REST API
// (`/api/atelier/v1/<namespace>/action/query`, the API the VS Code
// ObjectScript extension uses), so no driver and no ObjectScript.

const NAMESPACE = "USER";

export interface IrisConnection {
  url: string;
  user: string;
  password: string;
  timeoutMs: number;
}

const AnswerSchema = z.object({
  status: z.object({
    errors: z.array(z.looseObject({ error: z.string() })),
  }),
  result: z.object({
    content: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
});

/**
 * Runs one SQL statement with `?` parameters and returns its rows parsed
 * by `row` (none for a statement that is not a query). Throws when IRIS
 * does not answer within the timeout, refuses the login or reports an SQL
 * error.
 */
export async function irisQuery<T>(
  { url, user, password, timeoutMs }: IrisConnection,
  row: z.ZodType<T>,
  query: string,
  parameters: (string | number)[] = [],
): Promise<T[]> {
  const response = await fetch(
    `${url.replace(/\/$/, "")}/api/atelier/v1/${NAMESPACE}/action/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
        "Content-Type": "application/json",
        // Otherwise IRIS picks the first language it has (Arabic messages).
        "Accept-Language": "en",
      },
      body: JSON.stringify({ query, parameters }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  const text = await response.text();
  // An SQL error answers 200 with its errors in the envelope; a failed
  // login 401 with no body.
  const json = jsonParse(text);
  const answer = AnswerSchema.safeParse(json.ok ? json.value : null);
  if (!answer.success) {
    throw new Error(
      `IRIS answered ${String(response.status)}: ${text.slice(0, 300)}`,
    );
  }
  const [error] = answer.data.status.errors;
  if (error !== undefined) {
    throw new Error(`IRIS: ${error.error}`);
  }
  return z.array(row).parse(answer.data.result.content ?? []);
}

const HitSchema = z.object({
  ReportId: z.coerce.number(),
  Reason: z.enum(["sameError", "words", "errors"]),
  Score: z.coerce.number(),
});

/** IRIS's reasons as the interface names them (KINDS.report). */
const REASONS = {
  sameError: "exact",
  words: "description",
  errors: "errors",
} as const;

/**
 * The IRIS backend: reports only (table Similarity.Report, iris/setup.sql;
 * search.ts sends it no other kind, see IRIS_KINDS), searched only `like`
 * an indexed report, by its stored vectors (no model call).
 */
export function irisBackend(connection: IrisConnection): Backend {
  return {
    async index<K extends Kind>(_kind: K, id: number, fields: Fields<K>) {
      // SAFETY: IRIS holds reports only, so K is "report".
      const report = fields as Fields<"report">;
      // "" is stored as NULL: no signature, no text to compare.
      await irisQuery(
        connection,
        z.unknown(),
        `INSERT OR UPDATE INTO Similarity.Report
           (ReportId, Screen, Signature, Description, Errors) VALUES (?, ?, ?, ?, ?)`,
        [
          id,
          report.screen,
          report.signature,
          report.description,
          report.errors,
        ],
      );
    },

    async remove(_kind, which) {
      if (!("id" in which)) {
        throw new Error("IRIS: reports have no groups");
      }
      await irisQuery(
        connection,
        z.unknown(),
        "DELETE FROM Similarity.Report WHERE ReportId = ?",
        [which.id],
      );
    },

    // The same signature first; then by the closer of words-to-words and
    // errors-to-errors, plus a bonus for the same screen, from KINDS.report.minScore.
    async search<K extends Kind>(
      _kind: K,
      query: Query<K>,
      { limit }: { limit: number },
    ): Promise<Hit<K>[]> {
      if (!("like" in query)) {
        throw new Error("IRIS: search by given text is not built yet");
      }
      // A NULL text still has a vector (of ""), so a missing side counts 0;
      // NULL = NULL is not true, so reports without errors share no signature.
      const rows = await irisQuery(
        connection,
        HitSchema,
        `SELECT TOP ${String(limit)} ReportId,
             CASE WHEN SameError = 1 THEN 'sameError'
               WHEN Words >= Errors THEN 'words' ELSE 'errors' END AS Reason,
             SameError + CASE WHEN Words >= Errors THEN Words ELSE Errors END
               + ${String(SAME_BOOST)} * SameScreen AS Score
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
        [query.like],
      );
      const hits = rows
        .filter(
          (row) =>
            row.Reason === "sameError" || row.Score >= KINDS.report.minScore,
        )
        .map((row): Hit<"report"> => ({
          id: row.ReportId,
          reason: REASONS[row.Reason],
          score: Math.min(row.Score, 1),
        }));
      // SAFETY: IRIS holds reports only, so K is "report".
      return hits as Hit<K>[];
    },

    // IRIS embeds on the write: nothing is left for later.
    catchUp: () => Promise.resolve(),
  };
}

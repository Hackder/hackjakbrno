import { z } from "zod/v4";
import { jsonParse } from "../../shared/std.ts";
import type { Settings } from "../settings.ts";
import {
  type Backend,
  type Fields,
  type Hit,
  type Kind,
  KINDS,
  type Query,
  SAME_BOOST,
  stems,
  wordScore,
} from "./kinds.ts";

// The search in InterSystems IRIS (reporter/iris/), tables made by
// iris/setup.sql: reports (Similarity.Report), each stored as its error
// signature, its user's words and its error text, and manuals' chunks
// (Similarity.DocumentChunk), each its text and manual. IRIS turns the
// texts into vectors itself (EMBEDDING columns, a multilingual sentence
// model, also EMBEDDING() of typed text): one SQL query ranks reports
// against an indexed report; chunks get their meaning score from IRIS and
// their word score here (kinds.ts), as in the built-in backend. IRIS is
// reached over HTTP: one SQL statement per call through the Atelier REST API
// (`/api/atelier/v1/<namespace>/action/query`, the API the VS Code
// ObjectScript extension uses), so no driver and no ObjectScript.

const NAMESPACE = "USER";

/**
 * The connection Nastavení → InterSystems IRIS sets, which the search and
 * the object store (src/server/storage.ts) use when they choose IRIS.
 */
export type IrisConnection = Settings["iris"];

const AnswerSchema = z.object({
  status: z.object({
    errors: z.array(z.looseObject({ error: z.string() })),
  }),
  result: z.object({
    content: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
});

/**
 * The last call sent: IRIS's web server answers concurrent calls one after
 * another, each about a second later than the one before (measured: three
 * at once took 0, 1 and 2 s, in sequence 5-60 ms each), so calls wait for
 * the previous one instead.
 */
let previous: Promise<unknown> = Promise.resolve();

/**
 * Runs one SQL statement with `?` parameters and returns its rows parsed
 * by `row` (none for a statement that is not a query), after the calls
 * before it. Throws when IRIS does not answer within the timeout, refuses
 * the login or reports an SQL error.
 */
export async function irisQuery<T>(
  connection: IrisConnection,
  row: z.ZodType<T>,
  query: string,
  parameters: (string | number)[] = [],
): Promise<T[]> {
  const call = previous
    .catch(() => undefined)
    .then(() => sendQuery(connection, row, query, parameters));
  previous = call;
  return call;
}

async function sendQuery<T>(
  { url, user, password, timeoutMs }: IrisConnection,
  row: z.ZodType<T>,
  query: string,
  parameters: (string | number)[],
): Promise<T[]> {
  let response: Response;
  try {
    response = await fetch(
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
  } catch (error) {
    // Not running, wrong address or too slow: say which IRIS, and why.
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    throw new Error(
      `IRIS at ${url} did not answer (Nastavení → InterSystems IRIS): ${String(cause)}`,
      { cause: error },
    );
  }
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

const ReportHitSchema = z.object({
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

const ChunkHitSchema = z.object({
  ChunkId: z.coerce.number(),
  Words: z.string().nullish(),
  Score: z.coerce.number(),
});

/**
 * The IRIS backend: reports, searched `like` an indexed report by its
 * stored vectors (no model call), and manuals' chunks, searched by typed
 * text (embedded by IRIS per query) and its words.
 */
export function irisBackend(connection: IrisConnection): Backend {
  return {
    async index<K extends Kind>(kind: K, id: number, fields: Fields<K>) {
      switch (kind) {
        case "report": {
          // SAFETY: the kind is "report".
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
          return;
        }
        case "document_chunk": {
          // SAFETY: the kind is "document_chunk".
          const chunk = fields as Fields<"document_chunk">;
          await irisQuery(
            connection,
            z.unknown(),
            `INSERT OR UPDATE INTO Similarity.DocumentChunk
               (ChunkId, DocumentId, Text) VALUES (?, ?, ?)`,
            [id, chunk.document, chunk.text],
          );
          return;
        }
      }
    },

    async remove(kind, which) {
      switch (kind) {
        case "report":
          if (!("id" in which)) {
            throw new Error("IRIS: reports have no groups");
          }
          await irisQuery(
            connection,
            z.unknown(),
            "DELETE FROM Similarity.Report WHERE ReportId = ?",
            [which.id],
          );
          return;
        case "document_chunk":
          await irisQuery(
            connection,
            z.unknown(),
            `DELETE FROM Similarity.DocumentChunk WHERE ${"id" in which ? "ChunkId" : "DocumentId"} = ?`,
            ["id" in which ? which.id : which.group],
          );
          return;
      }
    },

    async search<K extends Kind>(
      kind: K,
      query: Query<K>,
      { limit, wordsOnly = false }: { limit: number; wordsOnly?: boolean },
    ): Promise<Hit<K>[]> {
      switch (kind) {
        // The same signature first; then by the closer of words-to-words and
        // errors-to-errors, plus a bonus for the same screen, from minScore.
        case "report": {
          if (!("like" in query)) {
            throw new Error("IRIS: reports are searched only like a report");
          }
          // A NULL text still has a vector (of ""), so a missing side counts 0;
          // NULL = NULL is not true, so reports without errors share no signature.
          const rows = await irisQuery(
            connection,
            ReportHitSchema,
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
                row.Reason === "sameError" ||
                row.Score >= KINDS.report.minScore,
            )
            .map((row): Hit<"report"> => ({
              id: row.ReportId,
              reason: REASONS[row.Reason],
              score: Math.min(row.Score, 1),
            }));
          // SAFETY: the kind is "report".
          return hits as Hit<K>[];
        }
        // The chunks closest to the typed text, each by the better of
        // meaning and words (as the built-in backend), from minScore: the
        // multilingual model alone scores short Czech queries low.
        case "document_chunk": {
          if ("like" in query) {
            throw new Error("IRIS: chunks are searched only by typed text");
          }
          // SAFETY: the kind is "document_chunk".
          const { text = "" } = query.fields as Partial<
            Fields<"document_chunk">
          >;
          // Every chunk (manuals' chunks are few): IRIS gives the meaning,
          // the words are compared here, the closer counts. The text goes
          // out with a space in front: the Atelier API turns a value that
          // starts like JSON ("[SCREEN 2: …]") into JSON, or fails on it.
          // `wordsOnly`: no EMBEDDING(), meaning 0.
          const rows = await irisQuery(
            connection,
            ChunkHitSchema,
            `SELECT ChunkId, ' ' || Text AS Words,
                 ${wordsOnly ? "0" : "VECTOR_COSINE(TextEmb, EMBEDDING(?, 'minilm'))"} AS Score
               FROM Similarity.DocumentChunk`,
            wordsOnly ? [] : [text],
          );
          const typed = stems(text);
          const hits = rows
            .map((row): Hit<"document_chunk"> => ({
              id: row.ChunkId,
              reason: "text",
              score: Math.min(
                Math.max(
                  row.Score,
                  wordScore(typed, stems(row.Words ?? ""), true),
                ),
                1,
              ),
            }))
            .filter((hit) => hit.score >= KINDS.document_chunk.minScore)
            .toSorted((a, b) => b.score - a.score)
            .slice(0, limit);
          // SAFETY: the kind is "document_chunk".
          return hits as Hit<K>[];
        }
      }
    },

    // IRIS embeds on the write: nothing is left for later.
    catchUp: () => Promise.resolve(),
  };
}

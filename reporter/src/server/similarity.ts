import { z } from "zod/v4";
import type { ReportInput } from "../shared/report.ts";
import { irisQuery } from "./iris.ts";
import type { Settings } from "./settings.ts";
import { extractContext } from "./triage/context.ts";

// Similar items by meaning, in InterSystems IRIS (reporter/iris/): each
// item is a text that IRIS turns into a vector itself (its EMBEDDING
// column, a multilingual sentence model), and a search ranks the items by
// cosine similarity. The only module that knows about IRIS (with iris.ts);
// state.ts decides when to call it.

export type Kind = "report" | "manual";

/** The model reads about 128 tokens; the start of the text matters most. */
const MAX_TEXT = 1000;

/**
 * Adds or replaces item `id` of `kind`; IRIS embeds `text` on the write.
 * `screen` is where it belongs (a report's screen, a manual's).
 */
export async function index(
  iris: Settings["iris"],
  kind: Kind,
  item: { id: string; text: string; screen: string },
): Promise<void> {
  await irisQuery(
    iris,
    z.unknown(),
    "INSERT OR UPDATE INTO Similarity.Item (Kind, ItemId, Screen, Body) VALUES (?, ?, ?, ?)",
    [kind, item.id, item.screen, item.text.slice(0, MAX_TEXT)],
  );
}

export interface Hit {
  id: string;
  /** Cosine similarity, 1 = the same meaning. */
  score: number;
}

/**
 * Below this, different problems: in our test reports duplicates scored
 * 0.87 and more, unrelated ones up to 0.58.
 */
const MIN_SCORE = 0.65;

const HitSchema = z.object({ ItemId: z.string(), Score: z.coerce.number() });

/**
 * The `limit` items of `kind` most similar to a text, or to a stored item
 * (`like`, itself left out), most similar first. Nothing for an item that
 * is not indexed yet.
 */
export async function search(
  iris: Settings["iris"],
  kind: Kind,
  query: { text: string } | { like: string },
  limit: number,
): Promise<Hit[]> {
  const [target, parameters] =
    "text" in query
      ? ["EMBEDDING(?, 'minilm')", [query.text, kind, ""]]
      : [
          "(SELECT Emb FROM Similarity.Item WHERE Kind = ? AND ItemId = ?)",
          [kind, query.like, kind, query.like],
        ];
  const rows = await irisQuery(
    iris,
    HitSchema,
    `SELECT TOP ${String(limit)} ItemId, VECTOR_COSINE(Emb, ${target}) AS Score
       FROM Similarity.Item WHERE Kind = ? AND ItemId <> ? ORDER BY Score DESC`,
    parameters,
  );
  return rows
    .filter((row) => row.Score >= MIN_SCORE)
    .map((row) => ({ id: row.ItemId, score: row.Score }));
}

/**
 * What makes two reports the same problem, as one text: the user's words,
 * the screen, then what the recording shows went wrong (console errors,
 * failed requests as method, path without ids, status).
 */
export function reportText(input: ReportInput): string {
  const { screen, recording } = extractContext(input);
  const requests = (recording?.requests ?? [])
    .filter((request) => request.status === 0 || request.status >= 400)
    .map((request) => {
      const path = (URL.parse(request.url)?.pathname ?? request.url).replace(
        /\/\d+(?=\/|$)/g,
        "/:id",
      );
      return `${request.method} ${path} ${String(request.status)}`;
    });
  return [
    input.message.trim(),
    `Obrazovka: ${screen}`,
    ...(recording?.consoleErrors ?? []).map((error) => `Chyba: ${error}`),
    ...requests.map((request) => `Požadavek: ${request}`),
  ]
    .filter((line) => line !== "")
    .join("\n");
}

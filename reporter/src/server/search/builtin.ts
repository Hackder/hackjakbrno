import type { Client, InStatement } from "@libsql/client";
import assert from "node:assert/strict";
import { z } from "zod/v4";
import { jsonParse } from "../../shared/std.ts";
import type { Settings } from "../settings.ts";
import {
  type Backend,
  KINDS,
  type Kind,
  type KindDefinition,
  SAME_BOOST,
} from "./kinds.ts";

// The built-in search, in the reporter's own libSQL database: nothing to
// install. An item is a row of search_items (its kind, id, `exact`,
// `boost` and `group` values) and one row of the FTS5 table search_texts
// per non-empty text field; with an embeddings endpoint set, each text row also gets a
// vector in search_vectors (F32_BLOB, libSQL's vector index), filled by
// `catchUp`, so indexing never waits for the endpoint. None of these
// tables is Drizzle's (drizzle.config.ts filters them out); they are made
// here, idempotently, on first use.
//
// Ranking, the same as IRIS's (search.ts): candidates come from the same
// `exact` value, from FTS5 (bm25 order) and from the vector index; each
// candidate's text fields are scored apart, each the better of two
// similarities in 0..1: the cosine of the two embeddings and the cosine of
// the two texts' word sets (words cut to STEM letters, diacritics and case
// folded: Czech inflects the ends); for typed text instead of an item, the
// share of its words the item has (a short query against a long text). The
// closest field counts, plus the boost, from the kind's minScore. Both are
// in 0..1 with 1 = the same, so one threshold and one shown percentage fit
// either; a rank fusion (RRF) would order the lists but give no score to
// cut at or show.

/** Turns texts into vectors, one per text, in order; throws on failure. */
export interface Embedder {
  /** Stored with the vectors: another model's vectors are dropped and remade. */
  model: string;
  embed(texts: string[]): Promise<number[][]>;
}

const EmbeddingsSchema = z.object({
  data: z.array(
    z.object({ index: z.number(), embedding: z.array(z.number()) }),
  ),
});

/**
 * An OpenAI-compatible `POST {url}/embeddings` (Ollama's /v1 too); null
 * while no URL is set: keywords only.
 */
export function openAiEmbedder({
  embeddingsUrl,
  embeddingsKey,
  embeddingsModel,
  embeddingsTimeoutMs,
}: Settings["search"]): Embedder | null {
  if (embeddingsUrl === "") {
    return null;
  }
  return {
    model: embeddingsModel,
    async embed(texts) {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (embeddingsKey !== "") {
        headers.set("Authorization", `Bearer ${embeddingsKey}`);
      }
      const response = await fetch(
        `${embeddingsUrl.replace(/\/+$/u, "")}/embeddings`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ model: embeddingsModel, input: texts }),
          signal: AbortSignal.timeout(embeddingsTimeoutMs),
        },
      );
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(
          `Embeddings answered HTTP ${String(response.status)}: ${body.slice(0, 300)}`,
        );
      }
      const { data } = EmbeddingsSchema.parse(
        await response.json().catch(() => null),
      );
      return data
        .toSorted((a, b) => a.index - b.index)
        .map((each) => each.embedding);
    },
  };
}

/** Letters a word is compared by: enough for the stem of a Czech word. */
const STEM = 5;
/** Candidates taken from each list (FTS5, vectors) per text field. */
const CANDIDATES = 50;
/** Texts embedded per endpoint call. */
const BATCH = 32;

/** A kind's `exact`, `boost` and `group` field names; "" for one it has not. */
interface MetaNames {
  exact: string;
  boost: string;
  group: string;
}

function namesOf({
  exact = "",
  boost = "",
  group = "",
}: KindDefinition): MetaNames {
  return { exact, boost, group };
}

// A text's word set: words of 3+ letters, folded as FTS5's unicode61
// with remove_diacritics 2 folds them, a longer word's last vowel off
// (plán/plánu), cut to STEM letters.
function stems(text: string): Set<string> {
  const words = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]{3,}/gu);
  return new Set(
    (words ?? []).map((word) =>
      (word.length > 4 ? word.replace(/[aeiouy]$/u, "") : word).slice(0, STEM),
    ),
  );
}

// How alike two word sets are: their cosine, or with `typed` the share of
// the query's (a) words that b has. A word matches one it starts or ends
// (plan, planovani), as FTS5's prefix query found it.
function wordScore(a: Set<string>, b: Set<string>, typed: boolean): number {
  const theirs = [...b];
  const shared = [...a].filter(
    (word) =>
      b.has(word) ||
      theirs.some((other) => other.startsWith(word) || word.startsWith(other)),
  ).length;
  if (shared === 0) {
    return 0;
  }
  return typed ? shared / a.size : shared / Math.sqrt(a.size * b.size);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (const [at, x] of a.entries()) {
    const y = b[at] ?? 0;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa === 0 || bb === 0 ? 0 : dot / Math.sqrt(aa * bb);
}

/** An indexed item as read back: its fields ("" = none) and vectors. */
interface Item {
  id: number;
  fields: Map<string, string>;
  vectors: Map<string, number[]>;
}

const ItemRowSchema = z.object({
  item_id: z.number(),
  exact: z.string(),
  boost: z.string(),
  field: z.string().nullable(),
  text: z.string().nullable(),
  vector: z.string().nullable(),
});

const ModelSchema = z.object({ model: z.string(), dim: z.number() });

const tablesMade = new WeakMap<Client, Promise<unknown>>();
let catchingUp: Promise<void> | null = null;

/** The built-in backend over `client`; vectors only with an `embedder`. */
export function builtinBackend(
  client: Client,
  embedder: Embedder | null,
): Backend {
  async function ready(): Promise<void> {
    let made = tablesMade.get(client);
    if (made === undefined) {
      made = client.executeMultiple(`
        CREATE TABLE IF NOT EXISTS search_items (
          id INTEGER PRIMARY KEY, kind TEXT NOT NULL, item_id INTEGER NOT NULL,
          exact TEXT NOT NULL, boost TEXT NOT NULL, grp TEXT NOT NULL,
          UNIQUE (kind, item_id));
        CREATE INDEX IF NOT EXISTS search_items_grp ON search_items (kind, grp);
        CREATE VIRTUAL TABLE IF NOT EXISTS search_texts USING fts5(
          text, item UNINDEXED, field UNINDEXED,
          tokenize = "unicode61 remove_diacritics 2");
        CREATE TABLE IF NOT EXISTS search_model (
          id INTEGER PRIMARY KEY CHECK (id = 1), model TEXT NOT NULL, dim INTEGER NOT NULL);
      `);
      tablesMade.set(client, made);
    }
    await made;
  }

  // The model of the stored vectors (search_vectors exists exactly then).
  async function storedModel(): Promise<z.infer<typeof ModelSchema> | null> {
    await ready();
    const { rows } = await client.execute(
      "SELECT model, dim FROM search_model",
    );
    return rows.length === 0 ? null : ModelSchema.parse(rows[0]);
  }

  // Statements removing the texts of item `id` or of a group's items,
  // and their vectors.
  async function dropTexts(
    kind: Kind,
    which: { id: number } | { group: string },
  ): Promise<InStatement[]> {
    const texts = {
      sql: `SELECT rowid FROM search_texts WHERE item IN (SELECT id FROM search_items
        WHERE kind = ? AND ${"id" in which ? "item_id" : "grp"} = ?)`,
      args: [kind, "id" in which ? which.id : which.group],
    };
    return [
      ...((await storedModel()) === null
        ? []
        : [
            {
              sql: `DELETE FROM search_vectors WHERE id IN (${texts.sql})`,
              args: texts.args,
            },
          ]),
      {
        sql: `DELETE FROM search_texts WHERE rowid IN (${texts.sql})`,
        args: texts.args,
      },
    ];
  }

  // Items of `kind` by id, with their vectors when `withVectors`.
  async function load(
    kind: Kind,
    ids: number[],
    withVectors: boolean,
  ): Promise<Item[]> {
    if (ids.length === 0) {
      return [];
    }
    const { rows } = await client.execute({
      sql: `SELECT i.item_id, i.exact, i.boost, t.field, t.text,
          ${withVectors ? "vector_extract(v.embedding)" : "NULL"} AS vector
        FROM search_items i
        LEFT JOIN search_texts t ON t.item = i.id
        ${withVectors ? "LEFT JOIN search_vectors v ON v.id = t.rowid" : ""}
        WHERE i.kind = ? AND i.item_id IN (${ids.map(() => "?").join(", ")})`,
      args: [kind, ...ids],
    });
    const { exact, boost } = namesOf(KINDS[kind]);
    const items = new Map<number, Item>();
    for (const row of z.array(ItemRowSchema).parse(rows)) {
      const item = items.get(row.item_id) ?? {
        id: row.item_id,
        fields: new Map([
          [exact, row.exact],
          [boost, row.boost],
        ]),
        vectors: new Map(),
      };
      items.set(item.id, item);
      if (row.field !== null) {
        item.fields.set(row.field, row.text ?? "");
      }
      if (row.field !== null && row.vector !== null) {
        const json = jsonParse(row.vector);
        assert(json.ok, "vector_extract returns JSON");
        item.vectors.set(row.field, z.array(z.number()).parse(json.value));
      }
    }
    return [...items.values()];
  }

  return {
    async index(kind, id, fields) {
      await ready();
      const { texts } = KINDS[kind];
      const { exact, boost, group } = namesOf(KINDS[kind]);
      const values: Record<string, string> = fields;
      const item =
        "(SELECT id FROM search_items WHERE kind = ? AND item_id = ?)";
      await client.batch(
        [
          {
            sql: `INSERT INTO search_items (kind, item_id, exact, boost, grp) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT (kind, item_id) DO UPDATE
              SET exact = excluded.exact, boost = excluded.boost, grp = excluded.grp`,
            args: [
              kind,
              id,
              values[exact] ?? "",
              values[boost] ?? "",
              values[group] ?? "",
            ],
          },
          ...(await dropTexts(kind, { id })),
          ...texts
            .filter((field) => (values[field] ?? "") !== "")
            .map((field) => ({
              sql: `INSERT INTO search_texts (text, item, field) VALUES (?, ${item}, ?)`,
              args: [values[field] ?? "", kind, id, field],
            })),
        ],
        "write",
      );
    },

    async remove(kind, which) {
      await ready();
      await client.batch(
        [
          ...(await dropTexts(kind, which)),
          {
            sql: `DELETE FROM search_items WHERE kind = ? AND ${"id" in which ? "item_id" : "grp"} = ?`,
            args: [kind, "id" in which ? which.id : which.group],
          },
        ],
        "write",
      );
    },

    async search(kind, query, { limit }) {
      const { texts, minScore } = KINDS[kind];
      const { exact, boost } = namesOf(KINDS[kind]);
      const typed = !("like" in query);
      const withVectors =
        embedder !== null && (await storedModel())?.model === embedder.model;

      // The query as an item: an indexed one (its stored vectors), or the
      // given fields (their texts embedded now; keywords only if that fails).
      let target: Item;
      if ("like" in query) {
        const [item] = await load(kind, [query.like], withVectors);
        if (item === undefined) {
          return [];
        }
        target = item;
      } else {
        const given: Record<string, string | undefined> = query.fields;
        target = {
          id: -1,
          fields: new Map(
            [exact, boost, ...texts].map((name) => [name, given[name] ?? ""]),
          ),
          vectors: new Map(),
        };
        const asked = texts.filter((field) => (given[field] ?? "") !== "");
        if (withVectors && asked.length > 0) {
          try {
            const vectors = await embedder.embed(
              asked.map((field) => given[field] ?? ""),
            );
            for (const [at, field] of asked.entries()) {
              target.vectors.set(field, vectors[at] ?? []);
            }
          } catch (error) {
            console.warn(`Search by keywords only: ${String(error)}`);
          }
        }
      }

      // Candidates: the same exact value, keyword matches, nearest vectors.
      const ids = new Set<number>();
      async function collect(statement: InStatement): Promise<void> {
        const { rows } = await client.execute(statement);
        for (const row of z
          .array(z.object({ item_id: z.number() }))
          .parse(rows)) {
          ids.add(row.item_id);
        }
      }
      const exactValue = target.fields.get(exact) ?? "";
      if (exactValue !== "") {
        await collect({
          sql: "SELECT item_id FROM search_items WHERE kind = ? AND exact = ?",
          args: [kind, exactValue],
        });
      }
      for (const field of texts) {
        const words = [...stems(target.fields.get(field) ?? "")];
        if (words.length > 0) {
          await collect({
            sql: `SELECT i.item_id FROM search_texts t JOIN search_items i ON i.id = t.item
              WHERE search_texts MATCH ? AND t.field = ? AND i.kind = ?
              ORDER BY t.rank LIMIT ${String(CANDIDATES)}`,
            args: [words.map((word) => `"${word}"*`).join(" OR "), field, kind],
          });
        }
        const vector = target.vectors.get(field);
        if (vector !== undefined) {
          await collect({
            sql: `SELECT i.item_id
              FROM vector_top_k('search_vectors_idx', vector32(?), ${String(CANDIDATES)}) k
              JOIN search_texts t ON t.rowid = k.id JOIN search_items i ON i.id = t.item
              WHERE t.field = ? AND i.kind = ?`,
            args: [JSON.stringify(vector), field, kind],
          });
        }
      }
      ids.delete(target.id);

      // Each candidate scored like IRIS: the same exact value first, the
      // closest text, the boost for the same screen, from minScore.
      const targetStems = new Map(
        texts.map((field) => [field, stems(target.fields.get(field) ?? "")]),
      );
      const boostValue = target.fields.get(boost) ?? "";
      return (await load(kind, [...ids], withVectors))
        .map((item) => {
          const sameExact =
            exactValue !== "" && item.fields.get(exact) === exactValue;
          // Each text: the better of its meaning and its words.
          const best = texts
            .map((field) => {
              const ours = target.vectors.get(field);
              const theirs = item.vectors.get(field);
              const meaning =
                ours === undefined || theirs === undefined
                  ? 0
                  : cosine(ours, theirs);
              const words = wordScore(
                targetStems.get(field) ?? new Set(),
                stems(item.fields.get(field) ?? ""),
                typed,
              );
              return { field, score: Math.max(meaning, words) };
            })
            .reduce((a, b) => (b.score > a.score ? b : a));
          const sameBoost =
            boostValue !== "" && item.fields.get(boost) === boostValue;
          return {
            id: item.id,
            reason: sameExact ? ("exact" as const) : best.field,
            raw:
              (sameExact ? 1 : 0) + best.score + (sameBoost ? SAME_BOOST : 0),
          };
        })
        .filter((hit) => hit.reason === "exact" || hit.raw >= minScore)
        .toSorted((a, b) => b.raw - a.raw)
        .slice(0, limit)
        .map(({ raw, ...hit }) => ({ ...hit, score: Math.min(raw, 1) }));
    },

    // Embeds the texts without a vector, BATCH at a time, until none is
    // left; first drops the vectors of another model (its dimension may
    // differ). One pass at a time: a second call joins the running one.
    async catchUp() {
      if (embedder === null) {
        return;
      }
      catchingUp ??= (async () => {
        let stored = await storedModel();
        if (stored !== null && stored.model !== embedder.model) {
          await client.batch(
            [
              "DROP INDEX IF EXISTS search_vectors_idx",
              "DROP TABLE IF EXISTS search_vectors",
              "DELETE FROM search_model",
            ],
            "write",
          );
          stored = null;
        }
        for (;;) {
          const { rows } = await client.execute(
            `SELECT rowid AS id, text FROM search_texts
              ${stored === null ? "" : "WHERE rowid NOT IN (SELECT id FROM search_vectors)"}
              LIMIT ${String(BATCH)}`,
          );
          const pending = z
            .array(z.object({ id: z.number(), text: z.string() }))
            .parse(rows);
          if (pending.length === 0) {
            return;
          }
          const vectors = await embedder.embed(pending.map((row) => row.text));
          const dim = vectors[0]?.length ?? 0;
          if (
            vectors.length !== pending.length ||
            vectors.some((v) => v.length !== dim)
          ) {
            throw new Error(
              "Embeddings: not one vector of one length per text",
            );
          }
          if (stored === null) {
            stored = { model: embedder.model, dim };
            await client.batch(
              [
                `CREATE TABLE IF NOT EXISTS search_vectors (id INTEGER PRIMARY KEY, embedding F32_BLOB(${String(dim)}) NOT NULL)`,
                "CREATE INDEX IF NOT EXISTS search_vectors_idx ON search_vectors (libsql_vector_idx(embedding))",
                {
                  sql: "INSERT INTO search_model (id, model, dim) VALUES (1, ?, ?)",
                  args: [stored.model, dim],
                },
              ],
              "write",
            );
          } else if (stored.dim !== dim) {
            throw new Error(
              `Embeddings: ${String(dim)} dimensions, stored ${String(stored.dim)}`,
            );
          }
          await client.batch(
            pending.map((row, at) => ({
              sql: "INSERT OR REPLACE INTO search_vectors (id, embedding) VALUES (?, vector32(?))",
              args: [row.id, JSON.stringify(vectors[at])],
            })),
            "write",
          );
        }
      })().finally(() => {
        catchingUp = null;
      });
      await catchingUp;
    },
  };
}

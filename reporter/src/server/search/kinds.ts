// The search's contract, the same for every backend (search.ts picks one):
// the kinds of indexed items and their fields, the query, the hit and the
// ranking every backend shares: the same `exact` value first, then the
// closest of the item's texts, plus SAME_BOOST for the same `boost` value,
// from the kind's `minScore`.

/** How a kind of item is indexed and ranked. */
export interface KindDefinition {
  /** Compared each apart (by meaning and by words); the closest counts. */
  texts: readonly string[];
  /** Equal and not empty: ranked first, reason "exact". */
  exact?: string;
  /** Equal and not empty: adds SAME_BOOST. */
  boost?: string;
  /** What items are removed by together (`remove(kind, { group })`). */
  group?: string;
  /** Hits below this score are left out (an `exact` one never). */
  minScore: number;
}

/** The kinds of indexed items and their fields (all strings, "" = none). */
export const KINDS = {
  // Reports, for "Podobná hlášení". From 0.6: in the measured set
  // (reporter/decisions.md) different bugs scored up to 0.55 in IRIS, a
  // text-only report against the same bug reported with errors 0.56-0.79.
  report: {
    texts: ["description", "errors"],
    exact: "signature",
    boost: "screen",
    minScore: 0.6,
  },
  // A manual's chunks (document_chunks), searched by what a user types:
  // from half of the typed words (or that close in meaning).
  document_chunk: {
    texts: ["text"],
    group: "document",
    minScore: 0.5,
  },
} as const satisfies Record<string, KindDefinition>;

export type Kind = keyof typeof KINDS;

// SAFETY: the keys of KINDS.
export const KIND_IDS = Object.keys(KINDS) as Kind[];

type Def<K extends Kind> = (typeof KINDS)[K];
/** A kind's text fields: why a hit matched when its `exact` did not. */
export type TextField<K extends Kind> = Def<K>["texts"][number];
type FieldName<K extends Kind> =
  | TextField<K>
  | (Def<K> extends { exact: infer E extends string } ? E : never)
  | (Def<K> extends { boost: infer B extends string } ? B : never)
  | (Def<K> extends { group: infer G extends string } ? G : never);

/** An item as indexed: every field of its kind. */
export type Fields<K extends Kind> = Record<FieldName<K>, string>;

/**
 * Items like indexed item `like` (not itself; texts compared both ways),
 * or matching the given fields (typed text: how much of it an item has).
 */
export type Query<K extends Kind> =
  | { like: number }
  | { fields: Partial<Fields<K>> };

/** Added for the same `boost` (screen); small: the screen alone is no reason. */
export const SAME_BOOST = 0.05;

export interface Hit<K extends Kind> {
  id: number;
  /** Why it matched: the same `exact` value, or the closest text. */
  reason: "exact" | TextField<K>;
  /**
   * The closest text's similarity (1 = the same) plus the boost, at most 1;
   * what is held against the kind's `minScore`.
   */
  score: number;
}

export interface Backend {
  /** Adds or replaces item `id`. Throws when the backend fails. */
  index<K extends Kind>(kind: K, id: number, fields: Fields<K>): Promise<void>;
  /** Removes item `id`, or every item of a `group` (none: nothing). */
  remove(kind: Kind, which: { id: number } | { group: string }): Promise<void>;
  /**
   * At most `limit` items like the query, best first: the same `exact`
   * value first, then by score, from the kind's `minScore`. Nothing when
   * `like` is not indexed. With `wordsOnly`, typed text is compared by
   * its words alone: nothing embedded, no vectors, a few milliseconds.
   * Throws when the backend fails.
   */
  search<K extends Kind>(
    kind: K,
    query: Query<K>,
    options: { limit: number; wordsOnly?: boolean },
  ): Promise<Hit<K>[]>;
  /**
   * Completes what indexing left for later (the built-in backend's vectors,
   * remade when the model changes); ends at the first failure (throws).
   */
  catchUp(): Promise<void>;
}

/** Letters a word is compared by: enough for the stem of a Czech word. */
const STEM = 5;

/**
 * A text's word set, how texts are compared by words in every backend:
 * words of 3+ letters, folded as the built-in FTS5 (unicode61,
 * remove_diacritics 2) folds them, a longer word's last vowel off
 * (plán/plánu), cut to STEM letters (Czech inflects the ends).
 */
export function stems(text: string): Set<string> {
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

/**
 * How alike two word sets are: their cosine, or with `typed` the share of
 * the query's (a) words that b has. A word matches one it starts or ends
 * (plan, planovani), as the built-in FTS5 prefix query finds it.
 */
export function wordScore(
  a: Set<string>,
  b: Set<string>,
  typed: boolean,
): number {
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

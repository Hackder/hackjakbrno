// The search's contract, the same for every backend (search.ts picks one):
// the kinds of indexed items and their fields, the query, the hit and the
// ranking both backends share: the same `exact` value first, then the
// closest of the item's texts, plus SAME_BOOST for the same `boost` value,
// from MIN_SCORE.

/** How a kind of item is indexed and ranked. */
export interface KindDefinition {
  /** Compared each apart (by meaning and by words); the closest counts. */
  texts: readonly string[];
  /** Equal and not empty: ranked first, reason "exact". */
  exact?: string;
  /** Equal and not empty: adds SAME_BOOST. */
  boost?: string;
}

/** The kinds of indexed items and their fields (all strings, "" = none). */
export const KINDS = {
  report: {
    texts: ["description", "errors"],
    exact: "signature",
    boost: "screen",
  },
} as const satisfies Record<string, KindDefinition>;

export type Kind = keyof typeof KINDS;

type Def<K extends Kind> = (typeof KINDS)[K];
/** A kind's text fields: why a hit matched when its `exact` did not. */
export type TextField<K extends Kind> = Def<K>["texts"][number];
type FieldName<K extends Kind> =
  | TextField<K>
  | (Def<K> extends { exact: infer E extends string } ? E : never)
  | (Def<K> extends { boost: infer B extends string } ? B : never);

/** An item as indexed: every field of its kind. */
export type Fields<K extends Kind> = Record<FieldName<K>, string>;

/** Items like indexed item `like` (not itself), or like the given fields. */
export type Query<K extends Kind> =
  | { like: number }
  | { fields: Partial<Fields<K>> };

/**
 * Below this, different problems: in the measured set (reporter/decisions.md)
 * different bugs scored up to 0.55, a text-only report against the same bug
 * reported with errors 0.56 to 0.79.
 */
export const MIN_SCORE = 0.6;
/** Added for the same `boost` (screen); small: the screen alone is no reason. */
export const SAME_BOOST = 0.05;

export interface Hit<K extends Kind> {
  id: number;
  /** Why it matched: the same `exact` value, or the closest text. */
  reason: "exact" | TextField<K>;
  /**
   * The closest text's similarity (1 = the same) plus the boost, at most 1;
   * what is held against MIN_SCORE.
   */
  score: number;
}

export interface Backend {
  /** Adds or replaces item `id`. Throws when the backend fails. */
  index<K extends Kind>(kind: K, id: number, fields: Fields<K>): Promise<void>;
  /** Removes item `id` (none: nothing). */
  remove(kind: Kind, id: number): Promise<void>;
  /**
   * At most `limit` items like the query, best first: the same `exact`
   * value first, then by score, from MIN_SCORE. Nothing when `like` is not
   * indexed. Throws when the backend fails.
   */
  search<K extends Kind>(
    kind: K,
    query: Query<K>,
    options: { limit: number },
  ): Promise<Hit<K>[]>;
  /**
   * Completes what indexing left for later (the built-in backend's vectors,
   * remade when the model changes); ends at the first failure (throws).
   */
  catchUp(): Promise<void>;
}

import { z } from "zod/v4";

// The contract of the manuals API (src/server/api.ts) shared with the
// extension's Návody tab, and the search's text folding.

/** The file formats a manual can have; another one is one more entry. */
export const DOCUMENT_FORMATS = ["pdf", "markdown"] as const;
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export const ManualSchema = z.object({
  id: z.number(),
  title: z.string(),
  section: z.string(),
  /** "Určeno pro": Obecné, Lékař, Sestra… */
  audience: z.string(),
  /** The NIS screens it is for, free text. */
  screens: z.string(),
  /** Null: no file yet. */
  format: z.enum(DOCUMENT_FORMATS).nullable(),
  /** Pages of its PDF; null for other formats and without a file. */
  pages: z.number().nullable(),
});
export type Manual = z.infer<typeof ManualSchema>;

/** A Markdown manual's content, rendered to safe HTML on the server. */
export const ManualHtmlSchema = z.object({ html: z.string() });

/**
 * A piece of a manual's text, in reading order: a PDF page or a Markdown
 * heading's section, split when long (the parts share the anchor).
 */
export interface ChunkText {
  /**
   * Where it starts: a PDF's `page=N` (the viewer's URL fragment), a
   * Markdown heading's id in the rendered HTML (`md-…`), or "" (the text
   * before the first heading).
   */
  anchor: string;
  /** "str. 3", the heading's text, or "". */
  label: string;
  text: string;
}

/** A chunk with its manual's facts: all an indexer needs, in one record. */
export interface DocumentChunk extends ChunkText {
  /** The chunk's row; a new file's chunks get new ones. */
  id: number;
  documentId: number;
  /** From 0, in reading order. */
  position: number;
  title: string;
  section: string;
  audience: string;
  screens: string;
}

/** A manual the query was found in: its title and/or chunks of its text. */
export const SearchResultSchema = z.object({
  id: z.number(),
  titleMatch: z.boolean(),
  /** One snippet around the first match in each chunk, in reading order. */
  hits: z.array(
    z.object({ anchor: z.string(), label: z.string(), snippet: z.string() }),
  ),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

/** Words of screen titles (folded) that the manuals name differently. */
const SCREEN_SYNONYMS = new Map([
  ["cekarna", "ambulance"],
  ["radioterapie", "rt"],
]);

/**
 * The manuals for an NIS screen (its title), best first: those whose
 * screens name it, then those whose title does, then those whose section
 * does. A text names the screen when one of its words starts with the
 * first five letters of a word of the title (or of its synonym). The
 * extension's "Pro tuto obrazovku" and the server's `documentsForScreen`.
 */
export function manualsForScreen(manuals: Manual[], screen: string): Manual[] {
  const words = fold(screen)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 4);
  const stems = [
    ...words,
    ...words.flatMap((word) => SCREEN_SYNONYMS.get(word) ?? []),
  ].map((word) => word.slice(0, 5));
  function names(text: string): boolean {
    return fold(text)
      .split(/[^a-z0-9]+/)
      .some((word) => stems.some((stem) => word.startsWith(stem)));
  }
  function rank(manual: Manual): number {
    if (names(manual.screens)) {
      return 0;
    }
    if (names(manual.title)) {
      return 1;
    }
    return names(manual.section) ? 2 : 3;
  }
  return manuals
    .map((manual) => ({ manual, rank: rank(manual) }))
    .filter((ranked) => ranked.rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .map((ranked) => ranked.manual);
}

/**
 * The manuals with those for the user's `audiences` first, in their order
 * (e.g. Lékař, then Obecné), the rest after; otherwise as given (stable).
 * The extension's Návody list; the search and the hint boost the same
 * audiences' manuals.
 */
export function byAudience<T extends Pick<Manual, "audience">>(
  manuals: T[],
  audiences: string[],
): T[] {
  function rank({ audience }: T): number {
    const at = audiences.indexOf(audience);
    return at === -1 ? audiences.length : at;
  }
  return manuals.toSorted((a, b) => rank(a) - rank(b));
}

/**
 * Lowercase without diacritics, one UTF-16 unit per unit, so an index in
 * the folded text is an index in the original: "Objednání" -> "objednani".
 */
export function fold(text: string): string {
  return text
    .split("")
    .map((char) => char.toLowerCase().normalize("NFD")[0] ?? char)
    .join("");
}

/**
 * Whether searching typed text by meaning may add to what its words found
 * (`found` manuals): for a sentence (3+ words of 3+ letters) or when the
 * words found little (fewer than 3 manuals). Words answer at once; the
 * meaning (an embedding, ~0.2 s, sometimes seconds) only adds below them.
 */
export function meaningMayAdd(query: string, found: number): boolean {
  return (fold(query).match(/[a-z0-9]{3,}/g) ?? []).length >= 3 || found < 3;
}

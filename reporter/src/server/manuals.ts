import {
  fold,
  type Manual,
  manualsForScreen,
  meaningMayAdd,
  type SearchResult,
} from "../shared/manuals.ts";
import { type Hit, stems, wordScore } from "./search/kinds.ts";
import {
  documentChunks,
  listDocuments,
  searchDocumentChunks,
} from "./state.ts";

// The manuals as the extension's Návody tab sees them, their search, and
// those for a screen: the boundary another engine (IRIS vectors) replaces
// or blends into. The search indexes the chunks from the change feed in
// state.ts (`documentChunks`, `documentsToIndex`, ...).

export async function listManuals(): Promise<Manual[]> {
  return (await listDocuments()).map(
    ({ id, title, section, audience, screens, format, pages }) => ({
      id,
      title,
      section,
      audience,
      screens,
      format,
      pages,
    }),
  );
}

/**
 * The manuals for an NIS screen (its title), best first: by their screens,
 * then title, then section; the extension's "Pro tuto obrazovku" matching.
 */
export async function documentsForScreen(screen: string): Promise<Manual[]> {
  return manualsForScreen(await listManuals(), screen);
}

/** Characters of context before and after the match in a snippet. */
const BEFORE = 40;
const AFTER = 70;
/** Chunks the search returns at most, over all manuals. */
const CHUNK_HITS = 50;
/** Added to the score of the manuals for the user's screen. */
const SCREEN_BOOST = 0.1;
/** Added to the score of the manuals for the user's role's audiences. */
const AUDIENCE_BOOST = 0.05;
/**
 * Added, times the share of the typed words in the manual's title or a
 * matching chunk's heading: a manual about the text outranks one that
 * mentions it, even one for the user's screen and role.
 */
const HEADING_BOOST = 0.2;

// The manuals for typed text: the search (src/server/search/) finds the
// chunks by words, instantly; with `meaning`, when it may add
// (meaningMayAdd), also by meaning (an embedding: slower), whose extra
// manuals come below every word match, so the word results stay as they
// were. Within each: a title containing the text (diacritics and case
// aside) comes first, then by the best chunk's score plus HEADING_BOOST
// for the typed words in its title or headings, plus SCREEN_BOOST for the
// manuals for `screen` (the user's NIS screen, if known) and
// AUDIENCE_BOOST for those for `audiences` (the user's role's,
// shared/config.ts), then the list's order (the sort is stable). Hits, one
// per matching chunk, are in reading order.
export async function searchManuals(
  query: string,
  {
    screen = "",
    audiences = [],
    meaning = false,
  }: { screen?: string; audiences?: string[]; meaning?: boolean } = {},
): Promise<SearchResult[]> {
  const needle = fold(query.trim());
  if (needle === "") {
    return [];
  }
  const [manuals, chunks, byWords] = await Promise.all([
    listManuals(),
    documentChunks(),
    searchDocumentChunks(query, CHUNK_HITS, true),
  ]);
  const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  const here = new Set(
    manualsForScreen(manuals, screen).map((manual) => manual.id),
  );
  const words = needle.split(/[^a-z0-9]+/).filter((word) => word.length >= 3);
  const typed = stems(query);

  // The manuals the chunks found are in, best first.
  function rank(found: Hit<"document_chunk">[]): SearchResult[] {
    const hits = Map.groupBy(
      found.flatMap(({ id, score }) => {
        const chunk = byId.get(id);
        return chunk === undefined ? [] : [{ chunk, score }];
      }),
      ({ chunk }) => chunk.documentId,
    );
    const results = manuals.map((manual) => {
      const mine = hits.get(manual.id) ?? [];
      const heading = Math.max(
        ...[manual.title, ...mine.map(({ chunk }) => chunk.label)].map((text) =>
          wordScore(typed, stems(text), true),
        ),
      );
      return {
        id: manual.id,
        titleMatch: fold(manual.title).includes(needle),
        hits: mine
          .toSorted((a, b) => a.chunk.position - b.chunk.position)
          .map(({ chunk: { anchor, label, text } }) => ({
            anchor,
            label,
            snippet: snippet(text, words),
          })),
        score:
          Math.max(0, ...mine.map((hit) => hit.score)) +
          HEADING_BOOST * heading +
          (here.has(manual.id) ? SCREEN_BOOST : 0) +
          (audiences.includes(manual.audience) ? AUDIENCE_BOOST : 0),
      };
    });
    return results
      .filter((result) => result.titleMatch || result.hits.length > 0)
      .sort((a, b) =>
        a.titleMatch === b.titleMatch
          ? b.score - a.score
          : Number(b.titleMatch) - Number(a.titleMatch),
      )
      .map(({ score: _score, ...result }) => result);
  }

  const found = rank(byWords);
  if (!meaning || !meaningMayAdd(query, found.length)) {
    return found;
  }
  const known = new Set(found.map((result) => result.id));
  const added = rank(await searchDocumentChunks(query, CHUNK_HITS)).filter(
    (result) => !known.has(result.id),
  );
  return [...found, ...added];
}

// The text around the first of the query's words (folded) it contains,
// or its first four letters, or its start (a hit by meaning alone); cut at
// word boundaries, with an ellipsis where the text goes on.
function snippet(text: string, words: string[]): string {
  const folded = fold(text);
  const found = [...words, ...words.map((word) => word.slice(0, 4))]
    .map((word) => ({ at: folded.indexOf(word), length: word.length }))
    .find(({ at }) => at !== -1) ?? { at: 0, length: 0 };
  const { at, length } = found;
  let start = Math.max(0, at - BEFORE);
  let end = Math.min(text.length, at + length + AFTER);
  if (start > 0) {
    start = Math.min(at, text.indexOf(" ", start) + 1);
  }
  if (end < text.length) {
    end = Math.max(text.lastIndexOf(" ", end), at + length);
  }
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

import {
  fold,
  type Manual,
  manualsForScreen,
  type SearchResult,
} from "../shared/manuals.ts";
import { documentChunks, listDocuments } from "./state.ts";

// The manuals as the extension's Návody tab sees them, their search, and
// those for a screen: the boundary another engine (IRIS vectors) replaces
// or blends into. Indexers read the chunks and the change feed from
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

// Diacritics- and case-insensitive substring search over titles and chunks
// (a PDF's pages, a Markdown manual's sections). Title matches come first,
// then the manuals for `screen` (the user's NIS screen, if known), then
// the most matching chunks, then the list's order (the sort is stable).
// Hits, one per matching chunk, are in reading order.
export async function searchManuals(
  query: string,
  screen = "",
): Promise<SearchResult[]> {
  const needle = fold(query.trim());
  if (needle === "") {
    return [];
  }
  const manuals = await listManuals();
  const chunks = Map.groupBy(
    await documentChunks(),
    (chunk) => chunk.documentId,
  );
  const here = new Set(
    manualsForScreen(manuals, screen).map((manual) => manual.id),
  );
  const results = manuals.map((manual) => {
    const hits = (chunks.get(manual.id) ?? []).flatMap(
      ({ anchor, label, text }) => {
        const at = fold(text).indexOf(needle);
        if (at === -1) {
          return [];
        }
        // Cut at word boundaries, with an ellipsis where the text goes on.
        let start = Math.max(0, at - BEFORE);
        let end = Math.min(text.length, at + needle.length + AFTER);
        if (start > 0) {
          start = Math.min(at, text.indexOf(" ", start) + 1);
        }
        if (end < text.length) {
          end = Math.max(text.lastIndexOf(" ", end), at + needle.length);
        }
        const snippet = `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
        return [{ anchor, label, snippet }];
      },
    );
    return {
      id: manual.id,
      titleMatch: fold(manual.title).includes(needle),
      hits,
    };
  });
  function rank(result: SearchResult): number[] {
    return [
      Number(result.titleMatch),
      Number(here.has(result.id)),
      result.hits.length,
    ];
  }
  return results
    .filter((result) => result.titleMatch || result.hits.length > 0)
    .sort((a, b) => {
      const [ra, rb] = [rank(a), rank(b)];
      const differ = ra.findIndex((value, index) => value !== rb[index]);
      return differ === -1 ? 0 : (rb[differ] ?? 0) - (ra[differ] ?? 0);
    });
}

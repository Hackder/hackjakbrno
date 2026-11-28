import { z } from "zod/v4";

// The contract of the manuals API (src/server/manuals.ts) shared with the
// extension's Návody tab, and the search's text folding.

export const ManualSchema = z.object({
  id: z.number(),
  title: z.string(),
  section: z.string(),
  /** "Určeno pro": Obecné, Lékař, Sestra… */
  audience: z.string(),
  /** Pages of its PDF; null when we have no PDF of it. */
  pages: z.number().nullable(),
});
export type Manual = z.infer<typeof ManualSchema>;

/** A manual the query was found in: its title and/or pages of its PDF. */
export const SearchResultSchema = z.object({
  id: z.number(),
  titleMatch: z.boolean(),
  /** One snippet around the first match on each page, in page order. */
  hits: z.array(z.object({ page: z.number(), snippet: z.string() })),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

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

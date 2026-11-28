import { readFile } from "node:fs/promises";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod/v4";
import { fold, type Manual, type SearchResult } from "../shared/manuals.ts";

// The manuals of the Návody tab: the list from materials/navody_SONIS.csv
// and the text of the PDFs we have (manuals/), extracted once at start.

const ROOT = new URL("../../../", import.meta.url);
/** Manual number (Číslo in the CSV) -> its PDF in manuals/. */
const PDFS = new Map([[53, "sonis-radioterapie-lekar.pdf"]]);

const RowSchema = z.tuple([
  z.coerce.number().int(),
  z.string().min(1),
  z.string(),
  z.string(),
]);

interface Pdf {
  bytes: Uint8Array<ArrayBuffer>;
  /** Each page's text with whitespace collapsed, and the same folded. */
  pages: { text: string; folded: string }[];
}

interface Library {
  manuals: Manual[];
  pdfs: Map<number, Pdf>;
}

// Started on import, so the text is ready by the first search.
const library = loadLibrary();

async function loadLibrary(): Promise<Library> {
  // The CSV: BOM, CRLF, `;`-separated, a header row.
  const csv = await readFile(new URL("materials/navody_SONIS.csv", ROOT), {
    encoding: "utf8",
  });
  const rows = csv
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line.trim() !== "")
    .map((line) => RowSchema.parse(line.split(";")));

  // The PDFs' text, page by page.
  const pdfs = new Map<number, Pdf>();
  for (const [id, file] of PDFS) {
    const bytes = new Uint8Array(
      await readFile(new URL(`manuals/${file}`, ROOT)),
    );
    // pdf.js may detach the buffer it gets: give it a copy.
    const document = await getDocumentProxy(bytes.slice(), { verbosity: 0 });
    const { text } = await extractText(document, { mergePages: false });
    const pages = text.map((page) => {
      const collapsed = page.replace(/\s+/g, " ").trim();
      return { text: collapsed, folded: fold(collapsed) };
    });
    pdfs.set(id, { bytes, pages });
  }

  const manuals = rows.map(([id, title, section, audience]) => ({
    id,
    title,
    section,
    audience,
    pages: pdfs.get(id)?.pages.length ?? null,
  }));
  return { manuals, pdfs };
}

export async function listManuals(): Promise<Manual[]> {
  return (await library).manuals;
}

/** The PDF's bytes; undefined when the manual has none. */
export async function manualPdf(
  id: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  return (await library).pdfs.get(id)?.bytes;
}

/** Characters of context before and after the match in a snippet. */
const BEFORE = 40;
const AFTER = 70;

// Diacritics- and case-insensitive substring search over titles and PDF
// pages. Title matches come first, then text-only ones; within each, the
// most matching pages first, then the CSV's order (the sort is stable).
// Hits are in page order.
export async function searchManuals(query: string): Promise<SearchResult[]> {
  const needle = fold(query.trim());
  if (needle === "") {
    return [];
  }
  const { manuals, pdfs } = await library;
  const results = manuals.map((manual) => {
    const hits = (pdfs.get(manual.id)?.pages ?? []).flatMap((page, index) => {
      const at = page.folded.indexOf(needle);
      if (at === -1) {
        return [];
      }
      // Cut at word boundaries, with an ellipsis where the text goes on.
      let start = Math.max(0, at - BEFORE);
      let end = Math.min(page.text.length, at + needle.length + AFTER);
      if (start > 0) {
        start = Math.min(at, page.text.indexOf(" ", start) + 1);
      }
      if (end < page.text.length) {
        end = Math.max(page.text.lastIndexOf(" ", end), at + needle.length);
      }
      const snippet = `${start > 0 ? "…" : ""}${page.text.slice(start, end)}${end < page.text.length ? "…" : ""}`;
      return [{ page: index + 1, snippet }];
    });
    return {
      id: manual.id,
      titleMatch: fold(manual.title).includes(needle),
      hits,
    };
  });
  return results
    .filter((result) => result.titleMatch || result.hits.length > 0)
    .sort((a, b) =>
      a.titleMatch === b.titleMatch
        ? b.hits.length - a.hits.length
        : Number(b.titleMatch) - Number(a.titleMatch),
    );
}

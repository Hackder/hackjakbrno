import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { extractText, getDocumentProxy } from "unpdf";
import { z } from "zod/v4";
import {
  type ChunkText,
  type DocumentFormat,
  fold,
} from "../shared/manuals.ts";
import { type Result, err, jsonParse, ok } from "../shared/std.ts";

// A manual's file as uploaded: its format, by extension and content; its
// text in chunks for search and indexing; a Markdown file rendered to HTML
// once, here; and a title to start from. Also the manuals the app starts
// with (the CSV list and the PDFs we had), imported once into an empty
// table by state.ts.

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

/**
 * A chunk's most characters, so a few fit a small model's prompt; a longer
 * page or section is split between paragraphs (lines of a PDF), a longer
 * paragraph between words.
 */
const CHUNK_CHARS = 600;

const FORMATS = new Map<string, DocumentFormat>([
  ["pdf", "pdf"],
  ["md", "markdown"],
  ["markdown", "markdown"],
]);

/** What a format's file is served as. */
export const CONTENT_TYPES = {
  pdf: "application/pdf",
  markdown: "text/markdown; charset=utf-8",
} satisfies Record<DocumentFormat, string>;

export interface DocumentFile {
  format: DocumentFormat;
  /** Markdown only. */
  html: string | null;
  /** A PDF's; null for other formats. */
  pages: number | null;
  /** The text in reading order. */
  chunks: ChunkText[];
  /** The Markdown's first heading, else the file name without extension. */
  title: string;
}

/** The file read, or why it is refused (Czech, with its name). */
export async function readDocument(
  name: string,
  bytes: Uint8Array,
): Promise<Result<DocumentFile, string>> {
  const dot = name.lastIndexOf(".");
  const base = dot <= 0 ? name : name.slice(0, dot);
  const format = FORMATS.get(
    dot === -1 ? "" : name.slice(dot + 1).toLowerCase(),
  );
  if (bytes.length > MAX_DOCUMENT_BYTES) {
    return err(`${name}: soubor je větší než 20 MB.`);
  }
  switch (format) {
    case undefined:
      return err(`${name}: jen PDF nebo Markdown (.md).`);
    case "pdf": {
      if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
        return err(`${name}: soubor není PDF.`);
      }
      try {
        // pdf.js may detach the buffer it gets: give it a copy.
        const pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0 });
        const { text } = await extractText(pdf, { mergePages: false });
        // The lines of each page, without page numbers and the running
        // header and footer (a line on most pages of a longer PDF).
        const pages = text.map((page) =>
          page
            .split("\n")
            .map((line) => line.replace(/\s+/g, " ").trim())
            .filter((line) => line !== "" && !/^\d+$/.test(line)),
        );
        const counts = Map.groupBy(
          pages.flatMap((lines) => [...new Set(lines)]),
          (line) => line,
        );
        const running = new Set(
          [...counts]
            .filter(
              ([, all]) => pages.length >= 3 && all.length > pages.length / 2,
            )
            .map(([line]) => line),
        );
        // A page each, its anchor the PDF viewer's fragment.
        const chunks = pages.flatMap((lines, index) =>
          pack(
            `page=${String(index + 1)}`,
            `str. ${String(index + 1)}`,
            lines.filter((line) => !running.has(line)),
          ),
        );
        return ok({
          format,
          html: null,
          pages: text.length,
          chunks,
          title: base,
        });
      } catch {
        return err(`${name}: PDF se nepodařilo přečíst.`);
      }
    }
    case "markdown": {
      let source: string;
      try {
        source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return err(`${name}: soubor není text v UTF-8.`);
      }
      if (source.includes("\0")) {
        return err(`${name}: soubor není text.`);
      }
      const html = renderMarkdown(source);
      // A section per heading (its id the anchor; its text the label),
      // and the text before the first one; paragraphs are its blocks, the
      // heading the first: it names the problem the way a user types it.
      const chunks = html.split(/(?=<h[1-6] id=")/).flatMap((section) => {
        const heading = /^<h[1-6] id="([^"]*)">([\s\S]*?)<\/h[1-6]>/.exec(
          section,
        );
        return pack(
          heading?.[1] ?? "",
          heading === null ? "" : htmlText(heading[2] ?? ""),
          section.split(/<\/(?:p|li|pre|blockquote|tr|h[1-6])>/).map(htmlText),
        );
      });
      const heading = /<h[1-6] id="[^"]*">([\s\S]*?)<\/h[1-6]>/.exec(html);
      const title = htmlText(heading?.[1] ?? "");
      return ok({
        format,
        html,
        pages: null,
        chunks,
        title: title === "" ? base : title,
      });
    }
    default:
      return format satisfies never;
  }
}

/**
 * A page's or section's paragraphs in chunks of at most CHUNK_CHARS (a
 * longer paragraph is split between words), all with its anchor and label;
 * none when it has no text.
 */
function pack(
  anchor: string,
  label: string,
  paragraphs: string[],
): ChunkText[] {
  const chunks: ChunkText[] = [];
  let text = "";
  const pieces = paragraphs
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .flatMap((paragraph) =>
      paragraph.length <= CHUNK_CHARS ? [paragraph] : paragraph.split(" "),
    )
    .filter((piece) => piece !== "");
  for (const piece of pieces) {
    if (text !== "" && text.length + 1 + piece.length > CHUNK_CHARS) {
      chunks.push({ anchor, label, text });
      text = "";
    }
    text = text === "" ? piece : `${text} ${piece}`;
  }
  if (text !== "") {
    chunks.push({ anchor, label, text });
  }
  return chunks;
}

/**
 * Markdown (GFM: tables, task lists, strikethrough, autolinks) to HTML that
 * is safe to show: micromark escapes raw HTML and drops dangerous link
 * protocols. Links open in a new tab, so they never leave the page showing
 * the manual (the NIS page, in the extension). Images are not stored with
 * a manual: each becomes a link with its alt text. `==text==` becomes
 * <mark>, within one run of text outside code. Headings get ids, `md-` and
 * their text's slug (unique), which the chunks' anchors are.
 */
export function renderMarkdown(source: string): string {
  const html = micromark(source, {
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  })
    .replace(
      /<img src="([^"]*)" alt=""(?: title="[^"]*")? \/>/g,
      '<a href="$1">obrázek</a>',
    )
    .replace(
      /<img src="([^"]*)" alt="([^"]*)"(?: title="[^"]*")? \/>/g,
      '<a href="$1">$2</a>',
    )
    .replaceAll(
      '<a href="',
      '<a target="_blank" rel="noopener noreferrer" href="',
    );
  // Tags at odd indices, text between them.
  let inCode = 0;
  const ids = new Set<string>();
  return html
    .split(/(<[^>]*>)/)
    .map((part, index) => {
      if (index % 2 === 1) {
        if (/^<(code|pre)[\s>]/.test(part)) {
          inCode += 1;
        } else if (/^<\/(code|pre)>/.test(part)) {
          inCode -= 1;
        }
        return part;
      }
      return inCode > 0
        ? part
        : part.replace(/==(?=\S)(.*?\S)==/g, "<mark>$1</mark>");
    })
    .join("")
    .split(/(<h[1-6]>[\s\S]*?<\/h[1-6]>)/)
    .map((part, index) => {
      if (index % 2 === 0) {
        return part;
      }
      // "<hN>" content "</hN>".
      const level = part.charAt(2);
      const content = part.slice(4, -5);
      const folded = fold(htmlText(content))
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const slug = folded === "" ? "sekce" : folded;
      let id = `md-${slug}`;
      for (let n = 2; ids.has(id); n += 1) {
        id = `md-${slug}-${String(n)}`;
      }
      ids.add(id);
      return `<h${level} id="${id}">${content}</h${level}>`;
    })
    .join("");
}

/**
 * micromark's HTML as plain text: inline tags dropped, block tags a space,
 * its four entities decoded.
 */
function htmlText(html: string): string {
  return html
    .replace(/<\/?(?:a|strong|em|code|mark|del|input)\b[^>]*>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** A manual the app starts with, and its file if we had one. */
export interface StartingManual {
  title: string;
  section: string;
  audience: string;
  screens: string;
  file: { name: string; bytes: Uint8Array } | null;
}

const ROOT = new URL("../../../", import.meta.url);

const RowSchema = z.tuple([
  z.coerce.number().int(),
  z.string().min(1),
  z.string(),
  z.string(),
]);

const DemoSchema = z.array(
  z.object({
    file: z.string(),
    section: z.string(),
    audience: z.string(),
    screens: z.array(z.string()),
    csvId: z.number().int(),
  }),
);

/**
 * The list of materials/navody_SONIS.csv (BOM, CRLF, `;`-separated, a
 * header row) with the PDF we had of manual 53 (manuals/) and the demo
 * manuals (manuals/demo/index.json), each filling its CSV entry.
 */
export async function startingManuals(): Promise<StartingManual[]> {
  const csv = await readFile(new URL("materials/navody_SONIS.csv", ROOT), {
    encoding: "utf8",
  });
  const index = jsonParse(
    await readFile(new URL("manuals/demo/index.json", ROOT), {
      encoding: "utf8",
    }),
  );
  const demos = DemoSchema.parse(index.ok ? index.value : undefined);
  // CSV number -> its file (in manuals/) and the facts it brings.
  const filled = new Map<
    number,
    { file: string } & Partial<Omit<StartingManual, "file">>
  >(
    // The official RT manual is hospital material: only in the private
    // repository, so the public copy seeds it without a file.
    existsSync(new URL("manuals/sonis-radioterapie-lekar.pdf", ROOT))
      ? [[53, { file: "sonis-radioterapie-lekar.pdf" }]]
      : [],
  );
  for (const { csvId, file, screens, ...meta } of demos) {
    filled.set(csvId, {
      file: `demo/${file}`,
      screens: screens.join(", "),
      ...meta,
    });
  }
  return Promise.all(
    csv
      .replace(/^﻿/, "")
      .split(/\r?\n/)
      .slice(1)
      .filter((line) => line.trim() !== "")
      .map(async (line) => {
        const [number, title, section, audience] = RowSchema.parse(
          line.split(";"),
        );
        const { file, ...meta } = filled.get(number) ?? {};
        return {
          title,
          section,
          audience,
          screens: "",
          ...meta,
          file:
            file === undefined
              ? null
              : {
                  name: basename(file),
                  bytes: new Uint8Array(
                    await readFile(new URL(`manuals/${file}`, ROOT)),
                  ),
                },
        };
      }),
  );
}

import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import {
  fold,
  type Manual,
  byAudience,
  manualsForScreen,
  meaningMayAdd,
  type SearchResult,
} from "../../shared/manuals.ts";
import { SERVER_URL } from "../core/config.ts";
import { show } from "../core/store.ts";
import {
  loadManualHtml,
  loadManuals,
  NOT_RESPONDING,
  searchManuals,
} from "../core/transport.ts";
import { Icon } from "./icons.tsx";

// The Návody tab: search over the manuals' titles and text, the manuals
// for the current screen, all manuals by section (in both, those for the
// user's role's audiences first), and a reader (the
// browser's PDF viewer, or a Markdown manual's HTML). It stays mounted while hidden, so it keeps the
// search, the open manual and its scroll position.
//
// Keyboard: like a combobox (aria-activedescendant). Focus stays in the
// search; the arrows move the active item through the visible list (rows,
// page snippets, group headers; not the rows of collapsed groups), Enter
// opens or toggles it. Backspace or Alt+← in the reader goes back to the
// search and its active item.

interface Results {
  query: string;
  /** Undefined when the search failed. */
  list: SearchResult[] | undefined;
}

/** Where in a manual: a PDF page or a Markdown heading (see `ChunkText`). */
interface At {
  anchor: string;
  label: string;
}

/** A manual's start. */
const TOP: At = { anchor: "", label: "" };

export interface Reading {
  manual: Manual;
  at: At;
}

interface DocsProps {
  /** The window is shown on this tab: loads the list, focuses the search. */
  active: boolean;
  /** Title of the NIS screen, for "Pro tuto obrazovku". */
  screen: string;
  /** The user's role's audiences, best first: their manuals come first. */
  audiences: string[];
  search: RefObject<HTMLInputElement | null>;
}

export function Docs({ active, screen, audiences, search }: DocsProps) {
  const [manuals, setManuals] = useState<Manual[] | "failed">();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results>();
  const [reading, setReading] = useState<Reading>();
  const [inReader, setInReader] = useState(false);
  /** Id of the active item; none: the first search result. */
  const [activeItem, setActiveItem] = useState<string>();
  // The last query typed: answers to older ones are dropped.
  const latest = useRef("");
  // Typing searches once it pauses.
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const body = useRef<HTMLDivElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);

  // On show and on switching views: the list (again, if it failed before)
  // and focus in the search, or on the reader's back button.
  useEffect(() => {
    if (!active) {
      return;
    }
    if (!Array.isArray(manuals)) {
      void loadManuals().then((list) => setManuals(list ?? "failed"));
    }
    (inReader ? back : search).current?.focus();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs when the tab is shown or the view switches, not on every change
  }, [active, inReader]);

  // Backspace or Alt+← in the reader (not in the PDF's frame) goes back.
  useEffect(() => {
    const element = reader.current;
    function onKeyDown(event: KeyboardEvent) {
      const altLeft = event.altKey && event.key === "ArrowLeft";
      if (event.key === "Backspace" || altLeft) {
        event.preventDefault();
        setInReader(false);
      }
    }
    element?.addEventListener("keydown", onKeyDown);
    return () => element?.removeEventListener("keydown", onKeyDown);
  }, []);

  function onSearch(value: string) {
    setQuery(value);
    setActiveItem(undefined);
    latest.current = value;
    clearTimeout(searchTimer.current);
    if (value.trim() === "") {
      setResults(undefined);
      return;
    }
    // By words first, shown at once; then, when meaning may add, again
    // with it: the same list with more below (a failed second answer
    // keeps the first).
    async function search() {
      const list = await searchManuals(value, screen, audiences, false);
      if (latest.current !== value) {
        return;
      }
      setResults({ query: value, list });
      setActiveItem(undefined);
      if (list === undefined || !meaningMayAdd(value, list.length)) {
        return;
      }
      const more = await searchManuals(value, screen, audiences, true);
      if (latest.current === value && more !== undefined) {
        setResults({ query: value, list: more });
      }
    }
    searchTimer.current = setTimeout(() => void search(), SEARCH_PAUSE_MS);
  }

  function open(item: string, manual: Manual, at: At) {
    setActiveItem(item);
    setReading({ manual, at });
    setInReader(true);
  }

  const list = byAudience(Array.isArray(manuals) ? manuals : [], audiences);
  const searching = query.trim() !== "";
  const first = results?.list?.[0];
  const current =
    activeItem ?? (searching && first ? `doc-${String(first.id)}` : undefined);

  // The arrows move through the visible items, Enter clicks the active one.
  function onKeyDown(event: KeyboardEvent) {
    const items = [
      ...(body.current?.querySelectorAll<HTMLElement>("[data-item]") ?? []),
    ].filter((item) => item.checkVisibility());
    const at = items.findIndex((item) => item.id === current);
    if (event.key === "Enter") {
      event.preventDefault();
      items[at]?.click();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const next = items[clamp(at + (step ?? 0), items.length)];
    if (step !== undefined && next !== undefined) {
      event.preventDefault();
      setActiveItem(next.id);
      next.scrollIntoView({ block: "nearest" });
    }
  }

  // The search's results (the last ones while the next is pending), else
  // the manuals for the screen and by section. A list or search that got
  // no answer says so instead; one pending with nothing to show yet, that
  // it is pending.
  const pending = searching && results?.query !== query;
  const answered = pending ? undefined : results;
  const searchFailed = answered !== undefined && answered.list === undefined;
  const nothingYet = pending && results?.list === undefined;
  let listing;
  if (manuals === "failed" || searchFailed) {
    listing = (
      <div class="empty">
        <Icon name="bang" size={32} />
        <span>{NOT_RESPONDING}</span>
      </div>
    );
  } else if (manuals === undefined || nothingYet) {
    listing = (
      <div class="empty">
        <Icon name="spinner" size={32} />
        <span>{manuals === undefined ? "Načítám návody…" : "Hledám…"}</span>
      </div>
    );
  } else if (searching) {
    listing = (
      <SearchResults
        manuals={list}
        results={results}
        current={current}
        onOpen={open}
      />
    );
  } else {
    listing = (
      <Browse manuals={list} screen={screen} current={current} onOpen={open} />
    );
  }
  return (
    <>
      <div class="pane" hidden={inReader}>
        <div class="search-box">
          <div class="search">
            <Icon name="search" size={16} />
            <input
              ref={search}
              type="search"
              placeholder="Hledat v názvech i textu návodů…"
              aria-label="Hledat v návodech"
              aria-controls="docs-list"
              aria-autocomplete="list"
              aria-activedescendant={current}
              autocomplete="off"
              value={query}
              onInput={(event) => onSearch(event.currentTarget.value)}
              onKeyDown={onKeyDown}
            />
            {query === "" ? null : (
              <button
                type="button"
                class="search__clear"
                aria-label="Vymazat hledání"
                onClick={() => {
                  onSearch("");
                  search.current?.focus();
                }}
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
          <div class="count" aria-live="polite">
            {statusLabel(manuals, searching, answered)}
          </div>
        </div>
        <div ref={body} id="docs-list" class="body docs-body">
          {listing}
        </div>
      </div>
      <div ref={reader} class="pane" hidden={!inReader}>
        {reading === undefined ? null : (
          <Reader
            reading={reading}
            back={back}
            onBack={() => setInReader(false)}
          />
        )}
      </div>
    </>
  );
}

/** How long typing pauses before the search goes out. */
const SEARCH_PAUSE_MS = 120;

/** The index within [0, length), at the nearer end when outside. */
function clamp(index: number, length: number): number {
  return Math.min(Math.max(index, 0), length - 1);
}

type Open = (item: string, manual: Manual, at: At) => void;

/** Attributes of an item the arrow keys move through. */
function item(id: string, current: string | undefined) {
  return { id, "data-item": true, "data-active": id === current };
}

/** "1 návod", "2 návody", "5 návodů". */
function plural(
  n: number,
  [one, few, many]: readonly [string, string, string],
) {
  if (n === 1) {
    return `1 ${one}`;
  }
  const isFew = n >= 2 && n <= 4;
  return `${String(n)} ${isFew ? few : many}`;
}

/** The line under the search: the list's state, or what the search found. */
function statusLabel(
  manuals: Manual[] | "failed" | undefined,
  searching: boolean,
  results: Results | undefined,
): string {
  if (manuals === undefined) {
    return "Načítám návody…";
  }
  if (manuals === "failed") {
    return "Návody se nepodařilo načíst.";
  }
  if (!searching) {
    return `${plural(manuals.length, ["návod", "návody", "návodů"])} · hledá se v názvech i v textu`;
  }
  // No answer to the query typed yet.
  if (results === undefined) {
    return "Hledám…";
  }
  if (results.list === undefined) {
    return "Hledání se nepodařilo.";
  }
  const found = results.list.reduce(
    (sum, result) => sum + result.hits.length + Number(result.titleMatch),
    0,
  );
  const docs = results.list.length;
  // "ve 2, 3, 4 návodech", "v 1, 5 návodech".
  const preposition = docs >= 2 && docs <= 4 ? "ve" : "v";
  return docs === 0
    ? "Žádný výskyt"
    : `${plural(found, ["výskyt", "výskyty", "výskytů"])} ${preposition} ${plural(docs, ["návodu", "návodech", "návodech"])}`;
}

/** "SONIS · Lékař"; an upload has neither until an admin sets them. */
function facts(manual: Manual): string {
  return [manual.section, manual.audience]
    .filter((fact) => fact !== "")
    .join(" · ");
}

interface BrowseProps {
  manuals: Manual[];
  screen: string;
  current: string | undefined;
  onOpen: Open;
}

function Browse({ manuals, screen, current, onOpen }: BrowseProps) {
  if (manuals.length === 0) {
    return null;
  }
  const here = manualsForScreen(manuals, screen);
  const groups = Map.groupBy(manuals, (manual) => facts(manual));
  return (
    <>
      <section class="docs-section">
        <h3>
          Pro tuto obrazovku · <b>{screen}</b>
        </h3>
        {here.length === 0 ? (
          <p class="hint">K této obrazovce zatím nemáme návod.</p>
        ) : (
          <div class="card">
            {here.map((manual) => (
              <Row
                key={manual.id}
                {...item(`doc-here-${String(manual.id)}`, current)}
                manual={manual}
                query=""
                onOpen={onOpen}
                at={TOP}
              />
            ))}
          </div>
        )}
      </section>
      <section class="docs-section">
        <h3>Všechny návody · {manuals.length}</h3>
        {[...groups].map(([group, members], index) => (
          <details key={group}>
            <summary {...item(`doc-group-${String(index)}`, current)}>
              <Icon name="chevron" size={16} />
              {group}
              <span class="summary__count">{members.length}</span>
            </summary>
            <div class="rows">
              {members.map((manual) => (
                <Row
                  key={manual.id}
                  {...item(`doc-all-${String(manual.id)}`, current)}
                  manual={manual}
                  query=""
                  onOpen={onOpen}
                  at={TOP}
                />
              ))}
            </div>
          </details>
        ))}
      </section>
      <MissingHint />
    </>
  );
}

interface SearchResultsProps {
  manuals: Manual[];
  results: Results | undefined;
  current: string | undefined;
  onOpen: Open;
}

function SearchResults({
  manuals,
  results,
  current,
  onOpen,
}: SearchResultsProps) {
  if (results?.list === undefined) {
    return null;
  }
  // A hit on a manual added since the list loaded is left out.
  const byId = new Map(manuals.map((manual) => [manual.id, manual]));
  const found = results.list.flatMap((result) => {
    const manual = byId.get(result.id);
    return manual === undefined ? [] : [{ result, manual }];
  });
  if (found.length === 0) {
    return (
      <div class="empty">
        <Icon name="search" size={32} />
        <span>Pro „{results.query.trim()}“ jsme nic nenašli.</span>
        <MissingHint />
      </div>
    );
  }
  return (
    <div class="hits">
      {found.map(({ result, manual }) => {
        const id = `doc-${String(manual.id)}`;
        return (
          <div key={result.id} class="card">
            {/* The title opens the start of a title match, else the first hit. */}
            <Row
              {...item(id, current)}
              manual={manual}
              query={results.query}
              onOpen={onOpen}
              at={result.titleMatch ? TOP : (result.hits[0] ?? TOP)}
            />
            {result.hits.map((hit, index) => (
              <button
                key={`${hit.anchor} ${hit.snippet}`}
                {...item(`${id}-${String(index)}`, current)}
                type="button"
                class="snippet"
                onClick={(event) => onOpen(event.currentTarget.id, manual, hit)}
              >
                {hit.label !== "" && (
                  <span class="snippet__label" title={hit.label}>
                    {hit.label}
                  </span>
                )}
                <span>
                  <Marked text={hit.snippet} query={results.query} />
                </span>
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function MissingHint() {
  return (
    <p class="hint">
      Chybí návod?{" "}
      <button type="button" class="link" onClick={() => show("report")}>
        Napište to IT
      </button>{" "}
      přes Nahlásit problém.
    </p>
  );
}

interface RowProps extends ReturnType<typeof item> {
  manual: Manual;
  /** Highlighted in the title. */
  query: string;
  onOpen: Open;
  /** Where the row opens it. */
  at: At;
}

function Row({ manual, query, onOpen, at, ...attributes }: RowProps) {
  return (
    <button
      {...attributes}
      type="button"
      class="row"
      onClick={() => onOpen(attributes.id, manual, at)}
    >
      <Icon name="file" size={16} />
      <span class="row__title">
        <Marked text={manual.title} query={query} />
        <small>{facts(manual)}</small>
      </span>
      <span class="row__meta">
        {manual.pages === null ? "" : `${String(manual.pages)} str.`}
      </span>
    </button>
  );
}

interface MarkedProps {
  text: string;
  query: string;
}

/** The text with each occurrence of the query marked, ignoring diacritics. */
function Marked({ text, query }: MarkedProps) {
  const needle = fold(query.trim());
  if (needle === "") {
    return text;
  }
  const folded = fold(text);
  const parts = [];
  let from = 0;
  for (
    let at = folded.indexOf(needle);
    at !== -1;
    at = folded.indexOf(needle, from)
  ) {
    parts.push(
      text.slice(from, at),
      <mark key={at}>{text.slice(at, at + needle.length)}</mark>,
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return parts;
}

interface ReaderProps {
  reading: Reading;
  back: RefObject<HTMLButtonElement | null>;
  /** Shown on the back button; without it, an icon "Zpět na seznam". */
  backLabel?: string;
  onBack: () => void;
}

// A PDF in the browser's own viewer in a frame, opened at the page (its
// anchor is the viewer's fragment; it has the page navigation and its own
// search); a Markdown manual as the HTML the server rendered, at the
// heading of the anchor, its section marked. Also the report tab's reader
// of a suggestion's manuals (Hint.tsx).
export function Reader({
  reading: { manual, at },
  back,
  backLabel,
  onBack,
}: ReaderProps) {
  const file = `${SERVER_URL}/api/manuals/${String(manual.id)}/file`;
  const src = at.anchor === "" ? file : `${file}#${at.anchor}`;
  return (
    <>
      <div class="reader-head">
        {backLabel === undefined ? (
          <button
            ref={back}
            type="button"
            class="btn btn--ghost btn--icon"
            aria-label="Zpět na seznam"
            title="Zpět na seznam (Backspace)"
            onClick={onBack}
          >
            <Icon name="back" size={16} />
          </button>
        ) : (
          <button
            ref={back}
            type="button"
            class="btn btn--ghost"
            onClick={onBack}
          >
            <Icon name="back" size={16} />
            {backLabel}
          </button>
        )}
        <div class="reader-head__title">
          <b title={manual.title}>{manual.title}</b>
          <small>
            {[
              facts(manual),
              manual.format === "pdf"
                ? `PDF, ${String(manual.pages ?? 0)} str.`
                : "",
              at.label,
            ]
              .filter((part) => part !== "")
              .join(" · ")}
          </small>
        </div>
        {manual.format === "pdf" && (
          <a
            class="btn btn--ghost btn--icon"
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Otevřít PDF v novém okně"
            title="Otevřít PDF v novém okně"
          >
            <Icon name="external" size={16} />
          </a>
        )}
      </div>
      {manual.format === "pdf" && (
        // oxlint-disable-next-line react/iframe-missing-sandbox -- a sandboxed frame blocks the browser's PDF viewer
        <iframe key={src} class="reader-pdf" src={src} title={manual.title} />
      )}
      {manual.format === "markdown" && (
        <Markdown id={manual.id} anchor={at.anchor} />
      )}
      {manual.format === null && (
        <ReaderNote text="Tento návod zatím nemá soubor." />
      )}
    </>
  );
}

function ReaderNote({ text }: { text: string }) {
  return (
    <div class="body">
      <div class="empty">
        <Icon name="file" size={32} />
        <span>{text}</span>
        <MissingHint />
      </div>
    </div>
  );
}

// A Markdown manual's HTML, fetched when it opens, scrolled to the
// heading of `anchor` (its id), whose section (up to the next heading of
// its level or higher) is marked. The server rendered it and escaped any
// HTML in the Markdown, so it is safe to insert; its links open in a new
// tab.
function Markdown({ id, anchor }: { id: number; anchor: string }) {
  /** Undefined: loading; null: it failed. */
  const [html, setHtml] = useState<string | null>();
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setHtml(undefined);
    void loadManualHtml(id).then((loaded) => setHtml(loaded ?? null));
  }, [id]);
  useEffect(() => {
    const element = body.current;
    if (element === null) {
      return;
    }
    const heading =
      anchor === "" ? null : element.querySelector(`#${CSS.escape(anchor)}`);
    for (const marked of element.querySelectorAll(".cited")) {
      marked.classList.remove("cited");
    }
    heading?.classList.add("cited");
    // "H2" <= "H3": a heading of the same level or higher ends the section.
    const level = heading?.tagName ?? "";
    for (
      let part = heading?.nextElementSibling ?? null;
      part !== null;
      part = part.nextElementSibling
    ) {
      if (/^H[1-6]$/.test(part.tagName) && part.tagName <= level) {
        break;
      }
      part.classList.add("cited");
    }
    element.scrollTo({
      top:
        heading === null
          ? 0
          : element.scrollTop +
            heading.getBoundingClientRect().top -
            element.getBoundingClientRect().top -
            8,
    });
  }, [html, anchor]);
  if (html === null) {
    return <ReaderNote text="Návod se nepodařilo načíst, zkuste to znovu." />;
  }
  return (
    <div
      ref={body}
      class="body reader-md"
      // oxlint-disable-next-line react/no-danger -- the server's sanitized rendering (src/server/documents.ts)
      dangerouslySetInnerHTML={{ __html: html ?? "" }}
    />
  );
}

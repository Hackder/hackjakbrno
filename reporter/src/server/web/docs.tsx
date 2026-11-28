import { raw } from "hono/html";
import type { SearchResult } from "../../shared/manuals.ts";
import type { Account, DocumentInfo } from "../state.ts";
import { Badge } from "./components/badge.tsx";
import { Button, FilePicker, TextField } from "./components/form.tsx";
import { Icon, type IconKind } from "./components/icon.tsx";
import {
  EmptyState,
  List,
  ListHeading,
  ListRow,
  PageHeader,
  Panel,
  PanelFooter,
} from "./components/panel.tsx";
import { Confirm, Dialog } from "./components/popover.tsx";
import { LivePage } from "./layout.tsx";
import { busy } from "./post.ts";
import type { FormState, Uploaded } from "./session.ts";

// The manuals (/docs) and one manual (/docs/:id): everyone signed in reads
// them, admins upload, edit, replace and delete (ADMIN_ROUTES in ./auth).
// The same manuals as the extension's Návody tab, read through the same API
// (a PDF is framed from /api/manuals/:id/file); a Markdown manual is its
// HTML, rendered and made safe at upload (src/server/documents.ts).

const ACCEPT = ".pdf,.md,.markdown,application/pdf,text/markdown";
const UNSORTED = "Nezařazené";

function formatIcon(manual: DocumentInfo): IconKind {
  switch (manual.format) {
    case "pdf":
      return "file-pdf";
    case "markdown":
      return "file-md";
    case null:
      return "file-dashed";
    default:
      return manual.format satisfies never;
  }
}

/** "PDF, 34 str., 2,1 MB"; "Markdown, 12 kB"; "bez souboru". */
function fileLabel(manual: DocumentInfo): string {
  if (manual.format === null) {
    return "bez souboru";
  }
  const size = new Intl.NumberFormat("cs-CZ", {
    style: "unit",
    unit: (manual.size ?? 0) < 1_000_000 ? "kilobyte" : "megabyte",
    maximumFractionDigits: 1,
  }).format((manual.size ?? 0) / ((manual.size ?? 0) < 1_000_000 ? 1e3 : 1e6));
  return manual.format === "pdf"
    ? `PDF, ${String(manual.pages ?? 0)} str., ${size}`
    : `Markdown, ${size}`;
}

function DocRow({
  manual,
  hit,
}: {
  manual: DocumentInfo;
  /** What the search found, and where (opens there). */
  hit?: SearchResult["hits"][number] | undefined;
}) {
  // A PDF's page for the viewer's fragment, a heading's id for the URL's.
  let at = "";
  if (hit !== undefined && hit.anchor !== "") {
    at = manual.format === "pdf" ? `?${hit.anchor}` : `#${hit.anchor}`;
  }
  return (
    <ListRow
      href={`/docs/${String(manual.id)}${at}`}
      leading={
        <Icon
          icon={formatIcon(manual)}
          class="text-fg-3 text-xl"
          aria-hidden="true"
        />
      }
      title={<span class="font-medium">{manual.title}</span>}
      meta={
        <>
          {manual.audience !== "" && <span>{manual.audience}</span>}
          {manual.screens !== "" && <span>{manual.screens}</span>}
          <span>{fileLabel(manual)}</span>
          {hit !== undefined && <span class="text-fg-2">{hit.snippet}</span>}
        </>
      }
    />
  );
}

/** The manuals by section, or what the search found. */
function Listing({
  admin,
  manuals,
  query,
  results,
}: {
  admin: boolean;
  manuals: DocumentInfo[];
  query: string;
  results: SearchResult[] | null;
}) {
  if (results !== null) {
    const byId = new Map(manuals.map((manual) => [manual.id, manual]));
    return results.length === 0 ? (
      <EmptyState icon="magnifying-glass" title="Nic nenalezeno">
        {`„${query}“ není v názvu ani v textu žádného návodu.`}
      </EmptyState>
    ) : (
      <List>
        {results.flatMap((result) => {
          const manual = byId.get(result.id);
          return manual === undefined
            ? []
            : [<DocRow key={manual.id} manual={manual} hit={result.hits[0]} />];
        })}
      </List>
    );
  }
  if (manuals.length === 0) {
    return (
      <EmptyState icon="book-open-text" title="Žádné návody">
        {admin ? "Nahrajte první výše." : "Zatím je nikdo nenahrál."}
      </EmptyState>
    );
  }
  const groups = Map.groupBy(manuals, (manual) =>
    manual.section === "" ? UNSORTED : manual.section,
  );
  return (
    <List>
      {[...groups].flatMap(([section, members]) => [
        <ListHeading key={section}>
          {section}
          <Badge variant="neutral">{members.length}</Badge>
        </ListHeading>,
        ...members.map((manual) => <DocRow key={manual.id} manual={manual} />),
      ])}
    </List>
  );
}

export function DocsPage({
  sessionId,
  account,
  admin,
  manuals,
  query,
  results,
  uploaded,
}: {
  sessionId: string;
  account: Account | null;
  admin: boolean;
  manuals: DocumentInfo[];
  query: string;
  /** The search's, when there is a query. */
  results: SearchResult[] | null;
  uploaded: Uploaded | undefined;
}) {
  const uploading = busy("upload-docs");
  return (
    <LivePage account={account} nav="docs">
      <PageHeader title="Návody">
        <search class="w-full sm:w-72">
          <form action="/docs" method="get">
            <TextField
              label="Hledat"
              name="q"
              value={query}
              placeholder="Název nebo text návodu"
            />
          </form>
        </search>
      </PageHeader>
      {admin && (
        <form
          enctype="multipart/form-data"
          data-on:submit={uploading.submit("/actions/documents/upload")}
          class="mb-6"
        >
          <input type="hidden" name="sessionid" value={sessionId} />
          <FilePicker
            id={`upload-${String(uploaded?.at ?? 0)}`}
            name="files"
            label="Nahrát návody"
            hint="PDF nebo Markdown (.md), nejvýš 20 MB. Přetáhněte sem nebo vyberte."
            accept={ACCEPT}
            multiple
            zone
            busy={uploading}
          />
          {uploaded !== undefined && (
            <output class="mt-2 flex flex-col gap-1 text-xs">
              {uploaded.added > 0 && (
                <p class="text-ok flex items-center gap-1">
                  <Icon icon="check-circle" aria-hidden="true" />
                  {`Nahráno: ${String(uploaded.added)}`}
                </p>
              )}
              {uploaded.errors.map((error) => (
                <p key={error} class="text-danger flex items-center gap-1">
                  <Icon icon="warning-circle" aria-hidden="true" />
                  {error}
                </p>
              ))}
            </output>
          )}
        </form>
      )}
      <Listing
        admin={admin}
        manuals={manuals}
        query={query}
        results={results}
      />
    </LivePage>
  );
}

export function DocPage({
  sessionId,
  account,
  admin,
  manual,
  page,
  form,
  fileError,
}: {
  sessionId: string;
  /** A PDF's page to open (`page=N`, a chunk's anchor). */
  page: string | undefined;
  account: Account | null;
  admin: boolean;
  /** Null: deleted while shown; the tab goes back to the list. */
  manual: (DocumentInfo & { html: string | null }) | null;
  form: FormState | undefined;
  fileError: string | undefined;
}) {
  if (manual === null) {
    return (
      <LivePage account={account} nav="docs">
        <div hidden data-init="window.location.replace('/docs')" />
      </LivePage>
    );
  }
  const id = String(manual.id);
  const file = `/api/manuals/${id}/file`;
  const saving = busy("save-doc", id);
  const replacing = busy("replace-doc", id);
  const deleting = busy("delete-doc", id);
  const errors = form?.kind === "invalid" ? form.errors : {};
  return (
    <LivePage account={account} nav="docs">
      <a
        href="/docs"
        class="text-fg-2 hover:text-fg mb-3 inline-flex items-center gap-1 text-xs"
      >
        <Icon icon="arrow-left" aria-hidden="true" />
        Návody
      </a>
      <PageHeader
        title={manual.title}
        description={[
          manual.section === "" ? UNSORTED : manual.section,
          manual.audience,
          manual.screens,
          fileLabel(manual),
        ]
          .filter((part) => part !== "")
          .join(" · ")}
      >
        <div class="flex flex-wrap items-center gap-2">
          {manual.format !== null && (
            <Button
              label="Otevřít soubor"
              variant="ghost"
              icon="arrow-square-out"
              href={file}
            />
          )}
          {admin && (
            <>
              <Button
                label="Upravit"
                variant="secondary"
                icon="pencil-simple"
                popover={{ id: "doc-edit" }}
              />
              <form
                enctype="multipart/form-data"
                data-on:submit={replacing.submit(
                  `/actions/documents/replace?id=${id}`,
                )}
              >
                <input type="hidden" name="sessionid" value={sessionId} />
                <FilePicker
                  id={`replace-${String(manual.updatedAt.epochMilliseconds)}`}
                  name="file"
                  label={
                    manual.format === null ? "Nahrát soubor" : "Nahradit soubor"
                  }
                  accept={ACCEPT}
                  busy={replacing}
                />
              </form>
              <Confirm
                id="doc-delete"
                label="Smazat"
                variant="ghost-danger"
                title={`Smazat návod ${manual.title}?`}
                description="Zmizí z portálu i z rozšíření, i se souborem."
                confirmLabel="Smazat"
                busy={deleting}
                action={deleting.post("/actions/documents/delete", [
                  ["id", id],
                ])}
              />
            </>
          )}
        </div>
      </PageHeader>
      {fileError !== undefined && (
        <p
          class="text-danger mb-3 flex items-center gap-1 text-xs"
          role="alert"
        >
          <Icon icon="warning-circle" aria-hidden="true" />
          {fileError}
        </p>
      )}
      {admin && (
        <Dialog id="doc-edit" title="Upravit návod">
          <form
            data-on:submit={saving.submit(`/actions/documents/update?id=${id}`)}
          >
            <input type="hidden" name="sessionid" value={sessionId} />
            <div class="flex flex-col gap-4 px-5 py-4">
              <TextField
                label="Název"
                name="title"
                required
                value={manual.title}
                error={errors.title}
              />
              <TextField
                label="Sekce"
                name="section"
                value={manual.section}
                error={errors.section}
              />
              <TextField
                label="Určeno pro"
                name="audience"
                value={manual.audience}
                placeholder="Obecné, Lékař, Sestra…"
                error={errors.audience}
              />
              <TextField
                label="Obrazovky NIS"
                name="screens"
                value={manual.screens}
                hint="Kde v Chameleonu návod nabídnout, např. Objednávání, Chemoterapie."
                error={errors.screens}
              />
            </div>
            <PanelFooter>
              {form?.kind === "saved" && (
                <output class="text-ok flex items-center gap-1 text-xs">
                  <Icon
                    icon="check-circle"
                    class="text-sm"
                    aria-hidden="true"
                  />
                  Uloženo
                </output>
              )}
              <Button
                submit
                label="Uložit"
                variant="primary"
                busy={saving}
                class="ml-auto"
              />
            </PanelFooter>
          </form>
        </Dialog>
      )}
      {manual.format === "markdown" && manual.html !== null && (
        <Panel class="px-5 py-6 sm:px-8">
          <article class="markdown">{raw(manual.html)}</article>
        </Panel>
      )}
      {manual.format === "pdf" && (
        <Panel class="overflow-hidden">
          {/* oxlint-disable-next-line react/iframe-missing-sandbox -- a sandboxed frame blocks the browser's PDF viewer */}
          <iframe
            src={page === undefined ? file : `${file}#${page}`}
            title={manual.title}
            class="block h-[80vh] w-full"
          />
        </Panel>
      )}
      {manual.format === null && (
        <EmptyState icon="file-dashed" title="Bez souboru">
          {admin
            ? "Nahrajte PDF nebo Markdown."
            : "Soubor zatím nikdo nenahrál."}
        </EmptyState>
      )}
    </LivePage>
  );
}

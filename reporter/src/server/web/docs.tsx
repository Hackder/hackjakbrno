import { createHash } from "node:crypto";
import { raw } from "hono/html";
import type { PropsWithChildren } from "hono/jsx";
import type { SearchResult } from "../../shared/manuals.ts";
import type { Account, DocumentInfo, DocumentMeta } from "../state.ts";
import { Badge } from "./components/badge.tsx";
import {
  Button,
  FilePicker,
  FormOutcome,
  TextField,
} from "./components/form.tsx";
import { Icon, type IconKind } from "./components/icon.tsx";
import {
  EmptyState,
  PageHeader,
  Panel,
  PanelFooter,
} from "./components/panel.tsx";
import { Confirm } from "./components/popover.tsx";
import { Tree, TreeBranch, TreeLeaf } from "./components/tree.tsx";
import { LivePage } from "./layout.tsx";
import { busy, post } from "./post.ts";
import type { Expanded, FormState, Uploaded } from "./session.ts";

// The manuals (/docs) and one manual (/docs/:id): everyone signed in reads
// them, admins upload, edit, replace and delete (ADMIN_ROUTES in ./auth).
// The same manuals as the extension's Návody tab, read through the same API
// (a PDF is framed from /api/manuals/:id/file); a Markdown manual is its
// HTML, rendered and made safe at upload (src/server/documents.ts).

const ACCEPT = ".pdf,.md,.markdown,application/pdf,text/markdown";
const UNSORTED = "Nezařazené";

/** A level of the tree: one of a manual's facts and its value. */
type Step = [field: "section" | "audience" | "screens", value: string];

/** The facts that place a manual in the tree. */
export type Place = Pick<DocumentMeta, "section" | "audience" | "screens">;

/**
 * Where a manual sits in the tree: its section (none: Nezařazené), its
 * audience, then each of its screens (a manual for two is under both); an
 * empty level is skipped. The CSV list categorises by section and audience.
 */
function manualPaths(manual: Place): Step[][] {
  const head: Step[] = [["section", manual.section]];
  if (manual.audience !== "") {
    head.push(["audience", manual.audience]);
  }
  const screens = manual.screens
    .split(",")
    .map((screen) => screen.trim())
    .filter((screen) => screen !== "");
  return screens.length === 0
    ? [head]
    : screens.map((screen) => [...head, ["screens", screen]]);
}

/** A branch's key in the tab's `expanded`: its path. */
function branchKey(path: Step[]): string {
  return JSON.stringify(path);
}

/** `expanded` with every branch a manual is in opened. */
export function openedFor(
  expanded: Expanded | undefined,
  manual: Place,
): Expanded {
  const keys = manualPaths(manual).flatMap((path) =>
    path.map((_, depth) => branchKey(path.slice(0, depth + 1))),
  );
  return { ...expanded, ...Object.fromEntries(keys.map((key) => [key, true])) };
}

interface Branch {
  path: Step[];
  branches: Map<string, Branch>;
  /** The manuals right in it. */
  manuals: DocumentInfo[];
  /** Every manual under it, for its count. */
  ids: Set<number>;
}

function branch(path: Step[]): Branch {
  return { path, branches: new Map(), manuals: [], ids: new Set() };
}

/** The manuals as a tree of their paths, Nezařazené first. */
function growTree(manuals: DocumentInfo[]): Branch {
  const unsorted: Step[] = [["section", ""]];
  const root = branch([]);
  root.branches.set(branchKey(unsorted), branch(unsorted));
  for (const manual of manuals) {
    for (const path of manualPaths(manual)) {
      let at = root;
      for (const depth of path.keys()) {
        const sub = path.slice(0, depth + 1);
        const key = branchKey(sub);
        const next = at.branches.get(key) ?? branch(sub);
        at.branches.set(key, next);
        next.ids.add(manual.id);
        at = next;
      }
      at.manuals.push(manual);
    }
  }
  if (root.branches.get(branchKey(unsorted))?.ids.size === 0) {
    root.branches.delete(branchKey(unsorted));
  }
  return root;
}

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

/** "SONIS › Lékař › Chemoterapie"; Nezařazené without a section. */
function placeLabel(manual: Place): string {
  return [
    manual.section === "" ? UNSORTED : manual.section,
    manual.audience,
    manual.screens,
  ]
    .filter((part) => part !== "")
    .join(" › ");
}

/** A search hit's link: a PDF's page for its viewer, a heading's id. */
function hitHref(manual: DocumentInfo, anchor: string): string {
  const page = `/docs/${String(manual.id)}`;
  if (anchor === "") {
    return page;
  }
  return manual.format === "pdf" ? `${page}?${anchor}` : `${page}#${anchor}`;
}

/**
 * Where a manual's file stands in the search, quiet; nothing for a manual
 * without one ("bez souboru" says it). The page is live, so it changes as
 * the indexing goes on.
 */
function IndexingBadge({ manual }: { manual: DocumentInfo }) {
  const { indexing } = manual;
  if (indexing === null) {
    return null;
  }
  switch (indexing.state) {
    case "pending":
      return (
        <Badge
          variant="outline"
          icon="hourglass"
          title="Návod se ukládá do vyhledávání"
        >
          Indexuje se
        </Badge>
      );
    case "indexed":
      return (
        <Badge
          variant="outline"
          icon="check-circle"
          title="Návod je ve vyhledávání"
        >
          Ve vyhledávání
        </Badge>
      );
    case "failed":
      return (
        <Badge
          variant="danger"
          icon="warning-circle"
          title={`Do vyhledávání se nedostal, zkusí se znovu: ${indexing.reason}`}
        >
          Chyba indexování
        </Badge>
      );
    default:
      return indexing satisfies never;
  }
}

/** A manual's format as an icon; `class` sizes it. */
function FileIcon({
  manual,
  class: size,
}: {
  manual: DocumentInfo;
  class: string;
}) {
  return (
    <Icon
      icon={formatIcon(manual)}
      class={`text-fg-3 ${size}`}
      aria-hidden="true"
    />
  );
}

/**
 * A manual's facts as a card of fields with Uložit (admins); `children`
 * are more buttons in its footer.
 */
function DocEditor({
  sessionId,
  manual,
  form,
  children,
}: PropsWithChildren<{
  sessionId: string;
  manual: DocumentInfo;
  form: FormState | undefined;
}>) {
  const id = String(manual.id);
  const saving = busy("save-doc", id);
  const errors = form?.kind === "invalid" ? form.errors : {};
  return (
    <form data-on:submit={saving.submit(`/actions/documents/update?id=${id}`)}>
      <input type="hidden" name="sessionid" value={sessionId} />
      <Panel>
        <div class="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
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
            placeholder={UNSORTED}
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
            placeholder="Objednávání, Chemoterapie"
            error={errors.screens}
          />
        </div>
        <PanelFooter>
          <FormOutcome state={form} />
          <span class="ml-auto flex items-center gap-2">
            {children}
            <Button save label="Uložit" variant="primary" busy={saving} />
          </span>
        </PanelFooter>
      </Panel>
    </form>
  );
}

/** What an upload added and refused, under its control. */
function UploadOutcome({ uploaded }: { uploaded: Uploaded }) {
  return (
    <output class="mt-2 flex flex-col gap-1 text-xs">
      {uploaded.added > 0 && (
        <p class="text-ok flex items-center gap-1">
          <Icon icon="check-circle" aria-hidden="true" />
          {`Nahráno: ${String(uploaded.added)}. Zkontrolujte zařazení níže.`}
        </p>
      )}
      {uploaded.errors.map((error) => (
        <p key={error} class="text-danger flex items-center gap-1">
          <Icon icon="warning-circle" aria-hidden="true" />
          {error}
        </p>
      ))}
    </output>
  );
}

/** What the page's tree needs besides the manuals. */
interface TreeView {
  sessionId: string;
  admin: boolean;
  expanded: Expanded;
  /**
   * The search's results by manual, while there is a query: then its
   * branches are open unless closed during this search (`searchExpanded`).
   */
  found: Map<number, SearchResult> | null;
  searchExpanded: Expanded;
  /** Manuals whose facts are open in the tree. */
  editing: number[];
  forms: Partial<Record<string, FormState>>;
  /** Keys the upload inputs, which a finished upload empties. */
  uploadedAt: number;
}

/**
 * A branch and what is under it: its branches first, then its manuals.
 * Admins upload into it (its row's button, or files dropped on it): the
 * new manual gets the branch's facts.
 */
function BranchView({
  at,
  sole,
  view,
}: {
  at: Branch;
  /** All there is in its parent: then open too unless the tab closed it. */
  sole: boolean;
  view: TreeView;
}) {
  const key = branchKey(at.path);
  const openByDefault = at.path.length === 1 || sole;
  const open =
    view.found === null
      ? (view.expanded[key] ?? openByDefault)
      : (view.searchExpanded[key] ?? true);
  const only = at.branches.size === 1 && at.manuals.length === 0;
  const [, value] = at.path.at(-1) ?? ["section", ""];
  const label = value === "" ? UNSORTED : value;
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 12);
  const uploading = busy("upload-docs", key);
  return (
    <TreeBranch
      label={label}
      count={at.ids.size}
      open={open}
      toggle={post("/actions/documents/toggle", [
        ["node", key],
        ["open", open ? "0" : "1"],
      ])}
      dropFiles={view.admin}
      actions={
        view.admin ? (
          <form
            enctype="multipart/form-data"
            data-on:submit={uploading.submit("/actions/documents/upload")}
          >
            <input type="hidden" name="sessionid" value={view.sessionId} />
            {at.path.map(([field, fieldValue]) => (
              <input
                key={field}
                type="hidden"
                name={field}
                value={fieldValue}
              />
            ))}
            <FilePicker
              id={`upload-${hash}-${String(view.uploadedAt)}`}
              name="files"
              label={`Nahrát do ${label}`}
              accept={ACCEPT}
              multiple
              look="icon"
              busy={uploading}
            />
          </form>
        ) : undefined
      }
    >
      {[...at.branches.values()].map((sub) => (
        <BranchView
          key={branchKey(sub.path)}
          at={sub}
          sole={only}
          view={view}
        />
      ))}
      {at.manuals.map((manual) => {
        const id = String(manual.id);
        const done = busy("done-doc", id);
        const result = view.found?.get(manual.id);
        // Found in its text only: where, its first place.
        const hit = result?.titleMatch === false ? result.hits[0] : undefined;
        return (
          <TreeLeaf
            key={id}
            href={`/docs/${id}`}
            leading={<FileIcon manual={manual} class="text-base" />}
            title={manual.title}
            marked={result !== undefined}
            meta={
              <>
                {view.admin && <IndexingBadge manual={manual} />}
                <span>{fileLabel(manual)}</span>
              </>
            }
          >
            {hit !== undefined && (
              <a
                href={hitHref(manual, hit.anchor)}
                class="text-fg-2 hover:text-fg text-2xs -mt-1 mb-1 ml-8 block truncate pr-1.5"
              >
                {[hit.label, hit.snippet]
                  .filter((part) => part !== "")
                  .join(" · ")}
              </a>
            )}
            {view.admin && view.editing.includes(manual.id) && (
              <div class="mt-1 mb-3 ml-8">
                <DocEditor
                  sessionId={view.sessionId}
                  manual={manual}
                  form={view.forms[id]}
                >
                  <Button
                    label="Hotovo"
                    variant="ghost"
                    busy={done}
                    click={done.post("/actions/documents/done", [["id", id]])}
                  />
                </DocEditor>
              </div>
            )}
          </TreeLeaf>
        );
      })}
    </TreeBranch>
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
  expanded,
  searchExpanded,
  editing,
  forms,
}: {
  sessionId: string;
  account: Account | null;
  admin: boolean;
  manuals: DocumentInfo[];
  query: string;
  /** The search's, when there is a query. */
  results: SearchResult[] | null;
  uploaded: Uploaded | undefined;
  expanded: Expanded;
  searchExpanded: Expanded;
  editing: number[];
  forms: Partial<Record<string, FormState>>;
}) {
  const uploading = busy("upload-docs");
  const found =
    results === null
      ? null
      : new Map(results.map((result) => [result.id, result]));
  // While searching: the tree of what it found, and of the manuals whose
  // facts are open (just uploaded, maybe into a branch it shows).
  const tree = growTree(
    found === null
      ? manuals
      : manuals.filter(
          (manual) => found.has(manual.id) || editing.includes(manual.id),
        ),
  );
  return (
    <LivePage account={account} nav="docs">
      <PageHeader title="Návody">
        {/* Live: what is typed (debounced) is this tab's query, in its URL
            too; the morph leaves the field alone, so typing is never undone. */}
        <search class="w-full sm:w-72" data-ignore-morph>
          <form
            data-on:submit={`history.replaceState(null, '', el.q.value.trim() === '' ? '/docs' : '/docs?q=' + encodeURIComponent(el.q.value.trim())); @post('/actions/documents/search', { contentType: 'form' })`}
            {...{ "data-on:input__debounce.250ms": "el.requestSubmit()" }}
          >
            <input type="hidden" name="sessionid" value={sessionId} />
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
            hint="PDF nebo Markdown (.md), nejvýš 20 MB. Do skupiny nahrajete ikonou u ní nebo přetažením na ni."
            accept={ACCEPT}
            multiple
            look="zone"
            busy={uploading}
          />
          {uploaded !== undefined && <UploadOutcome uploaded={uploaded} />}
        </form>
      )}
      {found === null && manuals.length === 0 && (
        <EmptyState icon="book-open-text" title="Žádné návody">
          {admin ? "Nahrajte první výše." : "Zatím je nikdo nenahrál."}
        </EmptyState>
      )}
      {found !== null && tree.branches.size === 0 && (
        <EmptyState icon="magnifying-glass" title="Nic nenalezeno">
          {`„${query}“ není v názvu ani v textu žádného návodu.`}
        </EmptyState>
      )}
      {tree.branches.size > 0 && (
        <Tree>
          {[...tree.branches.values()].map((at) => (
            <BranchView
              key={branchKey(at.path)}
              at={at}
              sole={false}
              view={{
                sessionId,
                admin,
                expanded,
                found,
                searchExpanded,
                editing,
                forms,
                uploadedAt: uploaded?.at ?? 0,
              }}
            />
          ))}
        </Tree>
      )}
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
  const replacing = busy("replace-doc", id);
  const deleting = busy("delete-doc", id);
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
        description={`${placeLabel(manual)} · ${fileLabel(manual)}`}
      >
        <div class="flex flex-wrap items-center gap-2">
          {manual.format !== null && (
            <Button
              label="Otevřít soubor"
              variant="ghost"
              icon="arrow-square-out"
              href={file}
              external
            />
          )}
          {admin && (
            <>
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
        <div class="mb-4">
          <DocEditor sessionId={sessionId} manual={manual} form={form} />
        </div>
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

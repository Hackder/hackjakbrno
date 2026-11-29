# Reporter: conventions

Bug reporting for the MOÚ NIS. A Chrome extension records an rrweb session
replay on the hospital system and sends it with the user's message to our
server; the server files each report as a ticket in ALVAO
Service Desk (the hospital's helpdesk), and IT staff (ONIS) read the reports
in a server-rendered portal (login, live report list, report detail with
the replay). Follow the root
`AGENTS.md` first.

## Run

- `fnm exec --using=26.13.0 pnpm --filter @hack/reporter dev`: pushes the
  schema, then runs the server on http://127.0.0.1:5190 (`tsx watch`; source
  and `static/` changes restart it and hot-reload open tabs), Tailwind and
  the extension in watch mode.
- The first start writes `.env` with every variable of `src/server/env.ts`
  commented out: only port, host, database, `NODE_ENV`, the login hash and
  `TRUST_PROXY_HOPS`. Everything else is a setting in Nastavení (below). Without `AUTH_PASSWORD_HASH` the portal is open (everyone
  acts as admin); `pnpm auth:hash` prints the line that sets the password
  of the built-in account `admin`, which then adds users in Nastavení.
- `pnpm start`: production (schema push, minified CSS, no watch).
- Dictation's Whisper engine (off by default; Nastavení → Diktování turns
  each engine on or off) needs whisper.cpp's `whisper-server` at the URL
  set there (default `http://127.0.0.1:8178/inference`); everything else,
  the Google engine included, works without it. Once (`data/` is gitignored):
  ```
  brew install whisper.cpp ffmpeg
  curl -L -o data/ggml-large-v3-turbo-q5_0.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
  curl -L -o data/ggml-silero-v6.2.0.bin https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin
  ```
  Then, next to `dev`:
  `whisper-server -m data/ggml-large-v3-turbo-q5_0.bin --vad -vm data/ggml-silero-v6.2.0.bin --convert --port 8178`.
  `--vad` skips silence (otherwise Whisper makes up text for it);
  `--convert` turns the browser's webm/opus into WAV with ffmpeg.
- Search (similar reports, the manuals' search) needs
  nothing by default (Data flow → Search). Its optional IRIS backend (Nastavení →
  Vyhledávání → InterSystems IRIS; the connection is the section InterSystems
  IRIS, system `iris`, which Úložiště's IRIS option uses too) needs IRIS with the
  model inside: `reporter/iris/start.sh` (Docker). The first run builds the
  image (`reporter-iris`, ~10 min, 6.7 GB on disk: IRIS Community 2026.3,
  CPU torch, sentence-transformers and the model
  `paraphrase-multilingual-MiniLM-L12-v2`, all baked in), later runs reuse
  it; the container `reporter-iris` answers on http://127.0.0.1:52790
  (`_SYSTEM` / `SYS`, the image's defaults, unexpired at build; the
  setting's defaults). Its data (the index, files in `Storage.Object`) lives
  in the Docker volume `reporter-iris` (durable %SYS, `/durable/iris`), so a
  new container keeps it; stop it with `docker stop`, as `docker rm -f`
  kills IRIS and loses its latest writes. Each report is stored in
  `Similarity.Report` (`iris/setup.sql`) as its error signature (the latest
  console error and failed request, normalised), its description and its
  errors, the last two embedded apart; one query ranks the others: the same
  signature first ("stejná chyba"), then the closer of words-to-words and
  errors-to-errors, plus 0.05 for the same screen, from 0.6
  (`src/server/search/iris.ts`). After `setup.sql` changes, re-run
  `start.sh`: it replaces the container when the image changed, and each
  start creates what `setup.sql` defines and the volume lacks (new tables;
  a changed table needs a new volume). On a new volume the index is empty
  while SQLite still says indexed, so run `UPDATE reports SET
  similarity_indexed = 0` on the reporter's database (it prints this); the
  next retry pass re-indexes everything. Until then indexing and the panel
  fail with one quiet warning line each ("not found").
  IRIS takes ~0.5 GB idle and ~0.85 GB more per process that has embedded
  (the web gateway keeps at most two, `iris/Dockerfile`).

## Database

`src/server/schema.ts` is pushed to `data/reporter.db` (`pnpm db:push`) on
every `dev`/`start`; there are no migrations and no backwards
compatibility. `tsx watch` does not re-push, so restart `dev` after
editing `schema.ts`.

The database is in WAL mode (db.ts sets it on open; the server opens it
before anything writes), so it is three files: `reporter.db`, `-wal` and
`-shm`. Delete all three together (a stale `-wal` next to a new database
corrupts it), and copy it only with the server stopped or by
`VACUUM INTO`.

The push must never lose teammates' data, so:

- `db:push` (src/server/db-push.ts) runs `drizzle-kit push` without
  `--force` and without a terminal: safe changes apply, and anything that
  would drop or empty a table, drop a column or needs an answer (a rename)
  makes it fail with nothing changed. `--force` is gone because drizzle-kit
  0.31 empties a table (`DELETE FROM`) to add a NOT NULL column it thinks
  has no default, and `--force` did that silently on server start (it hit
  `reports.search_indexed`).
- Schema changes are add-only: new tables, and new columns that are
  nullable or NOT NULL with a default. To rename or drop, write it in
  `storage-migrate.ts` (runs before the push) or agree on a wipe.
- Never a falsy literal default (`.default(0)`, `.default(false)`,
  `.default("")`): drizzle-kit's `!column.default` takes it for no default.
  Use `zero` from schema.ts for numbers and booleans, `` sql`''` `` for text.
- If the push fails on your own database and the data does not matter:
  `rm -rf data/reporter.db data/reporter.db-wal data/reporter.db-shm data/objects && pnpm db:push && pnpm seed`.

## Demo data

`seed/scenarios.json` lists the demo reports: personas, problems (the
Chameleon faults to switch on in its `/admin` and the clicks that hit them)
and scenarios (a problem, a persona, the report's text, its day and time).
A browser agent runs them with `seed/RUNNER.md` in a Chrome that has the
extension, so each is a real report with a real replay. Then:

- `pnpm seed:export` writes each report whose text is a scenario's to
  `seed/baseline/<scenario>.json.gz`: the report as the extension sent it
  (the contract) and when it arrived; a later report of a scenario wins,
  other reports are listed and skipped. It reads the replay and images only
  through `state.ts`'s readers.
- `pnpm seed` saves the baseline into an empty database (it refuses
  another) through `saveReport`, as the scenario's persona, at its
  `daysAgo` and `time` counted back from today, oldest first, the replay's
  timestamps moved along; it waits for the triage, the ALVAO tickets and
  the search indexing (IRIS when chosen; what fails is retried by the
  server's retry pass, except the triage). Stop the server first, so
  tickets are not filed twice. To start over:
  `rm -rf data/reporter.db data/reporter.db-wal data/reporter.db-shm data/objects && curl -X POST localhost:5191/admin-api/reset-db && pnpm db:push && pnpm seed` (this also drops the
  settings and portal users; the fake ALVAO's tickets go with the
  reports).
- A reporter for a test (another port or database) must not file into
  the demo's ALVAO on 5191: its tickets would link to the portal on 5190
  with its own report ids. Run a scratch ALVAO
  (`ALVAO_PORT=5291 ALVAO_DB=<file> node ../alvao/src/main.ts`) and set
  its settings before it starts: `INSERT OR REPLACE INTO settings VALUES
  ('alvao.url', '"http://127.0.0.1:5291/AlvaoRestApi/v1"'), ('alvao.webUrl',
  '"http://127.0.0.1:5291"'), ('alvao.portalUrl', '"http://127.0.0.1:<its port>"')`.

## Object storage

The replays and images are objects (`src/server/storage.ts`), not
database blobs: `put`/`get`/`delete` by key, in a local folder (default
`objects/` next to the database file, `data/objects`), an S3-compatible
bucket (Nastavení → Úložiště: path-style requests signed with SigV4, so
AWS, MinIO and Ceph; no SDK) or InterSystems IRIS (`Storage.Object`, on
the connection of Nastavení → InterSystems IRIS). The database holds only the keys
(`reports.replay_key`, `report_attachments.object_key`):
`reports/<uuid>/replay.json.gz` and `reports/<uuid>/attachments/<n>-<name>`
(the name in ASCII). A fresh uuid, not the report's id: `saveReport` puts
the objects first and then inserts the rows in one transaction, so a row
never points at nothing; a failed put fails the report like a database
error, and a failed insert deletes the objects it put (best effort; one
left behind is an unused orphan). The keys are the same paths in the folder
and the bucket (after the prefix), so switching is a copy first (`aws s3
sync data/objects s3://<bucket>/<prefix>`), then the setting; switching
moves nothing by itself. The portal still serves both through its own
routes (behind the gate); a missing object shows "Záznam není k
dispozici" in the player and a "Příloha není k dispozici" tile, and ALVAO
and IRIS then get no events or skip the image (logged).

Upgrading a database from the blob columns (`events_gzip`, `data`):
`pnpm db:push` (so `dev` and `start`) runs `pnpm storage:migrate` first,
which moves every blob into the configured store, fills the key columns,
makes them NOT NULL and drops the blob columns itself, so the push only
adds whatever else is new (e.g. `title`). It is a no-op on a database
without the blob columns, and safe to re-run (also after a run that
stopped half-way). To move into S3 rather than the folder, set the storage
in Nastavení first (the old server still runs), or migrate to the folder
and copy as above. Never run `drizzle-kit push` by hand on an old
database: it drops the blobs. (Left to the push, adding NOT NULL to the
key columns makes drizzle-kit empty the tables, and dropping a column
where one is added makes it ask whether that is a rename, which fails
without a terminal.)

## Manuals

Admins manage the manuals in the portal's Návody (upload by button or drop,
several at once; edit the facts; replace the file; delete), everyone signed
in reads them there as a tree derived from the facts (section, then
audience, then each screen; empty levels skipped, no section: Nezařazené;
`web/docs.tsx`). Uploading into a branch (its icon, or a drop on it) gives
the new manual the branch's facts and opens its form there; which branches
are open is the tab's view state. Typing in its search (live, the tab's
query) filters the tree to what `searchManuals` finds, all of it open and
the found manuals marked, a text hit's place and snippet under them;
clearing it brings back the tab's own branches. The extension's Návody tab shows the same through
`/api/manuals*`. A manual is a `documents` row; its file (PDF or Markdown,
20 MB at most; `format` is the extension point for more) is an object in
the store (`documents/<uuid>/<name>`, a new key per upload). At upload
(`documents.ts`) the file is checked by extension and content, a Markdown
file is rendered to HTML once (micromark + GFM: raw HTML escaped, links in a
new tab, images as links, `==text==` as <mark>, headings with `md-<slug>`
ids), and the text is cut into chunks of at most 600 characters
(`document_chunks`): a PDF by page (running header/footer and page numbers
dropped), Markdown by heading, then by paragraph. A chunk's anchor
(`page=N`, the heading's id, or "") is stable while the file is not
replaced: document id + anchor is the reference to store. Search
(`searchManuals(query, screen?, audiences?)` in `manuals.ts`: the chunks
from the search module, kind `document_chunk`; titles containing the
query first, then by the best chunk's score, +0.1 for the screen's
manuals, +0.05 for the user's role's audiences) and
`documentsForScreen(screen)` are the boundary. The role is read off the
NIS page with the user (`src/extension/core/nis.ts`, plain code for the
mock, rewritten for the real NIS at deployment); its `ROLE_AUDIENCES` maps
it to audiences ("Určeno pro"), which
the extension's list puts first (`byAudience`) and the search and the hint
boost. The indexer
(`indexDocumentsLogged` in `state.ts`, after every change and in the retry
pass) reads `documentChunks(id?)` (each chunk with its manual's facts) and
the change feed: `documentsToIndex()` / `markDocumentIndexed`
(the `indexed` flag, reset by every change; the built-in backend's, since
IRIS holds no chunks yet) and `documentDeletionsToIndex()`
/ `clearDocumentDeletions` (tombstones). A new database gets the CSV list
once, at server start, when the table is empty; the bundled PDF and the demo
manuals (`manuals/demo/index.json`: file, section, audience, screens, by CSV
number) fill their CSV entries, not new ones.

## Stack

Node 26 · Hono on `@hono/node-server` · Hono JSX rendered on the server ·
Datastar with Rocket (vendored, `static/datastar-rocket-1.0.5.js`) · Drizzle
with libSQL · Tailwind v4 CLI · Temporal. `tsx` because Node's type
stripping does not do JSX.

## Data flow

```
extension --POST /api/report--> api.ts --saveReport--> state.ts --> SQLite
              (201 { id })                       |  | notify
                                                 |  | then, not awaited:
                                                 v
  a. triage/classify.ts --model--> state.ts --> SQLite (suggestion)
  b. after a, or after 3 s if a is slower:
     state.ts --createTicket (alvao.tsx, priority if any)--> ALVAO
              <--ticketId-- (stored)
  c. suggestion after the ticket: state.ts --pushPriority (GET, PATCH)--> ALVAO
  d. state.ts --index (search/)--> built-in index (SQLite) or IRIS
  (each step stores its result and notifies; the retry pass redoes b, c, d)
portal report detail --similarReports--> state.ts --search (search/)--> built-in or IRIS
extension/portal manual search --searchManuals--> manuals.ts --searchDocumentChunks--> state.ts --> built-in
portal tab <--SSE /updates (whole page, morphed)-- updates.ts
portal report detail --alvaoTicketPriority--> state.ts --ticketPriority (GET)--> ALVAO

extension --POST /api/transcribe (one part)--> api.ts --transcribe.ts--> whisper-server
          <--{ text }-- (the audio is forwarded, never stored)
extension --GET /api/config (report opens)--> api.ts: the allowed dictation
          engines (settings), kept in extension storage as the fallback

extension --POST /api/metrics--> api.ts --saveMetrics--> metric_events
```

- Models (Nastavení → Modely, system `model`): two optional models, each
  a choice of protocol led by "Nepoužívat": the language model (LLM,
  "OpenAI-kompatibilní": Chat Completions, local Ollama by default) and
  the decision model ("System One": TypeSafe's cloud or a local vLLM's
  `/v1/systemone`, off by default; the key only for TypeSafe; its default
  model name is `jev-latest`). One adapter per protocol: `classify.ts`
  (`llmEndpoint`, `chatCompletion`, `classifyWith`) and
  `triage/system-one.ts` (`classifySystemOne`). The tasks are their own
  section (Úlohy modelů, system `tasks`; `savedEndpoint()` gives both as
  one `ModelSettings`): each task picks its model in its own group, with
  its prompt and its "Otestovat" there: priority (LLM | decision model
  | off, `classifyPriority`), title (LLM | off) and hint (open | sent |
  off: only the LLM writes it, so the hint's one choice is also its
  on/off; `/api/config` says "off" without an LLM). A task that is off or
  whose model is "Nepoužívat" is not done, as if the model were down: the
  priority stays with ONIS, no title, no hint.
- Triage (`error-categorization.md`): every report gets a priority
  suggestion from the model the priority task is set to. `saveReport`
  starts it once the report is stored and does not await it (status
  `pending` → `done` | `unavailable`; a report is never lost or delayed by
  the model, D9). `classify.ts` takes the model settings as an argument
  (`savedEndpoint()` in `state.ts`) and never imports
  `state.ts`, so the two do not form an import cycle. The grace wait is
  in the priority group, each model's timeout with its connection. The model sees only the text and the technical context
  from the recording (`triage/context.ts`), never the identity (D11). Its
  first token's logprobs over the digits 1-4 give a distribution
  (`triage/classify.ts`), asked `VARIANTS` times with the few-shot examples
  (`triage/examples.ts`, chat turns, not in the editable prompt) in another
  order, averaged and temperature-scaled per model id
  (`triage/calibration.ts`); a cost matrix turns it into the suggestion
  (`triage/decision.ts`). With the decision model chosen
  (`triage/system-one.ts`, `POST <url>/systemone`, one Score question
  built from its own editable prompt, `prompts/priority-decision.md`:
  the instructions, then one `## <level>` section per level with its
  description and `- ` examples; the model judges each level alone, so
  no rule lists) its probabilities are calibrated, so one call and
  straight to the decision step. The probabilities are shown on the report detail
  only (internal, D7) and logged. The suggestion becomes the ALVAO
  ticket's priority (`alvao.tsx` maps the levels); ONIS sets the final
  priority in ALVAO only (the portal is ALVAO's companion, not a tracker).
  The report detail shows the ticket's priority beside the suggestion,
  read from ALVAO (`alvaoTicketPriority` in `state.ts`: one read per
  ticket per 30 s, so live re-renders do not call ALVAO; the page waits
  300 ms at most and re-renders when the answer comes; "ALVAO nedostupné"
  when it fails). Reading it back for the eval is not built.
  `pnpm test` runs the unit tests (`node --test` through tsx, for JSX); `pnpm eval:triage
  <tickets.csv> [--split dev|test|all] [--base-url] [--model]
  [--api-key-env VAR] [--variants K] [--temperature T] [--fit]` scores the
  same code (the saved model unless overridden) against ONIS's priorities;
  `--fit` fits the temperature on dev and compares on test
  (`triage/eval-format-example.csv` shows the format only;
  `triage/devset.csv` is synthetic, for tuning until real tickets come).

- Search (`src/server/search/`): one interface (`kinds.ts`: `Backend` with
  `index(kind, id, fields)`, `remove(kind, {id} | {group})`,
  `search(kind, {like: id} | {fields}, {limit})`, `catchUp()`), two
  backends, chosen in Nastavení → Vyhledávání (`search.backend`):
  built in (`builtin.ts`, default) or InterSystems IRIS (`iris.ts`, on the
  connection of Nastavení → InterSystems IRIS, system `iris`; reports
  only: `IRIS_KINDS` in `search.ts`; other kinds stay built in). A kind
  (`KINDS`) is its text fields plus optional `exact` (equal: first,
  "stejná chyba"), `boost` (equal: +0.05), `group` (removed together) and
  its `minScore`: `report` (description and errors; signature; screen;
  0.6) and `document_chunk` (text; its manual; 0.5). The report's fields
  are `reportKeys` (`search/keys.ts`, with `normalise` and
  `errorSignature`). Both backends rank alike: the same `exact` first,
  then the closest text field, plus the boost, from `minScore`.
  Built in: tables `search_items`, FTS5 `search_texts` (unicode61,
  diacritics folded), `search_vectors` (F32_BLOB + libSQL vector index)
  and `search_model`, made on first use (not Drizzle's:
  `drizzle.config.ts` filters `search_*` and `libsql_*` out, or the push
  would drop them). Candidates from the same `exact`, FTS5 (bm25) and the
  vector index; a field's score is the better of the embeddings' cosine
  and the word sets' cosine (words cut to 5 letters; for typed text the
  share of its words found). Vectors only with an embeddings URL set
  (OpenAI-compatible `/embeddings`, e.g. Ollama's `/v1`): `catchUp`
  embeds the texts without one, after indexing and in the retry pass,
  so ingest never waits; another model drops them all and re-embeds.
  After the insert `saveReport` indexes the report (not awaited), in the
  chosen backend: flag `searchIndexed` (built in) or `similarityIndexed`
  (IRIS), retried by the same pass as ALVAO. The report detail asks for
  the 5 nearest (IRIS: by stored vectors, no model call). A failing
  backend (IRIS not answering within its timeout): no panel, one
  `console.warn` line. Saving the section runs a pass. To rebuild the
  built-in index: drop the `search_*` tables and `UPDATE reports SET
  search_indexed = 0, documents SET indexed = 0`.

- Passive metrics: `src/shared/metrics.ts` is the contract (a generic event
  any source fills as far as it can, plus the batch's context); one row
  per event with the context copied on, plain columns for SQL/Grafana.
  `saveMetrics` does not notify; `/metrics` shows the state at load.

- Settings: every operational setting (the models, the tasks'
  prompts, the triage timings, the ALVAO connection, the tickets' fields,
  the dictation engines and Whisper's URL, the object storage, the IRIS connection, the
  search backend) is declared once in `src/server/settings.ts` (`SYSTEMS`:
  system → group → field: kind, Czech label and hint, default; kinds toggle,
  choice, text, url, secret, prose, number, duration). A group may be led
  by its first field: a toggle, whose other fields show only while it is
  on, or a choice (exclusive options, e.g. `storage.backend`: "folder" |
  "s3" | "iris"), whose other fields each belong to one option (`option`) and show
  only while it is chosen (a field of no option, e.g. a task's prompt,
  always shows below); hidden fields are still sent and kept, and an
  unused option's stored values go only by its "Smazat uložené údaje"
  (`/actions/settings/clear-option`). An option set in another section
  (`elsewhere`, e.g. IRIS → system `iris`) has no fields; a line links there.
  Every secret is one `<SecretField>`.
  Nastavení renders one card
  and form per system (model, ALVAO, dictation), its groups under small
  subheadings (`<PanelGroup>`), from it (admin-only,
  `/actions/settings?system=`), validates with the
  schema derived from it, and stores only values that differ from the
  default (table `settings`, key `system.field`, so a field's name is unique within its system; JSON value). Read them
  with `settings()` in `state.ts`, typed by system, groups flattened (`(await settings()).alvao.retryIntervalMs`),
  at use time: cached until the next save, so a save applies without a
  restart. Modules that `state.ts` imports (`alvao.tsx`, `classify.ts`)
  get their settings as arguments. A secret is never rendered, only its
  last four characters; empty keeps it, Odebrat clears it. A new setting
  is one entry in `SYSTEMS`, nothing else. A renamed or moved field is an
  entry in `LEGACY_KEYS` (old key -> new key, optionally old value -> new
  value): read as the new key while that is not stored, written under it
  and the old key deleted by the next save of the new key's system, in
  one transaction; nothing to run after a pull. A group with `test`
  (the tasks' three) has "Otestovat" under its fields
  (`/actions/settings/test`, `model-test.ts`): it runs that task with the
  saved settings on a fixed sample report and shows the result (priority
  suggestion or text, model, latency) or the failure reason in that group
  on that tab only (view state, not stored). The language model's default prompt is
  ONIS's digit prompt (`triage/prompt.ts`); an edited one must still make
  the model answer one digit 1-4. The decision model's question keeps its
  four `## <level>` sections in order, or the test shows why not.

- `src/shared/report.ts` (`ReportInputSchema`) is the contract; `api.ts`
  validates it and exports `type Api` for the extension's `hc<Api>()`.
- `saveReport` in `state.ts` is the one place a report is ingested (add
  processing steps there; triage is one); the `Report` read model is
  derived from the schema (only `triageProbabilities` is parsed from its
  JSON column). Adding a report field = contract + `schema.ts` column of
  the same name + the view in `web/reports.tsx`.
- The events are one gzipped JSON object (Object storage above), served
  as is to the player (`GET /reports/:id/events`, `Content-Encoding: gzip`).
- Attachments: optional images (limits and types in `shared/report.ts`),
  base64 in the report's JSON, stored by `saveReport` with the report
  (`report_attachments`, an object each), served at
  `GET /reports/:id/attachments/:attachmentId` (behind the gate) and shown
  on the detail (`<Thumbnails>`). After the ticket exists they go to ALVAO
  as one log item (`pushAttachments`, `POST /tickets/{id}/log` with
  `attachments`; flag `attachmentsPushed`, retried like the priority; set at
  ingest when there are none). Setting Hlášení → Přílohy (default on, in
  `/api/config`): off, the extension offers none and the API rejects them.
  In the extension: paste, drop (overlay) or the footer's icon button, only
  inside the report form; part of the draft (`addAttachments` in
  `store.ts`, `ui/Images.tsx`).
- The server never waits on an external system: the model and ALVAO are
  background, retried updates of the stored report. After the insert,
  `saveReport` starts the triage and, once it is stored or after
  the grace time (setting, 3 s), creates the ALVAO ticket (`alvao.tsx`) and
  stores its id (`ticketId`). A suggestion there by then is the ticket's
  priority (`priorityPush` "pushed"); otherwise ALVAO's default, and when
  the report later has both a suggestion and a ticket (after either one,
  and in the retry pass), `pushSuggestion` sets the ticket's priority to
  the suggestion (`PATCH /tickets/{id}`), unless the ticket's priority is
  neither the default nor ours: someone changed it in ALVAO, which wins
  (`priorityPush` "leftToOnis", logged, not retried). When ALVAO fails the
  error is logged and the report waits for a retry pass: at server start
  and every retry interval (setting, 5 min; a save of the ALVAO
  settings runs a pass at once), tickets then pushes, oldest first; a
  failure is logged and the pass goes on. Each report without a ticket
  backs off on its own (`ticketAttempts`, `ticketAttemptAtMs`: every pass,
  then 1, 3, 7… intervals, at most an hour; a save of the ALVAO settings
  clears it). Filing is idempotent: the attempt is counted before the POST,
  the ticket carries the report's reference (its replay key's UUID), and
  a later attempt first looks for it (`GET /tickets?$filter=contains(
  descriptionHtml,'…')`), so a call that timed out after ALVAO created the
  ticket never files a second (temporary; BACKLOG.md has the proper
  version). After sending, the extension asks `GET /api/report/:id/ticket`,
  which waits (setting Čekání rozšíření na číslo tiketu, 8 s) for the ticket
  and answers its tag ("T71SD"), or null once an attempt failed or the wait
  ran out; the confirmation then shows our report number.
  The ALVAO defaults point at the fake ALVAO (`pnpm --filter @hack/alvao
  dev`); with its web URL set, the report detail links to the ticket.

## Server layout

```
src/shared/report.ts     the report contract (zod), shared with the extension
src/shared/std.ts        Result and jsonParse
src/server/main.ts       process start: .env, devices, serve, shutdown
src/server/env.ts        the only process.env reader (bootstrap only); generates .env
src/server/settings.ts   every setting's definition (Nastavení is built from it)
src/server/api.ts        the extension's API (CORS for chrome-extension://)
src/server/triage/       priority suggestion: context.ts (from the rrweb
                         events), prompt.ts (ONIS's prompt), classify.ts
                         (the LLM adapter: Chat Completions + logprobs;
                         picks the priority's model), system-one.ts (the
                         decision model's adapter: calibrated
                         probabilities, no calibrate()), examples.ts,
                         calibration.ts (ensemble + temperature),
                         decision.ts (cost matrix), eval.ts
                         (`pnpm eval:triage`), devset.csv, triage.test.ts
src/server/state.ts      shared state's only writer and its reads: reports
                         (and their triage, started there), metrics, the
                         settings, users
src/server/alvao.tsx     ALVAO REST client: requester (NIS login, else the default), the ticket
                         (description, link to the replay), the priority update
src/server/transcribe.ts dictation: audio to whisper-server, text back
src/server/search/       search (Data flow): kinds.ts the contract,
                         search.ts picks the backend, builtin.ts (libSQL
                         FTS5 + vectors, embeddings client), iris.ts (IRIS
                         over the Atelier query API), keys.ts what a report
                         is compared by
iris/                    the IRIS image: Dockerfile, setup.sql (the table,
                         the model's config), start.sh
src/server/seed.ts       demo data: `seed:export` and `seed` (Demo data)
src/server/documents.ts  a manual's upload read: format (extension and
                         content), chunks, Markdown -> safe HTML, title;
                         the manuals a new database starts with
src/server/manuals.ts    the manuals' boundary: list, search, for a screen
                         (Manuals below); src/shared/manuals.ts their contract
src/server/db.ts, schema.ts   libSQL + Drizzle; the tables
src/server/storage.ts    the object store (folder or S3) and the keys;
                         storage-migrate.ts moves old blobs into it
src/server/datastar.tsx  signal parsing and SSE helpers
src/server/compress.ts   brotli/gzip middleware; per-stream SSE compression
src/server/assets.ts     content-hashed static URLs and Cache-Control
src/server/dev-mode.tsx  dev overlay and hot reload (development only)
src/server/auth/         device sessions, login limiter, scrypt password
src/server/web/web.tsx   createApp: headers, API, gate, routes, actions
src/server/web/reports.tsx  report list and report detail pages
src/server/web/metrics.tsx  the "Provoz" page: last hour per instance
src/server/web/docs.tsx  the "Návody" pages: manuals and one manual
src/server/web/replay.tsx   markup of <report-replay> (static/replay.js,
                         a Rocket component over vendored rrweb's Replayer)
src/server/web/          layout, updates stream, view sessions, busy
                         controls, connection slip, login, settings
static/script.js         custom Datastar plugins
src/input.css            design tokens (light only) -> static/styles.css
```

Rules: a page is one function of state; only `state.ts` changes shared
state; actions are `POST /actions/*` answering 204, the change arrives over
the tab's `/updates` stream (busy spinners end there too, `web/busy.ts`). A
page that throws while rendering is logged and the stream keeps the last
good page. The password gate denies by default (`PUBLIC_ROUTES` in
`web/auth.tsx`) and answers 403 on `ADMIN_ROUTES` to anyone but an admin
(roles viewer/admin, users in `state.ts`; a device belongs to a user); the API is mounted before it, since the extension has no
portal login. Pages are built only from the shared components in `web/components/`
(`<Icon>`; buttons and fields in `form.tsx`, tags in `badge.tsx`, shares as bars (a model's
probabilities) in `shares.tsx`, page
headers, sections, panels and their groups, lists and empty states in `panel.tsx`,
confirmations, menus and dialogs in `popover.tsx`); a repeated piece of
markup becomes one. In development `/components` shows them all. No
string `style`. UI text is Czech. A form
posts its fields with `busy(...).submit` (`data-on:submit`, a hidden
`sessionid` field); `readSignals` reads them as signals.

## Extension

Chrome MV3 extension built with WXT (`wxt.config.ts`, auto-imports off: import
`defineContentScript` etc. from `wxt/utils/...`, `browser` from `wxt/browser`).
Source in `src/extension/`, own `tsconfig.json` (the type-aware linter uses a
file's nearest one; `bundler` resolution for wxt/browser's types). Output in
`dist/extension/`.

```
core/config.ts      the one config: NIS origins, server URL (match patterns
                    derive from both), UI tag, recorder buffer bounds
core/store.ts       report state machine and its actions; the draft is
                    assembled in startReport() (auto-attached data: page,
                    recording) and submit(). minimize() (title bar,
                    Esc, the dock entry) keeps the draft, the held
                    recording and a dictation; discard() (×, Zrušit;
                    App.tsx asks first when there is text or > 5 s) drops
                    them; a sent report releases the recording
core/transport.ts   collects the recorder's buffer, sends the report,
                    forwards the recorder's metrics to the background
core/http-source.ts the HTTP metric source: wraps fetch/XHR, one event per
                    request, `name` grouped ("GET /api/patients/:id");
                    another source is one more file of its shape
core/messages.ts    zod schemas of both channels: window.postMessage
                    (recorder <-> UI script), runtime messages by `kind`
                    (UI script -> background)
core/fonts.ts       registers the bundled Fira Sans on the page
core/dictation.ts   the dictation engines behind the form's switch (Listener,
                    Take, Engine, ENGINES); the settings allow each (GET
                    /api/config when the report opens; the switch shows
                    with both, the button with at least one, a stored
                    choice of a disallowed engine falls back to the
                    allowed one); text goes into the report as it
                    is recognised, until "Hotovo". dictation-whisper.ts
                    records parts cut at pauses (20 s at most) and has the
                    server transcribe each in order; dictation-google.ts is
                    Chrome's Web Speech API (Google's servers), restarted
                    when Chrome ends it. Both use the NIS page's microphone
                    permission. It keeps running while the window is
                    minimized (the dock entry shows it live); closing the
                    report drops it
ui/                 Preact only: reads the store, calls its actions.
                    Window.tsx is Chameleon's window frame (tabs, drag,
                    resize, minimize, maximize, close, Esc; top-left
                    anchored, only the user moves or resizes it, no transitions), App.tsx
                    the two dock entries, the tabs, F1 and the report tab,
                    Docs.tsx the Návody tab (stays mounted while hidden, so
                    it keeps its state), Dictation.tsx the dictation under
                    the text box, useStoreState.ts, icons.tsx, styles.css
entrypoints/recorder.content.ts    MAIN world, document_start: rrweb +
                    console plugin, rolling buffer of two segments, held
                    while a report is open (pre-roll + everything after,
                    bounded by HELD_MAX_MS, see config.ts); HTTP
                    metric events go to the replay (`network` custom
                    events) and, with the page's context, to a metrics
                    buffer posted out every 10 s
entrypoints/reporter.content.tsx   isolated world: the UI in a shadow root
entrypoints/background.ts          one `switch` over message kinds; calls
                    the server through hc<Api>
```

- Adding a report field: the contract (`src/shared/report.ts`), then either
  the form (user-edited; also its initial value in `store.ts`) or `startReport()` in
  `store.ts` (collected automatically).
- A new background request: a variant in `RuntimeMessageSchema`, a case in
  `background.ts`.
- The UI copies Chameleon (`mockups/01-paticka-menu.html`): a button in the
  footer of its left menu, the form in its window frame above it.
- NIS pages are `NIS_ORIGINS` (add the real NIS there). Match patterns
  cover every port of a host (`chrome.scripting` refuses ports), so both
  content scripts return early unless `isNisPage()`; the portal never gets
  the button or recorder.
- Dev declares the content scripts in the manifest too (hooks in
  `wxt.config.ts`). WXT dev would register them from the background only
  once its websocket to the dev server (:3000) answers: never retried, and a
  hot reload drops `persistAcrossSessions`, so after a Chrome restart or
  update, or a dev server started after Chrome, the NIS page got no
  scripts and no error. A changed content script now reloads the extension.
- A shadow root cannot declare `@font-face`, so `fonts.ts` adds the faces
  (OFL, `public/fonts/`) to `document.fonts` under our own family name.
- Bundles are ASCII-only (`charset: "ascii"` in `wxt.config.ts`): Chrome
  rejects content scripts with some raw characters rrweb ships.

Run: `pnpm dev` (or `pnpm dev:extension`) builds `dist/extension/chrome-mv3-dev`
and rebuilds on change. Load it once in Chrome: `chrome://extensions` →
Developer mode → Load unpacked → that folder; WXT then reloads the extension
on change (then reload the NIS tab). After restarting `dev`, reload the
extension once (Alt+R or its card), so it connects to the new dev server.
Production build: `pnpm exec wxt build` → `dist/extension/chrome-mv3`.

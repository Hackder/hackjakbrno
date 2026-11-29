# Chytré hlášení chyb (Hack jak Brno 2026, challenge 08)

## What it is

A Chrome extension that lives inside the hospital information system (NIS
Chameleon at Masarykův onkologický ústav). One click on "Nahlásit problém"
sends a report to IT. The report carries a session replay (an rrweb DOM
recording of the seconds before the click), console errors, failed requests
and context: user, role, department, patient, module and NIS version. Our
server files the report as a ticket in the ALVAO helpdesk over its REST API.
It finds the same and similar earlier reports, suggests a priority with a
model and writes a short title. When the report window opens, it
shows a hint with a link into the right manual, when the user can fix the
problem alone. A second tab, "Návody", shows the manuals for the current
screen and searches all of them.

![IT portal: one report with its replay, errors and the hint the user saw](docs/img/portal-report-detail.png)

## The mentor's minimum goal

From `materials/mentor-brief.md`:

| Point                                     | How we meet it                                                                                                                                                                   | Where                                                                                                                                         |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. The user describes the problem briefly | A report window in the NIS footer: a text box, optional dictation, optional pasted images. The text may be empty.                                                                | `reporter/src/extension/ui/App.tsx`, `reporter/src/extension/core/dictation.ts`, `reporter/src/extension/ui/Images.tsx`                       |
| 2. The system adds context                | User, role, department, patient, screen and NIS version are read from the page. The replay, console errors and failed requests come from a recorder. Time is set by the server.  | `reporter/src/extension/core/nis.ts`, `reporter/src/extension/core/store.ts`, `reporter/src/extension/entrypoints/recorder.content.ts`        |
| 3. A ticket for ALVAO by its REST API     | The server files every report as a ticket, with priority, title, context, similar reports and a link to the replay. It retries when ALVAO is down.                               | `reporter/src/server/alvao.tsx`, `reporter/src/server/state.ts`; fake ALVAO in `alvao/src/main.ts`                                            |
| 4. Advice or a link to a manual           | A language model reads a digest of the recording, the text and matching manual passages, and writes a hint with steps and cited manuals. Manuals for the user's role come first. | `reporter/src/server/hint.ts`, `reporter/src/server/triage/digest.ts`, `reporter/src/server/manuals.ts`, `reporter/src/extension/ui/Hint.tsx` |

## Key features

- **Session replay.** rrweb records the page all the time in a rolling
  buffer. A report takes the last seconds and everything until it is sent.
  IT plays it back in the portal.
- **Error capture.** Console errors and failed HTTP requests (status 0 or
  400+) are part of the recording and listed beside the player.
- **ALVAO ticket.** Filed in the background, so a report is never lost or
  delayed when ALVAO or the model is down. Filing is idempotent.
- **Same and similar reports.** Each report is indexed by its error
  signature and its text. The portal and the ticket list the closest earlier
  reports and mark "stejná chyba" (same error).
- **Priority and title.** A model suggests priority 1-4. It is either the
  language model (logprobs, calibrated) or a decision model ("System One").
  The language model writes the title. ONIS sets the final priority in ALVAO.
- **Hint with manual citation.** Every button or field name in the hint
  must appear in the recording, the text or a manual passage, or it is
  dropped.
- **Manuals search.** By words (instant) and by meaning (embeddings, when an
  embeddings URL is set). Admins upload PDF and Markdown manuals in the
  portal.
- **Dictation.** Whisper (local `whisper-server`) or Chrome's speech API.
- **IT portal.** Live report list, report detail with the replay, metrics
  ("Provoz"), manuals ("Návody") and all settings ("Nastavení").
- **Fault injection in the mock.** An admin page makes the mock NIS fail on
  demand: HTTP 500, slow or hanging requests, JS exceptions, frozen UI,
  wrong data.
- **Overnight rehearsal.** `nightly/` clicks the demo with Playwright many
  times and reports failures.
- **Optional InterSystems IRIS.** For the similar-reports vector search and
  for object storage.

## Architecture

```
 Chrome
 ┌───────────────────────────────────────┐
 │ Chameleon mock NIS  :5173 (React)     │
 │   API :5180 (Hono + SQLite)           │
 │   fault admin  /admin.html            │
 │ + extension (WXT, Preact, rrweb)      │
 └──────────────┬────────────────────────┘
                │ POST /api/report, /api/hint, /api/manuals
                v
 ┌───────────────────────────────────────┐     REST      ┌──────────────────┐
 │ reporter server + IT portal  :5190    │ ────────────> │ fake ALVAO :5191 │
 │ Hono, Datastar, Drizzle/libSQL        │               └──────────────────┘
 │ replays in data/objects (or S3/IRIS)  │
 └──────┬──────────────────────┬─────────┘
        │ optional             │ optional
        v                      v
 ┌──────────────────┐   ┌───────────────────────────────────────────┐
 │ IRIS :52790      │   │ models: OpenAI-compatible LLM (title,     │
 │ vectors, storage │   │ hint, priority), decision model (priority)│
 └──────────────────┘   └───────────────────────────────────────────┘
```

Models, ALVAO, storage, search and dictation are set in the portal under
Nastavení. The default LLM URL is a local Ollama (`http://127.0.0.1:11434/v1`).
Details: `reporter/AGENTS.md`.

## How to run

You need Node 26.13.0 and pnpm 10.34.9. The setup script installs both
(through fnm) and the dependencies:

```sh
./scripts/setup.sh
```

If your shell default is another Node, prefix commands with
`fnm exec --using=26.13.0`. Then run each in its own terminal:

```sh
pnpm --filter @hack/chameleon dev   # mock NIS: http://localhost:5173, admin /admin.html
pnpm --filter @hack/alvao dev       # fake ALVAO: http://localhost:5191
pnpm --filter @hack/reporter dev    # server + portal: http://127.0.0.1:5190, extension dev build
```

Demo data:

- Mock NIS, fresh data: `pnpm --filter @hack/chameleon db:reset`.
- Reporter, 71 recorded demo reports: stop the reporter, then
  `pnpm --filter @hack/reporter seed`. It needs an empty database. To start
  over, see "Demo data" in `reporter/AGENTS.md`.

Extension (production build):

1. `pnpm --filter @hack/reporter exec wxt build`
2. Open `chrome://extensions`, turn on Developer mode.
3. Click "Load unpacked" and pick `reporter/dist/extension/chrome-mv3`.
4. Open http://localhost:5173. The buttons are in the footer of the left
   menu.

The dev build (`reporter/dist/extension/chrome-mv3-dev`) works the same way
and rebuilds on change.

Demo browser, no clicking in `chrome://extensions`:

- `scripts/demo-chrome.sh` starts Chrome for Testing (installed by
  `agent-browser`) with its own profile in `~/.cache/hackjakbrno-demo-chrome`,
  the production build loaded and http://localhost:5173 open.
- `scripts/demo-chrome.sh reload` after each build: the browser re-reads the
  extension and refreshes the localhost tabs. It uses CDP on port 9333.

Default development credentials:

- Portal: open without a password (`pnpm --filter @hack/reporter auth:hash`
  sets one).
- Fake ALVAO REST API: HTTP Basic `reporter` / `reporter`.
- IRIS: `_SYSTEM` / `SYS`.

Models: set them in the portal under Nastavení → Modely, and pick per task
(priority, title, hint) under Úlohy modelů. Each task has "Otestovat".
Without a model, reports still save and get a ticket, only without a title,
priority suggestion or hint.

IRIS is optional: `reporter/iris/start.sh` builds and starts it in Docker
(first build is large, about 6.7 GB). Then choose it under Nastavení →
Vyhledávání or Úložiště.

## Demo script

1. **Hint for a user mistake.** Open patient Hukill Jesus from Čekárna, then
   Chemoterapie. Open the newest plan with F3-Opravit and click
   Schválit, but do not click "OK (uložit)". Pick a day, click Verifikovat,
   then OK. A "Varování" box appears. Click "Nahlásit problém". The hint
   names the missed "OK (uložit)" step and cites the chemo manual.
2. **A real fault.** On http://localhost:5173/admin.html click the scenario
   "Čekárna: změna stavu vrací 500". In Čekárna, click a state button. Write
   a short text in the report and click Odeslat. The confirmation shows the
   ALVAO ticket number.
3. **IT portal.** Open http://127.0.0.1:5190. Open the new report: replay,
   errors and failed requests, the hint the user saw, priority suggestion and
   similar reports.
4. **ALVAO.** Open http://localhost:5191 and the ticket: title, priority,
   context and a link back to the replay.

![IT portal: the report list](docs/img/portal-reports.png)
![Fake ALVAO: the ticket list](docs/img/alvao-tickets.png)
![Chameleon mock: Čekárna](docs/img/chameleon-cekarna.png)

## Repo layout

- `reporter/` - our product: the Chrome extension (`src/extension/`), the
  server and IT portal (`src/server/`), prompts, seed data, IRIS image.
- `chameleon/` - the look-alike NIS mock with the fault admin page (demo
  target only).
- `alvao/` - fake ALVAO: the part of its REST API we call, and a ticket page.
- `nightly/` - overnight Playwright rehearsal of the demo.
- `manuals/` - manual files (the official RT manual PDF and demo Markdown
  manuals).
- `materials/` - the challenge brief, the mentor's brief, NIS screenshots,
  the manual list.
- `scripts/setup.sh` - one-command setup; `tooling/` - custom lint rules.
- `CLAUDE.md`, `AGENTS.md`, `reporter/AGENTS.md` - project context and code
  rules; `BACKLOG.md`, `IDEAS.md` - planned work.

Checks:

```sh
pnpm check                              # typecheck + oxlint + oxfmt check
pnpm format:fix                         # format
pnpm --filter @hack/reporter test       # unit tests
```

## Status and limits

- We had no access to the real NIS. The extension runs against a mock built
  from screenshots. Reading user, patient and version from the page
  (`reporter/src/extension/core/nis.ts`) must be adapted to the real NIS.
- There is no test ALVAO. The tickets go to our fake ALVAO, built from the
  REST API documentation. Nastavení → ALVAO points it at a real one.
- The priority model is tuned on a synthetic set
  (`reporter/src/server/triage/devset.csv`), not on real ONIS tickets.
- No AD login. The portal has its own users.

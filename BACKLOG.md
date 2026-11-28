# Backlog

Things we plan or might do, so we don't forget them. Not commitments; the
plan changes. Move items to "Done" (or delete them) once they land.

## Core flow (planned)

- **Portal shrinks to the replay page.** With tickets in ALVAO, the
  report list may become redundant.
- **Requester from the NIS user.** Tickets are filed for the requester setting (Nastavení → Tikety);
  with context capture, look up the logged-in NIS user instead (that
  setting as the fallback).
- **Retries of external calls.** Failed ALVAO calls (ticket, priority
  update) are retried by a TEMPORARY fixed pass: everything at start and
  every retry interval (a setting, 5 minutes; `retryTickets` in
  `reporter/src/server/state.ts`). The
  proper version: exponential backoff per item with jitter; a health check
  / circuit breaker (probe ALVAO with one request, drain only when it
  answers); drain in small batches with limited concurrency; oldest first.
- **Severity by a model.** An LLM or decision model judges severity (and
  maybe assigns) between ingest (`saveReport`) and ticket creation.
  Its settings (OpenAI-compatible base URL, key, model, prompt) are edited
  in Nastavení and read with `settings()` (`reporter/src/server/state.ts`).
- **Dedup** (maybe): LLM or fingerprint (endpoint, error text, DOM path) so
  repeated reports attach to one ticket instead of creating duplicates.
- **Context capture.** Read structured context from the NIS screen and send
  it with the report: open patient (rodné číslo / name), module, open
  record (e.g. chemo plan #), ward, user. IT shouldn't retype numbers from
  the replay, and we want it for metrics.
- **Passive metrics: more sources and views.** HTTP outcomes land (see
  Done). Next maybe: more sources (WebSocket, Chameleon's error dialogs),
  each one more file shaped like `reporter/src/extension/core/http-source.ts`;
  Grafana on top of the SQLite `metric_events` table instead of growing our
  own charts; compare failure rates per NIS instance (the hospital runs two,
  `instance` is the page origin) and per screen (`page_title`).
- **Manual upload.** The Návody tab works, but its data is hard-wired:
  the list comes from `materials/navody_SONIS.csv`, the one PDF is mapped
  in code, and the page text is extracted into memory at every start
  (`reporter/src/server/manuals.ts`). Users must be able to upload PDFs
  in the portal: a `manuals` table (PDF + page texts), text extracted once
  on upload, search over it (probably SQLite FTS5), CSV only as a seed.
- **PDF reader on pdf.js** (maybe). The reader iframes the server's PDF
  into Chrome's viewer: no hit highlight, no current page, and a strict NIS
  CSP could block the frame. Researched replacement: `pdfjs-dist` viewer
  components in an extension page (`reader.html`, web-accessible) iframed
  into the window, real worker there, Preact toolbar over `postMessage`.
- **IRIS without the developer endpoint.** The similar-report client
  (`reporter/src/server/iris.ts`) sends SQL to Atelier's `/action/query`,
  a developer endpoint that needs the `%Development` privilege. For a real
  deployment replace it with a small `%CSP.REST` class and an IRIS user
  limited to SELECT/INSERT on `Similarity.Report`.

## Ideas (unplanned)

- **Repro Robot** (favourite): turn the rrweb stream into a Playwright script
  with semantic selectors, replay it on the test instance, mark the ticket
  "reproduced 2/2" with a clip; rerun after the next NIS release and comment
  "probably fixed".
- **Dialog Whisperer**: classify Chameleon's "Varovaní" dialogs as business
  rule vs crash (same dialog, see `materials/chemo_err_*.PNG`). Rule: add a
  "what to do" line + manual link; crash: file the report silently.
  Frequent rule hits roll up into a change-request ticket.
- **Lifeboat**: restore unsaved form input after a freeze/crash from what
  rrweb recorded.
- **Incident Autopilot**: on a failure spike, open a major-incident ticket
  and show a "we know, workaround: …" banner to users in that module.
- **Living tickets**: new occurrences append to the existing ticket and
  raise its priority as affected users grow.
- **Ukaž mi to**: change requests as an LLM-edited before/after of the real
  screen snapshot.
- **Workflow X-ray**: process mining on click streams (loops, detours,
  clicks per task) to find friction that never throws an error.
- **Help-demand radar**: manuals opened per screen and zero-result searches
  as UX-debt / missing-docs signals.
- **Release radar**: read the NIS version string, link error rises to
  screens that changed in the release.

## Done

- **Tickets in ALVAO.** Each saved report creates a ticket in ALVAO Service
  Desk (REST API v1.4) with the text, page, errors and a link to the
  replay; `alvao/` is a fake ALVAO for the demo.

- **Windows keep their state.** Closing the window only hides it; one
  user-set size, resizable, top-left anchored.

- **Passive metrics (HTTP).** The recorder records every fetch/XHR outcome
  (successes too; status 0 or >= 400 fails), batches them every 10 s and
  the extension posts them to `POST /api/metrics`; the server stores one
  row per event with its context (client id, instance = page origin, page,
  title, user agent, extension version) in `metric_events`. The portal's
  "Provoz" page graphs the last hour per instance: ok/failed requests and
  users with a failure, per minute.

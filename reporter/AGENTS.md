# Reporter: conventions

Bug reporting for the MOÚ NIS. A Chrome extension records an rrweb session
replay on the hospital system and sends it with the user's message to our
server; IT staff (ONIS) read the reports in a server-rendered portal. Follow
the root `AGENTS.md` first. v1 is only: receive a report, store it, show it
(login, live report list, report detail with the replay).

## Run

- `fnm exec --using=26.13.0 pnpm --filter @hack/reporter dev`: pushes the
  schema (`db:push`, non-interactive), then runs the server on
  http://127.0.0.1:5190 (`tsx watch`, restarts on source and `static/`
  changes, which hot-reloads open tabs) and Tailwind in watch mode.
- The first dev start writes `.env` with every variable from
  `src/server/env.ts` commented out. Without `AUTH_PASSWORD_HASH` the portal
  is open; `pnpm auth:hash` prints the line that puts it behind one shared
  password (restart after editing `.env`).
- `pnpm start` is the production run (schema push, minified CSS, no watch).

## Stack

Node 26 · Hono on `@hono/node-server` · Hono JSX rendered on the server ·
Datastar with Rocket (vendored, `static/datastar-rocket-1.0.5.js`) · Drizzle ORM with libSQL
(`data/reporter.db`, `drizzle-kit push`, no migrations) · Tailwind v4 CLI ·
Temporal. The server runs through `tsx` because Node's type stripping does
not do JSX. Ported from the `bun-hono-datastar` template; keep its patterns.

## Data flow

```
extension --POST /api/report--> api.ts --saveReport--> state.ts --> SQLite
                                                          | notify
portal tab <--SSE /updates (whole page, morphed)-- updates.ts
```

`src/shared/report.ts` is the contract (`ReportInputSchema`); `api.ts`
validates it and exports `type Api` for the extension's `hc<Api>()`. The
events are stored as one gzipped JSON blob and served as is to the player
(`GET /reports/:id/events`, `Content-Encoding: gzip`).

## Server layout

```
src/shared/report.ts     the report contract (zod), shared with the extension
src/shared/std.ts        Result and jsonParse
src/server/main.ts       process start: .env, devices, serve, shutdown
src/server/env.ts        the only process.env reader; generates .env
src/server/api.ts        the extension's API (CORS for chrome-extension://)
src/server/state.ts      reports: the only writer (saveReport) and the reads;
                         every change re-renders every open tab
src/server/db.ts, schema.ts   libSQL + Drizzle; reports and devices tables
src/server/datastar.tsx  signal parsing and SSE helpers
src/server/compress.ts   brotli/gzip middleware; per-stream SSE compression
src/server/assets.ts     content-hashed static URLs and Cache-Control
src/server/dev-mode.tsx  dev overlay and hot reload (development only)
src/server/auth/         device sessions, login limiter, scrypt password
src/server/auth-hash.ts  `pnpm auth:hash`
src/server/web/web.tsx   createApp: headers, API, gate, routes, actions
src/server/web/reports.tsx  the report list and report detail pages
src/server/web/          layout, updates stream, view sessions, busy
                         controls, connection slip, login, settings
static/script.js         custom Datastar plugins
static/replay.js         <report-replay>, the replay viewer: a Rocket component
                         over rrweb's Replayer (vendored, static/rrweb-2.2.2);
                         its markup is src/server/web/replay.tsx
src/input.css            design tokens (light only) -> static/styles.css
```

Rules carried over from the template: a page is one function of state;
only `state.ts` changes shared state; actions are `POST /actions/*` that
answer 204 and the change arrives over the tab's `/updates` stream; busy
spinners end over the stream (`web/busy.ts`). The password gate denies by
default: only `PUBLIC_ROUTES` in `web/auth.tsx` skip it. The API is mounted
before the gate, because the extension has no portal login. Icons only via
`<Icon>` (lint: `local/no-direct-phosphor-icons`); no string `style`
(`local/no-string-style`). UI text is Czech.

## Extension

Chrome MV3 extension built with WXT (`wxt.config.ts`, auto-imports off: import
`defineContentScript` etc. from `wxt/utils/...`, `browser` from `wxt/browser`).
Source in `src/extension/`, own `src/extension/tsconfig.json` (the type-aware
linter uses a file's nearest tsconfig.json; `bundler` resolution because
wxt/browser's types do not resolve under nodenext). Output in `dist/extension/`.

- `core/` is plain TypeScript, no UI library: `config.ts` (host matches, server
  URL, UI tag), `store.ts` (state `closed | editing | sending | sent |
  failed`, `getState`/`subscribe`, actions `open`/`close`/`setMessage`/
  `submit`; `open` takes the recording right away, so time spent typing does
  not push the problem out of the buffer, and a retry resends the same one),
  `transport.ts` (collects the recorder's events with a summary for the form,
  sends the report to the background), `messages.ts` (zod schemas of both
  message channels), `fonts.ts` (registers the bundled Fira Sans on the page).
- `ui/` is Preact only, reads the store and calls its actions. Swapping the UI
  library means rewriting `ui/` and the `render` call in `reporter.content.tsx`.
- `entrypoints/recorder.content.ts`: MAIN world, `document_start`. rrweb
  `record` + console plugin (also logs uncaught errors and rejections), fetch
  and XHR wrapped into `network` custom events; one event stream, rolling
  buffer of two segments, each starting with a full snapshot: a new one every
  `SEGMENT_MS` (10 s) or once `SEGMENT_INCREMENTAL_CHARS` (150 000) of events
  follow its snapshot, so a report covers 10-20 s. On chameleon a snapshot is
  ~180 KB raw / ~22 KB gzipped and takes 8-16 ms; a report is ~370 KB raw /
  ~45 KB gzipped, at most ~750 KB raw. Answers `collect` requests over
  `window.postMessage`.
- `entrypoints/reporter.content.tsx`: isolated world, mounts the button and
  window in a shadow root (`<hack-reporter-ui>`, blocked from recording).
  Design follows `mockups/01-paticka-menu.html`: an orange button in the empty
  footer of Chameleon's 230px left menu, the form in Chameleon's own window
  frame above it. The frame copies chameleon's `WindowFrame`/`Modal` (markup
  classes, CSS values, icons, action buttons) and its title-bar drag: the
  pointer stays in the viewport and below its grab point, the offset is a
  `translate` kept in the UI (presentational, reset on close). Plain CSS in
  `ui/styles.css`. Fira Sans (OFL, from @fontsource/fira-sans) lives in
  `public/fonts/`; a shadow root cannot declare `@font-face`, so `fonts.ts`
  adds the faces to `document.fonts` as "Hack Reporter Fira Sans".
- `entrypoints/background.ts`: validates the report (`ReportInputSchema`) and
  calls `POST /api/report` through `hc<Api>`.
- NIS pages are `NIS_ORIGINS` in `core/config.ts` (add the real NIS there).
  WXT dev registers content scripts through `chrome.scripting`, which refuses
  ports in match patterns, so the patterns cover every port of those hosts
  and both content scripts return early unless `isNisPage()`; the portal
  never gets the button or the recorder.
- Bundles are emitted ASCII-only (`charset: "ascii"` in `wxt.config.ts`):
  Chrome rejects content scripts with some raw characters rrweb ships.

Run: `pnpm dev` (or `pnpm dev:extension`) builds `dist/extension/chrome-mv3-dev`
and rebuilds on change. Load it once in your normal Chrome:
`chrome://extensions` → Developer mode → Load unpacked → that folder. WXT's dev
server (port 3000) then reloads the extension on every change; reload the NIS
tab to pick up content script changes. Production build: `pnpm exec wxt build`
→ `dist/extension/chrome-mv3`.

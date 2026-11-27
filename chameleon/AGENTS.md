# Chameleon mock: conventions

This is only a demo/test page. Its code size doesn't matter: no size-reduction
passes or line-count reports. What matters is that it works and looks like the
real system.

Look-alike of the MOÚ hospital system "Chameleon" (screenshots in
`../materials/`), the test target for the reporter extension. Follow
the root `AGENTS.md` first. Match the screenshots at 1920×~963 as closely as
possible; functionality may be shallow.

## Run

- `fnm exec --using=26.13.0 pnpm --filter @hack/chameleon dev` → app
  http://localhost:5173, fault admin http://localhost:5173/admin.html
  (API server on :5180, Vite proxies `/api` and `/admin-api`).
- `dev:server` runs `src/server/dev.ts`: it restarts the API server when
  `src/server`/`src/shared` change and also after a crash or kill. All server
  output (with stack traces of fatal errors) is appended, timestamped, to
  `data/server.log` (gitignored): `tail -f data/server.log`. Editing a server
  or shared file restarts the server for ~0.3 s; the app retries unreachable
  queries for ~3 s before showing "Server je nedostupný".
- `pnpm db:reset` (in `chameleon/`) re-creates and re-seeds
  `data/chameleon.sqlite` (faults included). Admin "Reset DB" keeps faults.
- Production: `pnpm build && pnpm start` (server serves `dist/` too;
  port via `CHAMELEON_PORT`).

## Layout

```
src/shared/            zod schemas + types shared by server and client
  api/<module>.ts      entity + request schemas of one module
  faults.ts            fault model; clock.ts dates (Temporal, Europe/Prague); std.ts jsonParse
src/server/
  main.ts env.ts http.ts   process start, the env module, error handling + rejectInvalid
  db/                  connection (select/execute/transaction), schema, seed (+ seed-data)
  routes/<module>.ts   one Hono router per module, mounted in routes/api.ts
  routes/admin.ts      /admin-api: faults, triggers, reset, SSE fault stream
  faults.ts            fault store + broadcast + HTTP fault middleware
src/client/
  api.ts               typed `api`/`adminApi` clients, `call()`, queryClient, error dialog store
  faults.tsx           SSE fault stream, useFaultedAction, useRenderFault, ScreenErrorBoundary
  shell/               layout (Shell.tsx), state (windows, patient), WindowFrame, catalogue (screens + menu), icons, PatientPicker
  kit/                 DataGrid, ActionPanel/ActionButton, Tabs, FilterButtons, MonthCalendar, Modal, Placeholder
  screens/<id>/        one folder per screen; registry.ts maps id -> Screen (all ids pre-wired)
  styles.css           tokens + shell + kit styles
  admin/               admin.html page
```

## Modules

Module ↔ files: Kompletní dokumentace / Nová událost → `documents`;
Laboratorní výsledky → `lab`; Chemoterapie, regimen picker, `chemo-plan` →
`chemo`; Objednávání → `booking`; Kartotéka, Radioterapie a požadavky,
Nová žádanka RT, Karta radioterapie → `radiotherapy`; Čekárna →
`waiting-room` (the reference implementation: `screens/cekarna/index.tsx`).
A module lives in `src/client/screens/<id>/`, `src/server/routes/<module>.ts`
and `src/shared/api/<module>.ts`. Something two screens need goes into the
kit / shell / `shared/` instead of being copied. The DB schema
(`db/schema.ts`) has tables for every module and the seed fills them.

## Windows (MDI)

Every module opens as a window inside the shell (`shell/WindowFrame.tsx`,
state in `shell/state.tsx`). New windows open maximized; all open windows
stay mounted and overlap by z-order (`state.stack`, last = active). The
title bar drags the window, double-click toggles maximize, edges/corners
resize it (min 360×200). Title-bar buttons: blue = maximize/restore,
olive = cascade all windows (restores them, stacked diagonally), purple =
decorative, red × = close. The MENU column lists windows in opening order;
the active one is highlighted, clicking one raises it. Positions live in
memory only. Drag/resize writes inline `translate`/`width`/`height` on the
`<section class="window">` while moving and commits to state on release.

Contract for screens: the screen fills the window body (`height: 100%`,
flexible widths, `min-width: 0`), which can be much smaller than the
1920×~963 screenshots when the window is restored; content wider than the
window is clipped. `active` from `useWindow()` means "front window"; F-keys
only fire there. Modals (`kit/Modal`) use the same `WindowFrame`, portaled
to `<body>` over a dimmed `.modal-backdrop` and draggable by the title bar.
For another dialog: `<div className="modal-backdrop"><WindowFrame modal
title=… className=… rect={offset} onRect={setOffset} onClose=…>`.

## Add a screen

Replace the placeholder in `screens/<id>/index.tsx`; keep the export
`export function Screen()`. Title, scope and nav icon come from
`shell/catalogue.ts` (already filled). Inside a screen:

- `useWindow()` → `{ window, active, patient }` (patient screens get the
  card's patient). `useShell()` → `openScreen(id, patientId?)`,
  `setPatient(windowId, patientId)`, `pickPatient()`, `close(windowId)`.
- `useWindowTitle("27.11.2026 na oddělení A-ONK2", "celkem 3")` adds parts to
  the title bar and the window list (`Čekárna | … | …`).
- Navigation is in-app state only; the URL never changes. Keep the DOM
  semantic and stable: real text, `<button>`s, grids as tables (the extension
  reads the title bar and records the DOM).
- Styles: `screens/<id>/<id>.css` imported from the screen, class names
  prefixed with the screen (`.cekarna__…`). Use the tokens in `styles.css`
  (`--tone-*` for button colours, `--grid-*`, `--titlebar-bg`, …); fonts are
  Fira Sans (UI) and Arial (`--font-grid`, grids).
- Icons: `icon="pencil"` uses a built-in one (`shell/icons.tsx`, for icons
  several screens share); a screen's own icon is its 24×24 path data
  (`icon="M4 4h16…"`, a constant in its folder).

Kit: `DataGrid` (sortable headers with order numbers, shift+click adds a
level, selection, Enter/double-click activates, type-to-search
"vyhledávání (n)", `rowClass` for coloured rows), `ActionPanel` +
`ActionButton` (`fkey="F3"` binds the key while the window is active; tones
blue/green/red/lavender/mint/yellow/olive/orange/state; `small`, `iconOnly`;
no `onClick` = a button the mock shows but does not implement; spacers
`action-gap`, captions `action-label`, bottom group `action-bottom`),
`FilterButtons` (orange = active), `Tabs`, `MonthCalendar`, `Modal`,
`DialogButtons` (Zrušit/OK of a dialog form), `WarningDialog`,
`PatientPicker`, `Placeholder`. Dates: `shared/clock.ts` (`displayDate`
takes ISO dates and date-times, `parseDate` reads "27.11.2026").

## Add an API endpoint

1. Schemas in `src/shared/api/<module>.ts`: `XxxSchema` + `type Xxx`.
2. Route in `src/server/routes/<module>.ts`, chained on the exported router
   (chaining keeps the RPC types): validate with
   `sValidator("query" | "json" | "param", Schema, rejectInvalid)`, read rows
   with `select(EntitySchema, sql, ...params)` (alias columns to camelCase;
   `"doctor:json"` + `staffJson("d")` for nested staff, `"flag:bool"` for
   0/1), write with `execute` (several dependent writes: inside one
   `transaction(() => …)`, so silent_save_loss drops them together), throw
   `HTTPException(404, { message: "…" })` for Czech errors, return
   `c.json({...})`.
3. Patient-scoped routes live under `/patients/:id/...` (the wrong-data
   fault swaps the id there).
4. Client: `useQuery({ queryKey: [...], queryFn: async () => call(api.patients[":id"]["lab-results"].$get({ param: { id } })) })`;
   writes via `useMutation` + `call(...)`, then
   `queryClient.invalidateQueries(...)`. Failed calls show the app's error
   dialog automatically.

## Faults

Fault kinds (admin page, stored in SQLite, pushed to tabs over one SSE
stream): server-side `http_error`, `latency`, `hang`, `silent_save_loss`
(the handler runs and answers, its writes are rolled back),
`validation_error` (422 or the fault's status, writes only),
`wrong_data` (`other_patient` | `garble`), matched by method + route glob +
optional screen (the app sends `x-chameleon-screen`); client-side
`js_exception`, `unhandled_rejection`, `ui_freeze` (per screen + action id),
`render_crash` (white screen), `render_crash_message` (app "Varování";
the module stays empty until reopened); business rule `order_cutoff` (the
chemo verify route treats every order as past its cutoff; checked with
`faultFires(kind)` in `server/faults.ts`).
Modes: `always`, `once` (auto-disables), `probability`.

Screens get them for free: every screen render goes through
`useRenderFault()`, every `ActionButton` click/F-key through
`useFaultedAction(id, …)` (its `id` is the fault's action id — keep ids
stable and descriptive, e.g. `stav-prisel`). For other interactions (row
double-click, links) wrap the handler: `const open = useFaultedAction("otevrit-zaznam", handler)`.
For a crash in one part of a screen call `useRenderFault("grid")` in that
part's component. Demo presets live in `presets` in `client/admin/main.tsx`
(listed in README.md); keep both in sync. Every fault setting lives in the
`faults` table, so admin "Reset DB" keeps it and the SSE stream updates
every tab.

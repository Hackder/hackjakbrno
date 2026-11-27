# Chytré hlášení chyb (Hack jak Brno 2026, challenge 08)

Doctors and nurses at Masarykův onkologický ústav hit bugs in the hospital
information system (NIS "Chameleon") daily but rarely report them. We build a
Chrome extension that adds a one-click "report a problem" button (with a
session replay of what the user did just before, console errors and failed
requests) and a help button with the relevant manuals. Since we have no access
to the real system, `chameleon/` is a look-alike mock of it with on-demand
fault injection.

- `chameleon/` — the NIS mock (React SPA + Hono/SQLite API, fault admin page)
- `reporter/` — the Chrome extension (WXT) and the IT portal that stores and
  replays reports
- `materials/` — screenshots of the real NIS and the SONIS manual list;
  `manuals/` — manual PDFs
- `ideas/` — hackathon challenge briefs; `CLAUDE.md` — project context

## Setup

```sh
./scripts/setup.sh
```

It installs fnm if missing (official installer, which also adds it to your
shell profile), the Node version from `.node-version`, the pnpm version from
`packageManager`, and runs `pnpm install`. Safe to rerun. Manual equivalent:

- [fnm](https://github.com/Schniz/fnm) with Node 26.13.0 (pinned in
  `.node-version`): `fnm install 26.13.0`. If your shell default is another
  version, prefix commands with `fnm exec --using=26.13.0`.
- pnpm 10.34.9 (pinned by `packageManager` in `package.json`):
  `fnm exec --using=26.13.0 corepack enable`, or
  `npm install -g pnpm@10.34.9`.

```sh
pnpm install
```

## Run the NIS mock

```sh
pnpm --filter @hack/chameleon dev
```

- App: http://localhost:5173 (Vite; proxies `/api` and `/admin-api` to the API
  server on :5180)
- Fault injection: http://localhost:5173/admin.html (500s, latency, hangs,
  JS exceptions, frozen UI, wrong data, …)
- `pnpm db:reset` in `chameleon/` re-creates and re-seeds the database.

## Run the reporter

```sh
pnpm --filter @hack/reporter dev
```

- IT portal: http://127.0.0.1:5190. The first start writes `reporter/.env`
  (all variables commented out); without a password the portal is open. To
  set one, run `pnpm auth:hash` in `reporter/`, put the printed line into
  `.env` and restart.
- The same command builds the extension into
  `reporter/dist/extension/chrome-mv3-dev` and rebuilds it on change.

Load the extension once in Chrome: `chrome://extensions` → Developer mode →
Load unpacked → `reporter/dist/extension/chrome-mv3-dev`. Then open the mock at
http://localhost:5173; the report button appears there. After changing a
content script, reload the mock's tab.

## Before pushing

```sh
pnpm check   # typecheck + oxlint + oxfmt check; `pnpm format:fix` formats
```

Code rules: root `AGENTS.md` (all projects), `chameleon/AGENTS.md`,
`reporter/AGENTS.md`, and the `sane-code` skill in
`.claude/skills/sane-code/SKILL.md` (Claude Code picks it up automatically).

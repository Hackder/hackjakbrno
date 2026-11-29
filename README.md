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
  replays reports and files each one as a ticket in ALVAO Service Desk
- `alvao/` — a fake ALVAO (the hospital's helpdesk) for the demo: the part
  of its REST API the reporter calls, and a page with the tickets
- `materials/` — the challenge brief, screenshots of the real NIS and the
  SONIS manual list; `manuals/` — manual PDFs
- `CLAUDE.md` — project context; `BACKLOG.md` — planned work and ideas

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

- App: http://localhost:5173; fault injection:
  http://localhost:5173/admin.html. Screens, demo scenarios and data reset:
  `chameleon/README.md`.

## Run the reporter

```sh
pnpm --filter @hack/reporter dev
```

- IT portal: http://127.0.0.1:5190, open without a password; setting one
  and the rest: `reporter/AGENTS.md`.
- The same command builds the extension into
  `reporter/dist/extension/chrome-mv3-dev` and rebuilds it on change.

## Run the fake ALVAO

```sh
pnpm --filter @hack/alvao dev
```

- Tickets: http://localhost:5191; REST API under `/AlvaoRestApi/v1`
  (HTTP Basic `reporter` / `reporter`). Data in `alvao/data/`.
- Empty it (ticket numbers keep counting, so no report's old ticket number
  ever names another ticket): `curl -X POST localhost:5191/admin-api/reset-db`.
  Keep only the tickets of the reporter's reports:
  `curl -X POST localhost:5191/admin-api/reset-db -d "{\"keep\":$(sqlite3 -readonly reporter/data/reporter.db 'SELECT json_group_array(ticket_id) FROM reports WHERE ticket_id IS NOT NULL')}"`.
- The reporter files every report there by default; Nastavení → ALVAO
  and Tikety in the portal point it at a real ALVAO. When ALVAO is
  down, the report is still saved, without a ticket.
- A second reporter (a test on another port or database) files into this
  ALVAO too, with links to the portal on 5190, where its report ids name
  other reports or none: give it its own ALVAO,
  `ALVAO_PORT=5291 ALVAO_DB=/path/scratch.sqlite node alvao/src/main.ts`,
  and set its `alvao.url` and `alvao.portalUrl` settings.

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

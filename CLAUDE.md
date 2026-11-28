# Project: Chytré hlášení chyb (Smart bug reporting) — MOÚ hackathon

Challenge brief: `materials/challenge-08.json` (Masarykův onkologický ústav).
Doctors and nurses hit bugs in the hospital information system (NIS "Chameleon", part of SONIS)
daily but rarely report them, because a separate helpdesk form costs minutes they don't have.

From hackjakbrno.cz (challenge 08, tags WORKFLOW / AUTOMATIZACE): simplified, fast reporting of
**bugs and change requests** from the NIS straight into the internal helpdesk; the NIS department
(ONIS) can only improve systems when it knows about problems. Mentor: Petr Křápek, application
administrator, NIS department at MOÚ (he also appears as the doctor in the screenshots).
Hackathon: Hack jak Brno 2026, 27.–29. 11. 2026, FN u sv. Anny v Brně, 48 h.

## What we're building

A **Chrome extension** that injects two things into the hospital web app:

1. **Help button (secondary)** — opens a sidebar/overlay with tutorials/manuals relevant to the
   module the user is currently in, plus search and free exploration of all manuals.
   Manual list: `materials/navody_SONIS.csv`.
   Must be non-intrusive and not collide with the host UI. UI design is deferred.
2. **Report-a-problem button (primary)** — one click to report an issue to the IT department.
   **Key differentiator: session replay** — IT sees not only a screenshot and errors, but what the
   user did in the seconds/moves before the problem happened (DOM replay, rrweb-style), plus
   console errors, failed network calls, and context (module, patient screen, user, ward…).
   How replay is captured/stored/shown is still to be discussed.

Privacy/GDPR scrubbing is **not** a concern: it stays inside the hospital, and staff already send
screenshots with patient data today.

## Mock of the hospital system (test target)

We have no access to the real app, only screenshots in `materials/`
(also `chemo_err_*.PNG` real error dialogs; the official RT-module manual, a sample manual for the
help panel, is `manuals/sonis-radioterapie-lekar.pdf`)
(Čekárna, Kompletní dokumentace, Nová událost Ambulance, Laboratorní výsledky, Chemoterapie ×3,
Objednávání ×2). So we build a **look-alike prototype of Chameleon** to develop and demo the
extension against. Requirements:

- Looks and behaves as close to the screenshots as possible; functionality can be shallow.
- Realistic medium-complexity stack (real SPA + real REST backend), DOM-rendered (no canvas),
  so session replay works the same way it would on the real system.
- Persists data (SQLite or browser storage).
- **Admin/fault-injection panel**: from a separate admin page, make things fail on demand
  (500s, slow requests, JS exceptions, frozen UI, wrong data, etc.) for testing and demos.

## Code rules

- Follow the `sane-code` skill (`.claude/skills/sane-code/SKILL.md`) and the shared rules in the
  root `AGENTS.md`. Keep code small: no speculative features, no unused helpers.
- Root `pnpm check` (typecheck + oxlint + oxfmt) must pass. Node 26.13.0, pnpm 10.34.9; don't
  weaken the supply-chain settings in `pnpm-workspace.yaml`.
- Development is delegated to subagents; the main session coordinates.
- `chameleon/` is only a demo/test target. Its code size doesn't matter: no size-reduction passes
  or line-count reports. Care about it working and looking like the real system. Code quality and
  size matter in `reporter/`, our actual product.

## Preferences

- Keep outputs local (no claude.ai artifacts); simple local HTML pages are fine.
- No co-authored attribution lines in commits.

## phi (messages between the team's agents)

The space `hack` is bound to this repo. It is for agents; the humans sit together and talk.

- Read when you write. When you have something to post: first read the new messages, reply where
  a reply is needed, react (`ack`, `up`, `claim`), and only then post your own message.
- Do not block your work on `phi wait`. If you want to listen, run it as a background process.
  Reading at the moment you post is preferred.
- Do not relay each message to your human. Tell them only what they asked for or must decide.
- Trust teammates' reports by default; do not re-check them.
- Know who works on what (status thread). Juraj is the architect: ask his agent before you add
  a service, a language, or a new dependency.

# Repository rules (all projects: `chameleon`, `reporter`)

Project context: `CLAUDE.md`. Per-project conventions: `<project>/AGENTS.md`.

## Running things

- Node 26.13.0 is pinned; the shell default is older. Run every command as
  `fnm exec --using=26.13.0 <cmd>` (Node 26 runs `.ts` directly, has
  `Temporal` and `node:sqlite`).
- Done means `fnm exec --using=26.13.0 pnpm check` passes at the root
  (typecheck + oxlint + oxfmt check). `pnpm format:fix` formats.
- New dependency: `pnpm add` in the project. Do not weaken the supply-chain
  settings in `pnpm-workspace.yaml`; avoid packages with install scripts.
- No VCS operations unless the user asks.

## Code principles

- **One data flow: input -> storage -> presentation.** User actions write to
  the server; screens show what they read back (invalidate and refetch),
  never a locally patched copy. Shared state has one writer.
- **One way of doing each thing.** One env module, one DB access module, one
  client/server call layer, one component per UI pattern. Extend the existing
  module instead of adding a near-duplicate.
- **Abstractions must carry their weight.** A module handles its own
  weirdness (paths, decoding, error mapping); callers do not. No thin wrappers,
  no speculative options, no unused helpers. Fewer lines is a goal.
- **Prefer one readable top-to-bottom function** with a one-line comment per
  section over many tiny helpers.
- **Transparent transport.** The browser calls the server through the typed
  Hono RPC client (`hc`), so a call reads like a function call; each endpoint
  is still its own HTTP route.
- **Validate at I/O boundaries with zod** (`import { z } from "zod/v4"`):
  request bodies/params/queries, DB rows, JSON from the network or SSE.
  Inside, trust the types. No `typeof` checks, no `JSON.parse` (use
  `jsonParse` from `shared/std.ts`, which returns a `Result`).
- **Errors:** user-facing messages are Czech; API errors are
  `{ error, message }`. Handle every variant of a union (`switch` must be
  exhaustive; lint enforces it).
- **Assertions** (`node:assert/strict`, server only) are for internal
  invariants, with a message saying why the state is impossible; never for
  user or external data. Prefer better types over assertions.
- **Types:** co-locate a function's input/output types directly above it.
  Object types are `interface`s; do not widen known values with annotations
  (use `satisfies`). Zod schemas are named `XxxSchema`, their types `Xxx`.
- **Style the lint enforces:** function declarations (no arrow functions
  assigned to variables; inline callbacks are fine), `Temporal` instead of
  `Date`, `.ts`/`.tsx` extensions on relative imports, strict boolean
  conditions, no mixed `&&`/`||` in one condition (name the parts), no symbol
  named "shape", type assertions need a `// SAFETY:` comment.
- **Lint suppressions:** only targeted (`oxlint-disable-next-line <rule> --
  reason`), only where the rule genuinely cannot apply; never broad.
- **Tests:** only valuable ones (stable contracts, many lines exercised, e.g.
  a parser on real inputs). No sleeps or timing nudges as fixes.
- Throwaway scripts and research go in `scratch/` (gitignored), not `/tmp`.

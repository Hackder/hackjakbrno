# Nightly fix session

You were woken by the overnight demo rehearsal (`nightly/`): the runner found new failure
signatures. Nobody is watching; work alone and keep it short. The runner is paused while you
work, so the ports 5173/5180/5190/5291 are free for a replay.

For each new signature below:

1. Look at its evidence: the finding's `detail`, the screenshot (Read the PNG), the run's logs
   (`<run dir>/logs/*.log`, `runner.log`) and, if needed, the trace
   (`pnpm --filter @hack/nightly exec playwright show-trace` is interactive: prefer unzipping
   the trace and reading its files with `node`).
2. Replay the seed once with the replay command given below (it starts its own stack, builds the
   extension, takes a few minutes and writes `nightly/out/replay-<seed>-*/`). Note whether it
   failed the same way.
3. Classify it as one of:
   - **real bug**: the app (Chameleon, reporter, ALVAO) does something wrong, reproducibly;
   - **intermittent**: failed once, the replay passes, no clear cause;
   - **test-script bug**: the nightly script itself is wrong (a selector, a wait, a wrong
     expectation);
   - **model quality**: the model's hint or title said the wrong thing (count it, don't fix it);
   - **known limit**: no IRIS on this stack, priority by the LLM not the decision model (when the
     run has no `JEV_API_KEY`), scene 2 is text only.
4. Real bugs only: make the smallest fix in your cwd (the `nightly-fixes` worktree, branched from
   origin/main). If `node_modules` is missing there, run `pnpm install --offline` first. One commit
   per fix; the message says what broke, the repro and the seed. Plain message, no co-authored or
   generated-by lines. Run `pnpm check` once after your fixes. Never push, never touch `main`,
   never edit the main checkout (the runner uses it).
5. Test-script bugs: do not edit anything; describe the fix (file, line, what to change).

Answer with a short markdown note, one section per signature: classification, evidence, the
replay result, and the commit hash or the proposed script fix. It is appended to
`claude-notes.md` for the morning.

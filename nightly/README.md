# nightly: overnight demo rehearsal

Playwright clicks the pitch demo (chemo hint, Čekárna 500 + Odeslat, portal, ALVAO, sometimes
Nastavení) many times against its own stack, with random pauses and odd clicks; about 4 % of
episodes click around Chameleon at random. `watch.ts` keeps the runner going and wakes
`claude -p` only when a new kind of failure shows up.

## Mac setup (once)

1. `scripts/setup.sh`, then `pnpm install` in the repo root.
2. `pnpm --filter @hack/nightly exec playwright install chromium`
3. Ask Juraj in the phi status thread to stop his dev servers: the run needs ports 5173, 5180,
   5190 and 5291 free, and it never stops anyone else's.
4. `claude` is logged in (`claude -p "ok"` answers).
5. Docker runs and has the demo's IRIS image (`docker image ls reporter-iris`).

## Run

Hint and title by DeepSeek, priority by Jev (System One), and the search (manuals, "stejná
chyba") in InterSystems IRIS, as on the demo portal. Both keys go in the repo root's `.env` (`DEEPSEEK_API_KEY=…`, `JEV_API_KEY=…`); the
run reads it (variables already set win) and stops at start when one is missing:

```sh
pnpm --filter @hack/nightly night --hours 8
```

The run stops when the DeepSeek budget is spent. Options: `--deepseek-budget 5000` (DeepSeek
calls for the night), `--claude-calls 20`, `--run-dir DIR` (continue a run), `--claude-bin`
(another `claude`).

IRIS: the run starts its own container `reporter-iris-nightly` (the demo's image, port 52791,
about 1.7 GB of Docker's memory) and leaves it running; the demo's `reporter-iris` on 52790 is
never touched. Each stack start empties its tables and the portal indexes its manuals again
(seconds: about 50 ms a chunk) before episode 1. Remove it by hand:
`docker stop reporter-iris-nightly && docker rm reporter-iris-nightly`.

## Results

Everything lands in `nightly/out/<run>/`: `episodes.jsonl`, `findings.jsonl`, a screenshot and
trace per failing seed, `logs/`, `runner.log`, `watch.log`, `claude-notes.md`, and at the end
`summary.md`, `report.html`, `findings.md` and `demo-notes.md`. Claude's fixes are commits on
`nightly-fixes` in `../hackjakbrno-nightly-fixes`; nothing is pushed.

While it runs: `pnpm --filter @hack/nightly status out/<run>`. Replay one seed (stop the run or
touch `out/<run>/PAUSE` first; the ports are shared):
`node nightly/src/run.ts --replay <seed> --headed`.

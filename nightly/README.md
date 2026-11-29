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
4. Only for the qwen mix: check the models answer: `curl $OLLAMA_URL/models` (default
   `http://127.0.0.1:11434/v1`, qwen3:8b + bge-m3). The DeepSeek-only run needs no Ollama.
5. `claude` is logged in (`claude -p "ok"` answers).

## Run

DeepSeek only, nothing local (the Mac): hint and title by DeepSeek, priority by Jev (System One),
as on the demo portal; search by words only. The keys come from the demo portal's DB, unprinted:

```sh
db=reporter/data/reporter.db
export DEEPSEEK_API_KEY="$(sqlite3 -readonly $db "select json_extract(value,'\$') from settings where key='model.apiKey'")"
export JEV_API_KEY="$(sqlite3 -readonly $db "select json_extract(value,'\$') from settings where key='model.jevKey'")"
caffeinate -i pnpm --filter @hack/nightly night --hours 8 --model deepseek --deepseek-budget 5000
```

The run stops when the budget is spent. Without `--model`, episodes mix local qwen
(`OLLAMA_URL`, default `http://127.0.0.1:11434/v1`) and DeepSeek within the budget. Without
`JEV_API_KEY`, the LLM sets the priority.

Options: `--deepseek-budget 100` (DeepSeek model calls for the night), `--model qwen|deepseek`,
`--claude-calls 20`, `--run-dir DIR` (continue a run), `--claude-bin` (another `claude`).

## Results

Everything lands in `nightly/out/<run>/`: `episodes.jsonl`, `findings.jsonl`, a screenshot and
trace per failing seed, `logs/`, `runner.log`, `watch.log`, `claude-notes.md`, and at the end
`summary.md`, `report.html`, `findings.md` and `demo-notes.md`. Claude's fixes are commits on
`nightly-fixes` in `../hackjakbrno-nightly-fixes`; nothing is pushed.

While it runs: `pnpm --filter @hack/nightly status out/<run>`. Replay one seed (stop the run or
touch `out/<run>/PAUSE` first; the ports are shared):
`node nightly/src/run.ts --replay <seed> --model deepseek --headed` (the same env).

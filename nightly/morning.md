# Nightly morning write-up

The overnight demo rehearsal has finished. Read, from the run dir given below:

- `summary.md`: the numbers (pass rate per check, per-model hint accuracy, the probe's delay
  buckets, latencies, recording sizes, DeepSeek calls) and the findings by signature;
- `claude-notes.md`: what the night's fix sessions found and did;
- `git log origin/main..nightly-fixes` (and `git show` for each commit) in the main checkout.

Write two files into the run dir:

1. `findings.md`: the findings ranked by how much they threaten the pitch (a step of the demo
   that can fail first, cosmetic last). For each: what happens, how often (count / episodes),
   the repro (seed, model, replay command), the classification from the notes, and the fix commit
   on `nightly-fixes` if there is one.
2. `demo-notes.md`: for the presenter. How reliable each demo step was (scene 1 warning, hint,
   cited manual, search, Pomohlo to, close; scene 2 error, no false fix, Odeslat, ALVAO number;
   portal; ALVAO; Nastavení), the risky spots, the recommended timing (the longest safe delay
   before opening the report window, from the probe buckets; hint and send latency to expect per
   model), which model to use, and what to avoid on stage.

Be concrete and short; numbers over adjectives. Do not edit any other file.

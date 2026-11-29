import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod/v4";

// The run's numbers from its files (episodes.jsonl, findings.jsonl): for
// the watcher and Claude (`status`, ≤ 40 lines) and the morning report.
//
//   node src/status.ts <run-dir> [--since ISO]

export const EpisodeSchema = z.object({
  seed: z.number(),
  model: z.enum(["qwen", "deepseek"]),
  kind: z.enum(["demo", "probe", "explore"]),
  settings: z.boolean(),
  odd: z.array(z.string()),
  startedAt: z.string(),
  durationMs: z.number(),
  modelCalls: z.number(),
  pass: z.boolean(),
  checks: z.array(
    z.object({ name: z.string(), pass: z.boolean(), detail: z.string() }),
  ),
  timings: z.record(z.string(), z.number()),
});
export type EpisodeLine = z.infer<typeof EpisodeSchema>;

export const FindingSchema = z.object({
  at: z.string(),
  signature: z.string(),
  check: z.string(),
  detail: z.string(),
  seed: z.number(),
  episode: z.number(),
  model: z.string(),
  screenshot: z.string(),
  trace: z.string(),
});
export type Finding = z.infer<typeof FindingSchema>;

/** A JSON-lines file's records; a line a killed runner tore is skipped. */
export function readLines<T>(file: string, schema: z.ZodType<T>): T[] {
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        // oxlint-disable-next-line local/no-json-parse -- nightly's one JSON reader; a torn line is skipped here
        return [schema.parse(JSON.parse(line))];
      } catch {
        return [];
      }
    });
}

/** A finding signature: where it first showed, how often. */
export interface Signature {
  signature: string;
  count: number;
  first: Finding;
}

const DELAY_BUCKETS = [5, 15, 30, 45, 60, 75];

function percentiles(values: number[]): string {
  if (values.length === 0) {
    return "–";
  }
  const sorted = values.toSorted((a, b) => a - b);
  function at(share: number) {
    return (
      sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ??
      0
    );
  }
  return `p50 ${String(at(0.5))} p95 ${String(at(0.95))} max ${String(at(1))} (n ${String(sorted.length)})`;
}

function rate(checks: { pass: boolean }[]): string {
  const passed = checks.filter((check) => check.pass).length;
  return checks.length === 0
    ? "–"
    : `${String(passed)}/${String(checks.length)}`;
}

/** Everything status and the report show, from one or more run dirs. */
export function summarize(runDirs: string[], since?: string) {
  const episodes = runDirs.flatMap((dir) =>
    readLines(join(dir, "episodes.jsonl"), EpisodeSchema),
  );
  const findings = runDirs.flatMap((dir) =>
    readLines(join(dir, "findings.jsonl"), FindingSchema),
  );
  function checksNamed(name: string, from = episodes) {
    return from.flatMap((episode) =>
      episode.checks.filter((check) => check.name === name),
    );
  }

  const signatures = new Map<string, Signature>();
  for (const finding of findings) {
    const known = signatures.get(finding.signature);
    if (known === undefined) {
      signatures.set(finding.signature, {
        signature: finding.signature,
        count: 1,
        first: finding,
      });
    } else {
      known.count++;
    }
  }
  const sinceInstant =
    since === undefined ? undefined : Temporal.Instant.from(since);
  const newSignatures = [...signatures.values()].filter(
    (signature) =>
      sinceInstant === undefined ||
      Temporal.Instant.compare(
        Temporal.Instant.from(signature.first.at),
        sinceInstant,
      ) > 0,
  );

  const checkNames = [
    ...new Set(
      episodes.flatMap((episode) => episode.checks.map((check) => check.name)),
    ),
  ].toSorted();
  const models = (["qwen", "deepseek"] as const).filter((model) =>
    episodes.some((episode) => episode.model === model),
  );
  function timing(name: string, from = episodes) {
    return from.flatMap((episode) => {
      const value = episode.timings[name];
      return value === undefined ? [] : [value];
    });
  }
  const first = episodes[0]?.startedAt;
  return {
    episodes,
    findings,
    uptime:
      first === undefined
        ? "no episodes yet"
        : `${String(
            Math.round(
              Temporal.Instant.from(first)
                .until(Temporal.Now.instant())
                .total("minutes"),
            ),
          )} min since the first episode (${first})`,
    kinds: Object.groupBy(episodes, (episode) => episode.kind),
    settingsEpisodes: episodes.filter((episode) => episode.settings).length,
    oddClicks: episodes.flatMap((episode) => episode.odd).length,
    checks: checkNames.map((name) => {
      const named = checksNamed(name);
      return {
        name,
        rate: rate(named),
        failed: named.filter((check) => !check.pass).length,
      };
    }),
    signatures: [...signatures.values()].toSorted((a, b) => b.count - a.count),
    newSignatures,
    perModel: models.map((model) => {
      const of = episodes.filter((episode) => episode.model === model);
      return {
        model,
        episodes: of.length,
        hint1: rate(checksNamed("chemo.hint-names-ok-ulozit", of)),
        noFalseFix: rate(checksNamed("error.no-false-fix", of)),
        alvaoNumber: rate(checksNamed("error.alvao-number", of)),
        hintMs: percentiles([
          ...timing("hint1Ms", of),
          ...timing("hint2Ms", of),
          ...timing("hint3Ms", of),
        ]),
        sendMs: percentiles(timing("sendMs", of)),
      };
    }),
    probes: DELAY_BUCKETS.slice(0, -1).map((low, index) => {
      const high = DELAY_BUCKETS[index + 1] ?? Infinity;
      const inBucket = episodes.filter((episode) => {
        const delay = (episode.timings.delayBeforeOpenMs ?? -1) / 1000;
        return episode.kind === "probe" && delay >= low && delay < high;
      });
      return {
        bucket: `${String(low)}–${String(high)} s`,
        hint: rate(checksNamed("probe.hint-names-ok-ulozit", inBucket)),
        has422: rate([
          ...checksNamed("chemo.recording-has-422", inBucket),
          ...checksNamed("probe.recording-has-422", inBucket),
        ]),
      };
    }),
    deepseekCalls: episodes
      .filter((episode) => episode.model === "deepseek")
      .reduce((sum, episode) => sum + episode.modelCalls, 0),
    recordingBytes: percentiles(timing("recordingBytes")),
    /** The pitch's speed claims: the chemo hint, Odeslat to the ALVAO number. */
    hintSpeed: percentiles(timing("hint1Ms")),
    ticketSpeed: percentiles(timing("sendMs")),
  };
}

/** The short status, ≤ 40 lines. */
export function statusText(runDir: string, since?: string): string {
  const s = summarize([runDir], since);
  const failing = s.checks.filter((check) => check.failed > 0);
  return [
    `Run ${runDir}: ${s.uptime}`,
    `Episodes ${String(s.episodes.length)}: ${Object.entries(s.kinds)
      .map(([kind, list]) => `${kind} ${String(list.length)}`)
      .join(
        ", ",
      )}; Nastavení ${String(s.settingsEpisodes)}; odd clicks ${String(s.oddClicks)}`,
    `Checks: ${String(s.checks.length - failing.length)} always pass; failing:`,
    ...failing.slice(0, 12).map(({ name, rate }) => `  ${name} ${rate}`),
    `New signatures${since === undefined ? "" : ` since ${since}`}: ${String(s.newSignatures.length)}`,
    ...s.newSignatures
      .slice(0, 8)
      .map(
        ({ signature, count, first }) =>
          `  ${String(count)}× ${signature.slice(0, 110)} (seed ${String(first.seed)}, ${first.model})`,
      ),
    ...s.perModel.map(
      (m) =>
        `${m.model} (${String(m.episodes)} ep.): scene-1 hint ${m.hint1}, scene-2 no false fix ${m.noFalseFix}; hint ms ${m.hintMs}; send ms ${m.sendMs}`,
    ),
    `Probe (names OK (uložit) / has 422) by delay: ${s.probes
      .map((p) => `${p.bucket} ${p.hint} / ${p.has422}`)
      .join("; ")}`,
    `Speed ms: chemo hint ${s.hintSpeed}; Odeslat to ticket ${s.ticketSpeed}`,
    `Recording bytes: ${s.recordingBytes}`,
    `DeepSeek calls used: ${String(s.deepseekCalls)}`,
  ].join("\n");
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { since: { type: "string" } },
  });
  const [runDir] = positionals;
  if (runDir === undefined) {
    throw new Error("usage: node src/status.ts <run-dir> [--since ISO]");
  }
  console.log(statusText(resolve(runDir), values.since));
}

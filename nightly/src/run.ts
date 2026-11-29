import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { type BrowserContext, chromium } from "playwright";
import { z } from "zod/v4";

import { config } from "./config.ts";
import {
  type Check,
  chemoScene,
  deleteFaults,
  type Episode,
  errorScene,
  portalScene,
  record,
  seededRandom,
  settingsScene,
} from "./demo.ts";
import { exploreScene } from "./explore.ts";
import { buildExtension, type Stack, startStack } from "./stack.ts";
import { type EpisodeLine, EpisodeSchema, readLines } from "./status.ts";

// The overnight loop: one stack and one browser, then episodes until the
// count or the hours run out. Each episode appends a line to
// <run>/episodes.jsonl and each failed check one to <run>/findings.jsonl;
// a failed episode keeps a screenshot and a trace. While <run>/PAUSE
// exists, between episodes, the stack is down (the ports are free for a
// replay) and <run>/PAUSED says so. A restart with --run-dir continues the
// run: its episodes, its DeepSeek calls. With --model deepseek every
// episode and the portal between them use DeepSeek (nothing local: search
// by words only), and the run stops once the budget is spent.
//
//   node src/run.ts [--run-dir DIR] [--hours H] [--episodes N] [--seed S]
//     [--deepseek-budget CALLS] [--model qwen|deepseek]
//   node src/run.ts --replay SEED [--model qwen|deepseek] [--headed]

const { values } = parseArgs({
  options: {
    "run-dir": { type: "string" },
    hours: { type: "string" },
    episodes: { type: "string" },
    seed: { type: "string" },
    replay: { type: "string" },
    model: { type: "string" },
    "deepseek-budget": { type: "string", default: "100" },
    headed: { type: "boolean", default: false },
  },
});
const replay = values.replay === undefined ? undefined : Number(values.replay);
const episodes = replay === undefined ? Number(values.episodes ?? Infinity) : 1;
const hours = Number(
  values.hours ?? (values.episodes === undefined ? 8 : Infinity),
);
const firstSeed =
  replay ?? Number(values.seed ?? Math.floor(Math.random() * 1_000_000_000));
const budget = Number(values["deepseek-budget"]);
/** What the portal's model section gets per model. The key only ever goes to the portal. */
const MODEL_SETTINGS = {
  qwen: { llmUrl: config.model.url, llmModel: config.model.llm },
  deepseek: {
    llmUrl: config.deepseek.url,
    llmModel: config.deepseek.llm,
    llmKey: config.deepseek.key,
  },
};
type ModelName = keyof typeof MODEL_SETTINGS;
const forcedModel =
  values.model === undefined
    ? undefined
    : z.enum(["qwen", "deepseek"]).parse(values.model);
if (forcedModel === "deepseek" && config.deepseek.key === "") {
  throw new Error("--model deepseek needs DEEPSEEK_API_KEY");
}
/** The portal's model between episodes: the forced one, else qwen (nothing local with deepseek). */
const homeModel: ModelName = forcedModel ?? "qwen";

const stamp = Temporal.Now.plainDateTimeISO()
  .round("second")
  .toString()
  .replaceAll(":", "-");
const out = resolve(
  values["run-dir"] ??
    join(
      import.meta.dirname,
      "../out",
      replay === undefined ? stamp : `replay-${String(replay)}-${stamp}`,
    ),
);
mkdirSync(out, { recursive: true });
const files = {
  episodes: join(out, "episodes.jsonl"),
  findings: join(out, "findings.jsonl"),
  pause: join(out, "PAUSE"),
  paused: join(out, "PAUSED"),
  reporterLog: join(out, "logs/reporter.log"),
};
rmSync(files.paused, { force: true });
// The browser's own profile; a killed runner's (its browser may live on) goes.
const profile = join(out, `profile-${String(process.pid)}`);
for (const name of readdirSync(out)) {
  if (name.startsWith("profile-")) {
    rmSync(join(out, name), { recursive: true, force: true });
  }
}
process.once("exit", () => rmSync(profile, { recursive: true, force: true }));

// What the run did before a restart: the episode count, the measured
// durations and DeepSeek calls.
const done: EpisodeLine[] = readLines(files.episodes, EpisodeSchema);
console.log(
  `Run ${out}: first seed ${String(firstSeed)}, ${String(done.length)} episodes before, DeepSeek ${config.deepseek.key === "" ? "off (no DEEPSEEK_API_KEY)" : `${forcedModel === "deepseek" ? "every episode, " : ""}budget ${String(budget)} calls`}, priority by ${config.jev.key === "" ? "the LLM (no JEV_API_KEY)" : "Jev"}`,
);
if (budgetSpent()) {
  console.log("DeepSeek budget spent: nothing to run");
  process.exit(0);
}

process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));

const extension = buildExtension();
let session = await startSession();

const runStart = Temporal.Now.instant();
for (
  let index = 0;
  index < episodes &&
  runStart.until(Temporal.Now.instant()).total("hours") < hours;
  index++
) {
  if (existsSync(files.pause)) {
    console.log("Paused: the stack is down until PAUSE is removed");
    await session.context.close();
    await session.stack.stop();
    writeFileSync(files.paused, Temporal.Now.instant().toString());
    while (existsSync(files.pause)) {
      await sleep(5000);
    }
    rmSync(files.paused, { force: true });
    session = await startSession();
  }
  if (budgetSpent()) {
    console.log("DeepSeek budget spent: the run stops");
    break;
  }
  const seed = firstSeed + index;
  const model = chooseModel();
  console.log(
    `Episode ${String(done.length + 1)}, seed ${String(seed)}, ${model}`,
  );
  const line = await runEpisode(session.context, seed, model);
  done.push(line);
  appendFileSync(files.episodes, `${JSON.stringify(line)}\n`);
}
await session.context.close();
process.exit(0);

/** DeepSeek calls the run's episodes made. */
function deepseekCalls(): number {
  return done
    .filter((episode) => episode.model === "deepseek")
    .reduce((sum, episode) => sum + episode.modelCalls, 0);
}

/** Only for a forced deepseek: the mixed run falls back to qwen instead. */
function budgetSpent(): boolean {
  return forcedModel === "deepseek" && deepseekCalls() >= budget;
}

/**
 * DeepSeek with about the chance that spends its remaining calls evenly
 * over the hours left, never past the budget; qwen otherwise.
 */
function chooseModel(): ModelName {
  if (forcedModel !== undefined) {
    return forcedModel;
  }
  if (config.deepseek.key === "") {
    return "qwen";
  }
  function mean(numbers: number[], fallback: number) {
    return numbers.length === 0
      ? fallback
      : numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  }
  const deepseek = done.filter((episode) => episode.model === "deepseek");
  const left = budget - deepseekCalls();
  const perEpisode = mean(
    deepseek.map((episode) => episode.modelCalls),
    2 + config.callsPerReport,
  );
  if (left < perEpisode) {
    return "qwen";
  }
  const hoursLeft =
    hours - runStart.until(Temporal.Now.instant()).total("hours");
  const episodesLeft = Math.max(
    1,
    (hoursLeft * 3_600_000) /
      mean(
        done.map((episode) => episode.durationMs),
        240_000,
      ),
  );
  return Math.random() < left / (episodesLeft * perEpisode)
    ? "deepseek"
    : "qwen";
}

/** The stack, a browser with the extension, and the portal set up (`homeModel`). */
async function startSession(): Promise<{
  stack: Stack;
  context: BrowserContext;
}> {
  const stack = await startStack(join(out, "data"), join(out, "logs"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: !(config.headed || values.headed),
    viewport: { width: 1920, height: 1010 },
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  await saveSettings(context, {
    model: {
      llmProtocol: "openai",
      // Seconds; generous for a model swap.
      llmTimeoutMs: "180",
      // An empty key keeps the stored one (none on a new run).
      decisionProtocol: config.jev.key === "" ? "none" : "systemone",
      decisionUrl: config.jev.url,
      decisionModel: config.jev.model,
      decisionKey: config.jev.key,
    },
    tasks: {
      priority: config.jev.key === "" ? "llm" : "decision",
      title: "llm",
      hint: "open",
    },
    alvao: {
      url: `${config.alvaoUrl}/AlvaoRestApi/v1`,
      webUrl: config.alvaoUrl,
      portalUrl: config.portalUrl,
    },
    // Without the local model, the built-in search goes by words only.
    search:
      homeModel === "qwen"
        ? {
            embeddingsUrl: config.model.url,
            embeddingsModel: config.model.embeddings,
            embeddingsTimeoutMs: "60",
          }
        : { embeddingsUrl: "" },
  });
  await switchModel(context, homeModel);
  return { stack, context };
}

/** Points the portal's LLM at `model`; back on qwen, the DeepSeek key is removed. */
async function switchModel(context: BrowserContext, model: ModelName) {
  await saveSettings(context, { model: MODEL_SETTINGS[model] });
  if (model === "qwen") {
    const response = await context.request.post(
      `${config.portalUrl}/actions/settings/remove-secret?system=model&field=llmKey`,
    );
    if (!response.ok()) {
      throw new Error(`Removing the LLM key: ${String(response.status())}`);
    }
  }
}

/** One episode on fresh Chameleon data with `model`; the record for episodes.jsonl. */
async function runEpisode(
  context: BrowserContext,
  seed: number,
  model: ModelName,
) {
  const startedAt = Temporal.Now.instant();
  // Fresh data: plan #374631 exists (schválený) only after a reset.
  await deleteFaults();
  await fetch(`${config.chameleonApi}/admin-api/reset-db`, { method: "POST" });
  if (model !== homeModel) {
    await switchModel(context, model);
  }
  const logStart = existsSync(files.reporterLog)
    ? statSync(files.reporterLog).size
    : 0;
  let hints = 0;
  function countHint(request: { url: () => string }) {
    if (request.url().endsWith("/api/hint")) {
      hints++;
    }
  }
  context.on("request", countHint);
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  const random = seededRandom(seed);
  // 1 in 5 at the small laptop screen Juraj checked; 1 in 10 a delay probe.
  const viewport =
    random() < 0.2
      ? { width: 1323, height: 768 }
      : { width: 1920, height: 1010 };
  await page.setViewportSize(viewport);
  const probe = random() < 0.1;
  // The extras draw apart, so a seed's demo is what it was before them.
  const extra = seededRandom(seed ^ 0x5bd1e995);
  const explore = extra() < 0.04;
  const settings = extra() < 0.2;
  let kind: Episode["kind"] = probe ? "probe" : "demo";
  if (explore) {
    kind = "explore";
  }
  const episode: Episode = {
    context,
    page,
    random,
    extra,
    kind,
    checks: [],
    timings: {},
    odd: [],
    earlierErrorReports: done.filter((line) =>
      line.checks.some(
        (check) => check.name === "error.alvao-number" && check.pass,
      ),
    ).length,
  };
  await page.goto(config.chameleonUrl);
  await page.locator("hack-reporter-ui").waitFor({ state: "attached" });
  const scenes = explore
    ? [exploreScene, portalScene]
    : [
        chemoScene,
        errorScene,
        portalScene,
        ...(settings ? [settingsScene] : []),
      ];
  for (const scene of scenes) {
    try {
      await scene(episode);
    } catch (error) {
      record(episode, `${scene.name}.aborted`, false, String(error));
    }
  }
  context.off("request", countHint);

  // The reporter's log: the vector error fixed in ffe5851 must not return.
  const log = existsSync(files.reporterLog)
    ? readFileSync(files.reporterLog).subarray(logStart).toString()
    : "";
  const vector = /.*vector: unexpected value type.*/.exec(log)?.[0];
  record(
    episode,
    "reporter.log-clean",
    vector === undefined,
    vector ?? "no vector error in the reporter's log",
  );

  const failed = episode.checks.filter(
    (check) => !check.pass && !check.name.startsWith("probe."),
  );
  const screenshot = join(out, `seed-${String(seed)}.png`);
  const trace = join(out, `seed-${String(seed)}.trace.zip`);
  if (failed.length === 0) {
    await context.tracing.stop();
  } else {
    await page.screenshot({ path: screenshot });
    await context.tracing.stop({ path: trace });
  }
  await page.close();
  if (model !== homeModel) {
    await switchModel(context, homeModel);
  }
  for (const check of failed) {
    const finding = {
      at: Temporal.Now.instant().toString(),
      signature: signatureOf(check),
      check: check.name,
      detail: check.detail,
      seed,
      episode: done.length + 1,
      model,
      screenshot,
      trace,
    };
    appendFileSync(files.findings, `${JSON.stringify(finding)}\n`);
  }
  return {
    seed,
    model,
    modelId:
      model === "qwen"
        ? `${config.model.llm} @ ${config.model.url}`
        : `${config.deepseek.llm} @ ${config.deepseek.url}`,
    kind: episode.kind,
    settings: !explore && settings,
    odd: episode.odd,
    viewport: `${String(viewport.width)}x${String(viewport.height)}`,
    startedAt: startedAt.toString(),
    durationMs: Math.round(
      startedAt.until(Temporal.Now.instant()).total("milliseconds"),
    ),
    /** LLM calls: each hint, then a sent report's title and priority. */
    modelCalls:
      hints + (episode.sent === undefined ? 0 : config.callsPerReport),
    pass: failed.length === 0,
    checks: episode.checks,
    timings: episode.timings,
  };
}

/**
 * What makes two failures the same: the check, and its detail's first
 * line with numbers blanked. A check on what the model wrote varies with
 * every answer: its name alone.
 */
function signatureOf(check: Check): string {
  if (
    /hint-names-ok-ulozit|hint-not-system-error|no-false-fix|portal\.title|docs-search/.test(
      check.name,
    )
  ) {
    return check.name;
  }
  const detail = (check.detail.split("\n")[0] ?? "")
    .replaceAll(/\d+/g, "#")
    .replaceAll(/\s+/g, " ")
    .slice(0, 100);
  return `${check.name}: ${detail}`;
}

/**
 * Saves settings sections through the portal's forms' HTTP endpoint (POST
 * /actions/settings?system=…): the page's form gives every current value
 * and the view session, the overrides replace a few.
 */
async function saveSettings(
  context: BrowserContext,
  changes: Record<string, Record<string, string>>,
) {
  const page = await context.newPage();
  await page.goto(`${config.portalUrl}/settings`);
  for (const [system, overrides] of Object.entries(changes)) {
    const current = await page.evaluate((id) => {
      const form = [...document.forms].find((candidate) =>
        (candidate.getAttribute("data-on:submit") ?? "").includes(
          `system=${id}`,
        ),
      );
      return form === undefined
        ? null
        : [...new FormData(form)].map(([name, value]): [string, string] => [
            name,
            value instanceof File ? "" : value,
          ]);
    }, system);
    if (current === null) {
      throw new Error(`No settings form for ${system}`);
    }
    const response = await page.request.post(
      `${config.portalUrl}/actions/settings?system=${system}`,
      { form: { ...Object.fromEntries(current), ...overrides } },
    );
    if (!response.ok()) {
      throw new Error(`Settings ${system}: ${String(response.status())}`);
    }
  }
  await page.close();
}

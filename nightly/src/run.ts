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

import { assertKeys, config } from "./config.ts";
import {
  type Check,
  chemoPortalScene,
  chemoScene,
  deleteFaults,
  type Episode,
  errorScene,
  firstOpenScene,
  portalScene,
  record,
  seededRandom,
  settingsScene,
} from "./demo.ts";
import { exploreScene } from "./explore.ts";
import {
  buildExtension,
  type Stack,
  startStack,
  waitForIrisManuals,
} from "./stack.ts";
import { type EpisodeLine, EpisodeSchema, readLines } from "./status.ts";

// The overnight loop: one stack and one browser, then episodes until the
// count or the hours run out. Each episode appends a line to
// <run>/episodes.jsonl and each failed check one to <run>/findings.jsonl;
// a failed episode keeps a screenshot and a trace. While <run>/PAUSE
// exists, between episodes, the stack is down (the ports are free for a
// replay) and <run>/PAUSED says so. A restart with --run-dir continues the
// run: its episodes, its DeepSeek calls. The portal's LLM is DeepSeek, its
// priority Jev, as on the demo portal (search by words only); the run stops
// once the DeepSeek budget is spent.
//
//   node src/run.ts [--run-dir DIR] [--hours H] [--episodes N] [--seed S]
//     [--deepseek-budget CALLS]
//   node src/run.ts --replay SEED [--headed]

const { values } = parseArgs({
  options: {
    "run-dir": { type: "string" },
    hours: { type: "string" },
    episodes: { type: "string" },
    seed: { type: "string" },
    replay: { type: "string" },
    "deepseek-budget": { type: "string", default: "5000" },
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
assertKeys();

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
  `Run ${out}: first seed ${String(firstSeed)}, ${String(done.length)} episodes before, DeepSeek budget ${String(budget)} calls`,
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
  console.log(`Episode ${String(done.length + 1)}, seed ${String(seed)}`);
  const line = await runEpisode(session.context, seed);
  done.push(line);
  appendFileSync(files.episodes, `${JSON.stringify(line)}\n`);
}
await session.context.close();
process.exit(0);

/** Whether the run's episodes made the DeepSeek calls the budget allows. */
function budgetSpent(): boolean {
  return done.reduce((sum, episode) => sum + episode.modelCalls, 0) >= budget;
}

/** The stack, a browser with the extension, and the portal set up. */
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
    // The keys only ever go to the portal.
    model: {
      llmProtocol: "openai",
      llmUrl: config.deepseek.url,
      llmModel: config.deepseek.llm,
      llmKey: config.deepseek.key,
      // Seconds.
      llmTimeoutMs: "180",
      decisionProtocol: "systemone",
      decisionUrl: config.jev.url,
      decisionModel: config.jev.model,
      decisionKey: config.jev.key,
    },
    tasks: {
      priority: "decision",
      title: "llm",
      hint: "open",
    },
    alvao: {
      url: `${config.alvaoUrl}/AlvaoRestApi/v1`,
      webUrl: config.alvaoUrl,
      portalUrl: config.portalUrl,
    },
    // The run's own IRIS (stack.ts); seconds, since each IRIS process loads
    // the model on its first embedding.
    iris: { url: config.iris.url, timeoutMs: "30" },
    search: { backend: "iris" },
  });
  // Saving the search starts indexing the manuals: episode 1's hint needs them.
  await waitForIrisManuals(join(out, "data"));
  return { stack, context };
}

/** One episode on fresh Chameleon data; the record for episodes.jsonl. */
async function runEpisode(context: BrowserContext, seed: number) {
  const startedAt = Temporal.Now.instant();
  // Fresh data: plan #374631 exists (schválený) only after a reset.
  await deleteFaults();
  await fetch(`${config.chameleonApi}/admin-api/reset-db`, { method: "POST" });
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
  // Half the demos end scene 1 as the pitch does (Nepomohlo, Odeslat); a
  // quarter of episodes first open the window right after a page load.
  const chemoSend = !probe && extra() < 0.5;
  const firstOpen = extra() < 0.25;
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
    earlierErrorReports: sentBefore("error"),
    earlierChemoReports: sentBefore("chemo"),
    chemoSend,
  };
  await page.goto(config.chameleonUrl);
  await page.locator("hack-reporter-ui").waitFor({ state: "attached" });
  const scenes = explore
    ? [exploreScene, portalScene]
    : [
        ...(firstOpen ? [firstOpenScene] : []),
        chemoScene,
        chemoPortalScene,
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
  for (const check of failed) {
    const finding = {
      at: Temporal.Now.instant().toString(),
      signature: signatureOf(check),
      check: check.name,
      detail: check.detail,
      seed,
      episode: done.length + 1,
      screenshot,
      trace,
    };
    appendFileSync(files.findings, `${JSON.stringify(finding)}\n`);
  }
  return {
    seed,
    modelId: `${config.deepseek.llm} @ ${config.deepseek.url}`,
    kind: episode.kind,
    settings: !explore && settings,
    odd: episode.odd,
    viewport: `${String(viewport.width)}x${String(viewport.height)}`,
    startedAt: startedAt.toString(),
    durationMs: Math.round(
      startedAt.until(Temporal.Now.instant()).total("milliseconds"),
    ),
    /** DeepSeek calls: each hint, then a sent report's title (Jev sets the priority). */
    modelCalls:
      hints +
      (episode.sent === undefined ? 0 : 1) +
      (episode.chemoSent === undefined ? 0 : 1),
    pass: failed.length === 0,
    checks: episode.checks,
    timings: episode.timings,
  };
}

/** Reports `scene` sent with a ticket in the run's earlier episodes. */
function sentBefore(scene: "chemo" | "error"): number {
  return done.filter((line) =>
    line.checks.some(
      (check) => check.name === `${scene}.alvao-number` && check.pass,
    ),
  ).length;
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

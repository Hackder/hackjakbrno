import { appendFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { type BrowserContext, chromium } from "playwright";

import { config } from "./config.ts";
import {
  chemoScene,
  deleteFaults,
  type Episode,
  errorScene,
  portalScene,
  record,
  seededRandom,
} from "./demo.ts";
import { assertPortsFree, buildExtension, startStack } from "./stack.ts";

// The overnight loop: one stack and one browser, then demo episodes until
// the count or the hours run out. Each episode appends a line to
// out/<run>/episodes.jsonl; a failed one keeps a screenshot and a trace.
//
//   node src/run.ts [--episodes N] [--hours H] [--seed S] [--replay SEED]

const { values } = parseArgs({
  options: {
    hours: { type: "string" },
    episodes: { type: "string" },
    seed: { type: "string" },
    replay: { type: "string" },
  },
});
const replay = values.replay === undefined ? undefined : Number(values.replay);
const episodes = replay === undefined ? Number(values.episodes ?? Infinity) : 1;
const hours = Number(
  values.hours ?? (values.episodes === undefined ? 8 : Infinity),
);
const firstSeed =
  replay ?? Number(values.seed ?? Math.floor(Math.random() * 1_000_000_000));

const runId = Temporal.Now.plainDateTimeISO()
  .round("second")
  .toString()
  .replaceAll(":", "-");
const out = resolve(import.meta.dirname, "../out", runId);
mkdirSync(out, { recursive: true });
const model = `${config.model.llm} @ ${config.model.url}`;
console.log(
  `Run ${runId}: ${out}, model ${model}, first seed ${String(firstSeed)}`,
);

process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));

await assertPortsFree();
const extension = buildExtension();
await startStack(join(out, "data"), join(out, "logs"));
const context = await chromium.launchPersistentContext(join(out, "profile"), {
  channel: "chromium",
  headless: !config.headed,
  viewport: { width: 1920, height: 1010 },
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
  ],
});
await configurePortal(context);

const runStart = Temporal.Now.instant();
for (
  let index = 0;
  index < episodes &&
  runStart.until(Temporal.Now.instant()).total("hours") < hours;
  index++
) {
  const seed = firstSeed + index;
  console.log(`Episode ${String(index + 1)}, seed ${String(seed)}`);
  const line = await runEpisode(context, seed);
  appendFileSync(join(out, "episodes.jsonl"), `${JSON.stringify(line)}\n`);
}
await context.close();
process.exit(0);

/** One demo episode on fresh Chameleon data; the record for episodes.jsonl. */
async function runEpisode(context: BrowserContext, seed: number) {
  const startedAt = Temporal.Now.instant();
  // Fresh data: plan #374631 exists (schválený) only after a reset.
  await deleteFaults();
  await fetch(`${config.chameleonApi}/admin-api/reset-db`, { method: "POST" });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  const random = seededRandom(seed);
  // 1 in 5 at the small laptop screen Juraj checked; 1 in 10 a delay probe.
  const viewport =
    random() < 0.2
      ? { width: 1323, height: 768 }
      : { width: 1920, height: 1010 };
  await page.setViewportSize(viewport);
  const episode: Episode = {
    context,
    page,
    random,
    kind: random() < 0.1 ? "probe" : "demo",
    checks: [],
    timings: {},
  };
  await page.goto(config.chameleonUrl);
  await page.locator("hack-reporter-ui").waitFor({ state: "attached" });
  for (const scene of [chemoScene, errorScene, portalScene]) {
    try {
      await scene(episode);
    } catch (error) {
      record(episode, `${scene.name}.aborted`, false, String(error));
    }
  }
  const pass = episode.checks.every(
    (check) => check.pass || check.name.startsWith("probe."),
  );
  if (pass) {
    await context.tracing.stop();
  } else {
    await page.screenshot({ path: join(out, `seed-${String(seed)}.png`) });
    await context.tracing.stop({
      path: join(out, `seed-${String(seed)}.trace.zip`),
    });
  }
  await page.close();
  return {
    seed,
    model,
    kind: episode.kind,
    viewport: `${String(viewport.width)}x${String(viewport.height)}`,
    startedAt: startedAt.toString(),
    durationMs: Math.round(
      startedAt.until(Temporal.Now.instant()).total("milliseconds"),
    ),
    pass,
    checks: episode.checks,
    timings: episode.timings,
  };
}

/**
 * Points the portal at the run's models and its own ALVAO through its settings forms' HTTP
 * endpoint (POST /actions/settings?system=…): the page's form gives every
 * current value and the view session, the overrides replace a few.
 */
async function configurePortal(context: BrowserContext) {
  const page = await context.newPage();
  await page.goto(`${config.portalUrl}/settings`);
  const changes = {
    model: {
      llmProtocol: "openai",
      llmUrl: config.model.url,
      llmModel: config.model.llm,
      // Seconds; generous for a model swap.
      llmTimeoutMs: "180",
    },
    tasks: { priority: "llm", title: "llm", hint: "open" },
    alvao: {
      url: `${config.alvaoUrl}/AlvaoRestApi/v1`,
      webUrl: config.alvaoUrl,
      portalUrl: config.portalUrl,
    },
    search: {
      embeddingsUrl: config.model.url,
      embeddingsModel: config.model.embeddings,
      embeddingsTimeoutMs: "60",
    },
  };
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

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { z } from "zod/v4";
import { ReportInputSchema } from "../../shared/report.ts";
import { jsonParse } from "../../shared/std.ts";
import {
  type LabelLogprobs,
  VARIANTS,
  calibrate,
  temperatureFor,
} from "./calibration.ts";
import { savedEndpoint } from "../state.ts";
import { type ModelEndpoint, classifyWith } from "./classify.ts";
import type { ContextRequest, TechnicalContext } from "./context.ts";
import {
  COSTS,
  PRIORITIES,
  type Priority,
  type Probabilities,
  decide,
} from "./decision.ts";
import { type Digest, digest, digestText } from "./digest.ts";
import { titleWith } from "./title.ts";

// The eval runner (error-categorization.md, section 9):
//
//   pnpm eval:triage <tickets.csv> [--split dev|test|all]
//     [--base-url <url>] [--model <id>] [--api-key-env <VAR>]
//     [--variants <K>] [--temperature <T>] [--fit]
//
// Runs every ticket through the same classify + decision code as the
// server, with the model saved in the portal (data/reporter.db) unless
// overridden; the prompt is always the saved one. The key comes from an
// environment variable, so it stays out of the shell history. It compares
// the suggestion with the priority ONIS gave. CSV
// columns: `text`, `priority` (ONIS's final priority, a Czech level name),
// optional `module`, optional `reporter_priority`, and optional `errors`
// and `requests` (`|`-separated; a request is `METHOD url status ms`) as
// the recording would show them (the model reads them as a digest without
// steps); without these two the model is told
// there is no recording. Lines starting with `#` before the header are
// comments. Evaluate on real historical tickets (D8);
// eval-format-example.csv only shows the format, devset.csv is synthetic.
// The split is by a hash of the text, so a ticket stays in its set: tune
// the prompt, the costs and the temperature on dev, report the final
// numbers on test.
//
//   pnpm eval:triage --scenarios [--base-url ...] [--model ...] ...
//
// runs triage and the title over every demo scenario (seed/scenarios.json)
// with the report its browser run recorded (seed/baseline/), as the server
// would, and writes seed/eval-report.md: each scenario's expected level
// (its problem's priority) next to the suggestion, the title and the
// latency, the metrics and the worst misses. Scenarios with an `evalGroup`
// (follow-ups, user mistakes) are listed apart, outside the metrics. The scenarios are written by
// the team, not ONIS: a smoke test of the whole path, not a measurement.
//
// --fit (./calibration.ts) asks every ticket once with K variants and keeps
// the raw logprobs, then without new calls fits the temperature on dev
// (least log loss) and compares on test: (a) one variant, T = 1 (no
// calibration); (b) K variants, T = 1; (c) K variants, the fitted T.

/** Share of tickets in the held-out test set. */
const TEST_SHARE = 0.3;

interface Ticket {
  text: string;
  module: string;
  recording: TechnicalContext["recording"];
  priority: Priority;
  reporterPriority: Priority | null;
}

/** RFC 4180: quoted fields may hold commas, newlines and `""`. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (text.charAt(i + 1) === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      rows.push([...row, field.replace(/\r$/u, "")]);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    rows.push([...row, field]);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

/** A level from its Czech name, any case; null for an empty cell. */
function priorityOf(cell: string, where: string): Priority | null {
  if (cell.trim() === "") {
    return null;
  }
  const found = PRIORITIES.find(
    (level) => level.toLowerCase() === cell.trim().toLowerCase(),
  );
  if (found === undefined) {
    throw new Error(
      `${where}: "${cell}" is not one of ${PRIORITIES.join(", ")}`,
    );
  }
  return found;
}

/** `METHOD url status ms`, as the recording's request log has it. */
function requestOf(cell: string, where: string): ContextRequest {
  const [method, url, status, durationMs, ...rest] = cell.trim().split(/\s+/u);
  if (
    method === undefined ||
    url === undefined ||
    rest.length > 0 ||
    !Number.isInteger(Number(status)) ||
    !Number.isInteger(Number(durationMs))
  ) {
    throw new Error(`${where}: "${cell}" is not "METHOD url status ms"`);
  }
  return {
    method,
    url,
    status: Number(status),
    durationMs: Number(durationMs),
  };
}

function readTickets(path: string): Ticket[] {
  const [header, ...rows] = parseCsv(
    readFileSync(path, "utf8")
      .replace(/^﻿/u, "")
      .replace(/^(#.*\n)+/u, ""),
  );
  const columns = (header ?? []).map((name) => name.trim().toLowerCase());
  function column(name: string): number {
    return columns.indexOf(name);
  }
  if (column("text") === -1 || column("priority") === -1) {
    throw new Error(`${path}: needs the columns "text" and "priority"`);
  }
  return rows.map((cells, index) => {
    const where = `${path} row ${index + 2}`;
    function cell(name: string): string {
      return cells[column(name)] ?? "";
    }
    function list(name: string): string[] {
      return cell(name)
        .split("|")
        .filter((item) => item.trim() !== "");
    }
    const priority = priorityOf(cell("priority"), where);
    if (priority === null) {
      throw new Error(`${where}: no priority`);
    }
    return {
      text: cell("text"),
      module: cell("module"),
      // Historical tickets carry no recording, only the module at most.
      recording:
        column("errors") === -1 && column("requests") === -1
          ? null
          : {
              consoleErrors: list("errors").map((error) => error.trim()),
              requests: list("requests").map((request) =>
                requestOf(request, where),
              ),
            },
      priority,
      reporterPriority: priorityOf(cell("reporter_priority"), where),
    };
  });
}

/**
 * What the model reads of a ticket's recording: a digest with no steps of
 * the CSV's errors and requests, or a note that there is none.
 */
function ticketRecording({ module, recording }: Ticket): string {
  if (recording === null) {
    return `OBRAZOVKA: ${module}\nZáznam z prohlížeče není k dispozici.`;
  }
  return digestText({
    screen: module,
    steps: [],
    afterLastStep: null,
    dialogs: [],
    openedDialogs: [],
    activeWindow: module,
    blank: false,
    patient: "",
    errorTexts: [],
    emptyGrids: [],
    requests: recording.requests.map(({ method, url, status, durationMs }) => ({
      name: `${method} ${URL.parse(url)?.pathname ?? url}`,
      status,
      durationMs,
      count: 1,
    })),
    consoleErrors: recording.consoleErrors,
  });
}

function isTest(text: string): boolean {
  const [byte = 0] = createHash("sha256").update(text).digest();
  return byte < TEST_SHARE * 256;
}

/** Accuracy, under-/over-prioritization and the confusion matrix, as lines. */
function labelMetrics(
  pairs: { truth: Priority; suggested: Priority }[],
): string[] {
  const confusion = PRIORITIES.map(() => PRIORITIES.map(() => 0));
  let correct = 0;
  let under = 0;
  let over = 0;
  for (const { truth, suggested } of pairs) {
    const t = PRIORITIES.indexOf(truth);
    const s = PRIORITIES.indexOf(suggested);
    const row = confusion[t];
    if (row !== undefined) {
      row[s] = (row[s] ?? 0) + 1;
    }
    // The levels run from most severe: a larger index is a lower priority.
    if (s === t) {
      correct++;
    } else if (s > t) {
      under++;
    } else {
      over++;
    }
  }
  const n = pairs.length;
  const lines: string[] = [];
  lines.push(`  accuracy             ${ratio(correct, n)}`);
  lines.push(
    `  under-prioritized    ${ratio(under, n)}   (suggested lower than ONIS: the safety metric)`,
  );
  lines.push(`  over-prioritized     ${ratio(over, n)}`);
  lines.push("  confusion (rows: ONIS, columns: suggested)");
  lines.push(
    `  ${"".padEnd(10)}${PRIORITIES.map((p) => p.padStart(10)).join("")}`,
  );
  for (const [index, row] of confusion.entries()) {
    lines.push(
      `  ${(PRIORITIES[index] ?? "").padEnd(10)}${row.map((c) => String(c).padStart(10)).join("")}`,
    );
  }
  return lines;
}

function ratio(count: number, total: number): string {
  const share = total === 0 ? 0 : count / total;
  return `${String(count).padStart(4)} / ${total} (${(share * 100).toFixed(1)} %)`;
}

/** A ticket's distribution next to ONIS's level. */
interface Scored {
  truth: Priority;
  probabilities: Probabilities;
  outsideMass: number;
}

/** Mean negative log probability of ONIS's level: what --fit minimizes. */
function logLoss(results: Scored[]): number {
  let sum = 0;
  for (const { truth, probabilities } of results) {
    sum -= Math.log(Math.max(probabilities[truth], 1e-12));
  }
  return sum / Math.max(results.length, 1);
}

function mostLikely(probabilities: Probabilities): Priority {
  return PRIORITIES.reduce((best, level) =>
    probabilities[level] > probabilities[best] ? level : best,
  );
}

/**
 * Every metric of the model's suggestions: the label metrics of the
 * decision step's choice, then log loss, Brier score, calibration of the
 * most likely level, how often the decision step overrides it, and the
 * outside mass.
 */
function modelMetrics(results: Scored[]): string[] {
  const lines = labelMetrics(
    results.map(({ truth, probabilities }) => ({
      truth,
      suggested: decide(probabilities),
    })),
  );
  let brier = 0;
  let outside = 0;
  let argmaxCorrect = 0;
  let overridden = 0;
  const bins = [0.25, 0.4, 0.6, 0.8, 0.9, 1].map((upper) => ({
    upper,
    count: 0,
    confidence: 0,
    correct: 0,
  }));
  for (const { truth, probabilities, outsideMass } of results) {
    for (const level of PRIORITIES) {
      brier += (probabilities[level] - (level === truth ? 1 : 0)) ** 2;
    }
    outside += outsideMass;
    const top = mostLikely(probabilities);
    const bin = bins.find(({ upper }) => probabilities[top] <= upper);
    if (bin !== undefined) {
      bin.count++;
      bin.confidence += probabilities[top];
      bin.correct += top === truth ? 1 : 0;
    }
    argmaxCorrect += top === truth ? 1 : 0;
    overridden += decide(probabilities) === top ? 0 : 1;
  }
  const n = Math.max(results.length, 1);
  lines.push(
    `  accuracy (most likely level, before the decision step) ${ratio(argmaxCorrect, results.length)}`,
  );
  lines.push(
    `  decision step changed the most likely level ${ratio(overridden, results.length)}`,
  );
  lines.push(`  log loss             ${logLoss(results).toFixed(3)}`);
  lines.push(
    `  Brier score          ${(brier / n).toFixed(3)}   (sum over the 4 levels; 0 is perfect, 2 the worst)`,
  );
  lines.push(
    `  mean outside mass    ${(outside / n).toFixed(4)}   (should be near 0)`,
  );
  lines.push("  calibration of the most likely level");
  lines.push("    top p up to   tickets   mean p   correct");
  for (const bin of bins) {
    if (bin.count > 0) {
      lines.push(
        `    ${bin.upper.toFixed(2).padStart(11)} ${String(bin.count).padStart(9)} ${(bin.confidence / bin.count).toFixed(3).padStart(8)} ${(bin.correct / bin.count).toFixed(3).padStart(9)}`,
      );
    }
  }
  return lines;
}

/** A ticket's raw answers, before calibration. */
interface Answered {
  truth: Priority;
  test: boolean;
  variantLogprobs: LabelLogprobs[];
  outsideMass: number;
}

/** The first `variants` answers of each ticket, calibrated with `temperature`. */
function rescore(
  answered: Answered[],
  { variants, temperature }: { variants: number; temperature: number },
): Scored[] {
  return answered.map(({ truth, variantLogprobs, outsideMass }) => ({
    truth,
    outsideMass,
    probabilities: calibrate(variantLogprobs.slice(0, variants), temperature),
  }));
}

/** The temperature in 0.5-30 (a log grid) with the least dev log loss. */
function fitTemperature(dev: Answered[], variants: number): number {
  let best = 1;
  for (let t = 0.5; t <= 30; t *= 1.05) {
    if (
      logLoss(rescore(dev, { variants, temperature: t })) <
      logLoss(rescore(dev, { variants, temperature: best }))
    ) {
      best = t;
    }
  }
  return best;
}

/** A number flag, or the fallback when it is absent. */
function numberFlag(value: string | undefined, fallback: number): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!(parsed > 0)) {
    throw new Error(`"${value}" is not a positive number`);
  }
  return parsed;
}

const SCENARIOS = new URL("../../../seed/scenarios.json", import.meta.url);
const BASELINE = new URL("../../../seed/baseline/", import.meta.url);
const REPORT = new URL("../../../seed/eval-report.md", import.meta.url);

const ScenariosSchema = z.object({
  problems: z.record(
    z.string(),
    z.object({
      title: z.string(),
      kind: z.string(),
      priority: z.enum(PRIORITIES),
    }),
  ),
  scenarios: z.array(
    z.object({
      id: z.string(),
      problem: z.string(),
      text: z.string(),
      // Not in the main metrics: a follow-up without a reproduction ("works
      // now", "from the pharmacy") or a user's own mistake.
      evalGroup: z.enum(["follow-up", "user-mistake"]).optional(),
    }),
  ),
});
const BaselineSchema = z.object({ report: ReportInputSchema });

/** Text for one markdown table cell. */
function cell(text: string): string {
  return text.replace(/\s+/gu, " ").replaceAll("|", "\\|").trim();
}

/** The scenarios run as the server runs a report; see the header comment. */
async function evalScenarios(
  endpoint: ModelEndpoint,
  prompts: { priority: string; title: string },
  settings: { variants: number; temperature: number },
): Promise<void> {
  function readJson<T>(url: URL, schema: z.ZodType<T>, gzipped: boolean): T {
    const bytes = readFileSync(url);
    const json = jsonParse((gzipped ? gunzipSync(bytes) : bytes).toString());
    assert(json.ok, `${url.pathname} is JSON`);
    return schema.parse(json.value);
  }
  const { problems, scenarios } = readJson(SCENARIOS, ScenariosSchema, false);
  console.log(
    `${scenarios.length} scenarios; model ${endpoint.model} @ ${endpoint.baseUrl}; ${settings.variants} variants, T = ${settings.temperature}`,
  );

  // Triage and title per scenario, one call at a time like the server.
  const rows = [];
  for (const [index, scenario] of scenarios.entries()) {
    const problem = problems[scenario.problem];
    assert(problem !== undefined, `${scenario.id}'s problem is listed`);
    const { report } = readJson(
      new URL(`${scenario.id}.json.gz`, BASELINE),
      BaselineSchema,
      true,
    );
    const recording = digest(report);
    const triage = await classifyWith(
      endpoint,
      prompts.priority,
      { text: report.message, recording: digestText(recording) },
      settings,
    );
    const started = performance.now();
    const title = await titleWith(endpoint, prompts.title, {
      text: report.message,
      screen: report.pageTitle,
    });
    const titleMs = Math.round(performance.now() - started);
    rows.push({ scenario, problem, report, recording, triage, title, titleMs });
    process.stderr.write(`\r${index + 1}/${scenarios.length}`);
  }
  process.stderr.write("\n");

  // Metrics over the answered ones outside the groups, misses ranked by the
  // decision's costs.
  const answered = rows.flatMap((row) =>
    row.triage.ok && row.scenario.evalGroup === undefined
      ? [{ ...row, result: row.triage.value }]
      : [],
  );
  const grouped = rows.filter(
    ({ scenario }) => scenario.evalGroup !== undefined,
  );
  const metrics = modelMetrics(
    answered.map(({ problem, result }) => ({
      truth: problem.priority,
      probabilities: result.probabilities,
      outsideMass: result.outsideMass,
    })),
  );
  const misses = answered
    .filter(({ problem, result }) => problem.priority !== result.priority)
    .toSorted((a, b) => {
      const cost =
        COSTS[b.problem.priority][b.result.priority] -
        COSTS[a.problem.priority][a.result.priority];
      return cost !== 0
        ? cost
        : a.result.probabilities[a.problem.priority] -
            b.result.probabilities[b.problem.priority];
    });
  function mean(values: number[]): number {
    return Math.round(
      values.reduce((sum, value) => sum + value, 0) /
        Math.max(values.length, 1),
    );
  }
  const latency = `mean latency: triage ${mean(answered.map(({ result }) => result.latencyMs))} ms (${settings.variants} calls), title ${mean(rows.map(({ titleMs }) => titleMs))} ms`;
  function shares(probabilities: Probabilities): string {
    return PRIORITIES.map(
      (level) => `${level.charAt(0)} ${probabilities[level].toFixed(2)}`,
    ).join(" ");
  }
  function contextLine({
    screen,
    steps,
    requests,
    consoleErrors,
  }: Digest): string {
    return cell(
      `${screen}, ${steps.length} steps, ${consoleErrors.length} errors, ${requests.length} failed/slow requests`,
    );
  }

  // The report: summary, the worst misses with what the model saw, every row.
  const md = [
    "# Triage and title eval on the demo scenarios",
    "",
    `Generated by \`pnpm eval:triage --scenarios\` on ${Temporal.Now.plainDateISO().toString()}: ${endpoint.model} @ ${endpoint.baseUrl}, ${settings.variants} variants, T = ${settings.temperature}. Expected = the scenario's problem priority in seed/scenarios.json (in the metrics it takes ONIS's place). Probabilities: K Kritická, V Vysoká, S Střední, N Nízká.`,
    "",
    `${answered.length} of ${rows.length - grouped.length} answered (${grouped.length} follow-ups and user mistakes apart, below); ${latency}.`,
    "",
    "```",
    ...metrics,
    "```",
    "",
    `## Worst misses (${misses.length})`,
    "",
    ...misses
      .slice(0, 15)
      .flatMap(({ scenario, problem, result, recording, report }) => [
        `- **${scenario.id}** expected ${problem.priority}, got ${result.priority} (${shares(result.probabilities)}); ${problem.kind}: ${problem.title}`,
        `  - text: ${cell(report.message)}`,
        `  - digest: ${cell(digestText(recording))}`,
      ]),
    "",
    `## Follow-ups and user mistakes (${grouped.length}, not in the metrics)`,
    "",
    ...grouped.map(({ scenario, problem, triage }) => {
      const suggested = triage.ok ? triage.value.priority : "no answer";
      return `- **${scenario.id}** ${scenario.evalGroup ?? ""}: expected ${problem.priority}, got ${suggested}; ${cell(scenario.text)}`;
    }),
    "",
    "## All scenarios",
    "",
    "| id | expected | suggested | probabilities | title | triage ms | title ms | context | text |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      ({ scenario, problem, triage, title, titleMs, recording, report }) => {
        // A miss in bold.
        const mark =
          triage.ok && triage.value.priority !== problem.priority ? "**" : "";
        const suggested = triage.ok
          ? `${mark}${triage.value.priority}${mark} | ${shares(triage.value.probabilities)} `
          : `no answer: ${cell(triage.error)} | `;
        return `| ${scenario.id} | ${problem.priority} (${problem.kind}) | ${suggested}| ${cell(title.ok ? title.value : `no title: ${title.error}`)} | ${triage.ok ? triage.value.latencyMs : ""} | ${titleMs} | ${contextLine(recording)} | ${cell(report.message)} |`;
      },
    ),
    "",
  ];
  writeFileSync(REPORT, md.join("\n"));
  console.log(
    [
      latency,
      ...metrics,
      `worst misses: ${misses
        .slice(0, 10)
        .map(
          ({ scenario, problem, result }) =>
            `${scenario.id} ${problem.priority}→${result.priority}`,
        )
        .join(", ")}`,
      `apart: ${grouped
        .map(
          ({ scenario, problem, triage }) =>
            `${scenario.id} ${problem.priority}→${triage.ok ? triage.value.priority : "?"}`,
        )
        .join(", ")}`,
      `wrote ${REPORT.pathname}`,
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      split: { type: "string", default: "dev" },
      "base-url": { type: "string" },
      model: { type: "string" },
      "api-key-env": { type: "string" },
      variants: { type: "string" },
      temperature: { type: "string" },
      fit: { type: "boolean", default: false },
      scenarios: { type: "boolean", default: false },
    },
  });
  // The saved language model, also when it is not in use.
  const saved = await savedEndpoint();
  const keyVar = values["api-key-env"];
  const endpoint = {
    baseUrl: values["base-url"] ?? saved.llmUrl,
    model: values.model ?? saved.llmModel,
    // oxlint-disable-next-line no-restricted-properties -- a CLI flag names the variable; the server never reads it
    apiKey: keyVar === undefined ? saved.llmKey : (process.env[keyVar] ?? ""),
    timeoutMs: saved.llmTimeoutMs,
  };
  const prompts = { priority: saved.priorityPrompt, title: saved.titlePrompt };
  const variants = Math.round(numberFlag(values.variants, VARIANTS));
  const temperature = numberFlag(
    values.temperature,
    temperatureFor(endpoint.model),
  );
  if (values.scenarios) {
    await evalScenarios(endpoint, prompts, { variants, temperature });
    return;
  }
  const [path] = positionals;
  // --fit needs both sets: it fits on dev and reports on test.
  const split = values.fit ? "all" : values.split;
  if (path === undefined || !["dev", "test", "all"].includes(split)) {
    console.error(
      "Usage: pnpm eval:triage <tickets.csv> [--split dev|test|all] [--base-url <url>] [--model <id>] [--api-key-env <VAR>] [--variants <K>] [--temperature <T>] [--fit]\n       pnpm eval:triage --scenarios [--base-url <url>] [--model <id>] [--api-key-env <VAR>] [--variants <K>] [--temperature <T>]",
    );
    process.exit(2);
  }
  const tickets = readTickets(path).filter(
    (ticket) => split === "all" || isTest(ticket.text) === (split === "test"),
  );
  console.log(
    `${tickets.length} tickets (${split} split) from ${path}; model ${endpoint.model} @ ${endpoint.baseUrl}; ${variants} variants, T = ${temperature}`,
  );

  const answered: Answered[] = [];
  const results: Scored[] = [];
  let latencyMs = 0;
  // Failure reasons with their counts: one broken setting fails them all.
  const failures = new Map<string, number>();
  for (const [index, ticket] of tickets.entries()) {
    const result = await classifyWith(
      endpoint,
      prompts.priority,
      { text: ticket.text, recording: ticketRecording(ticket) },
      { variants, temperature },
    );
    process.stderr.write(`\r${index + 1}/${tickets.length}`);
    if (!result.ok) {
      failures.set(result.error, (failures.get(result.error) ?? 0) + 1);
      continue;
    }
    const { probabilities, outsideMass, variantLogprobs } = result.value;
    latencyMs += result.value.latencyMs;
    answered.push({
      truth: ticket.priority,
      test: isTest(ticket.text),
      variantLogprobs,
      outsideMass,
    });
    results.push({ truth: ticket.priority, probabilities, outsideMass });
  }
  process.stderr.write("\n");
  for (const [reason, count] of failures) {
    console.log(`${count} × no answer: ${reason}`);
  }
  console.log(
    `mean latency per report ${Math.round(latencyMs / Math.max(results.length, 1))} ms (${variants} calls)`,
  );

  if (!values.fit) {
    console.log(
      `\nModel vs. ONIS (${results.length} rated, ${tickets.length - results.length} without an answer)`,
    );
    console.log(modelMetrics(results).join("\n"));
  } else {
    const dev = answered.filter(({ test }) => !test);
    const test = answered.filter(({ test }) => test);
    console.log(
      `\nFitted on ${dev.length} dev tickets, scored on ${test.length} test tickets`,
    );
    // What fewer calls would give, so K can be chosen on the numbers.
    console.log("  variants   fitted T   test log loss T=1 / fitted");
    for (let k = 1; k <= variants; k++) {
      const t = fitTemperature(dev, k);
      console.log(
        `  ${String(k).padStart(8)} ${t.toFixed(2).padStart(10)}   ${logLoss(rescore(test, { variants: k, temperature: 1 })).toFixed(3)} / ${logLoss(rescore(test, { variants: k, temperature: t })).toFixed(3)}`,
      );
    }
    const fitted = fitTemperature(dev, variants);
    for (const [title, settings] of [
      ["(a) 1 variant, T = 1 (uncalibrated)", { variants: 1, temperature: 1 }],
      [`(b) ${variants} variants, T = 1`, { variants, temperature: 1 }],
      [
        `(c) ${variants} variants, fitted T = ${fitted.toFixed(2)}`,
        { variants, temperature: fitted },
      ],
    ] as const) {
      console.log(`\n${title}, test split`);
      console.log(modelMetrics(rescore(test, settings)).join("\n"));
    }
  }

  const rated = tickets.flatMap((ticket) =>
    ticket.reporterPriority === null
      ? []
      : [{ truth: ticket.priority, suggested: ticket.reporterPriority }],
  );
  if (rated.length > 0) {
    console.log(
      `\nReporter vs. ONIS, the baseline to beat (${rated.length} tickets with a reporter priority)`,
    );
    console.log(labelMetrics(rated).join("\n"));
  }
}

await main();

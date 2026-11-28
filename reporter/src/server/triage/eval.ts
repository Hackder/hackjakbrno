import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { savedEndpoint } from "../state.ts";
import { classifyWith } from "./classify.ts";
import { PRIORITIES, type Priority, type Probabilities } from "./decision.ts";

// The eval runner (error-categorization.md, section 9):
//
//   pnpm eval:triage <tickets.csv> [--split dev|test|all]
//     [--base-url <url>] [--model <id>] [--api-key-env <VAR>]
//
// Runs every ticket through the same classify + decision code as the
// server, with the model saved in the portal (data/reporter.db) unless
// overridden; the prompt is always the saved one. The key comes from an
// environment variable, so it stays out of the shell history. It compares
// the suggestion with the priority ONIS gave. CSV
// columns: `text`, `priority` (ONIS's final priority, a Czech level name),
// optional `module`, optional `reporter_priority`. Evaluate on real
// historical tickets (D8); eval-format-example.csv only shows the format.
// The split is by a hash of the text, so a ticket stays in its set: tune
// the prompt and the costs on dev, report the final numbers on test.

/** Share of tickets in the held-out test set. */
const TEST_SHARE = 0.3;

interface Ticket {
  text: string;
  module: string;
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

function readTickets(path: string): Ticket[] {
  const [header, ...rows] = parseCsv(
    readFileSync(path, "utf8").replace(/^﻿/u, ""),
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
    const priority = priorityOf(cell("priority"), where);
    if (priority === null) {
      throw new Error(`${where}: no priority`);
    }
    return {
      text: cell("text"),
      module: cell("module"),
      priority,
      reporterPriority: priorityOf(cell("reporter_priority"), where),
    };
  });
}

function isTest(text: string): boolean {
  const [byte = 0] = createHash("sha256").update(text).digest();
  return byte < TEST_SHARE * 256;
}

/** Accuracy, under-/over-prioritization and the confusion matrix. */
function printLabelMetrics(
  pairs: { truth: Priority; suggested: Priority }[],
): void {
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
  console.log(`  accuracy             ${ratio(correct, n)}`);
  console.log(
    `  under-prioritized    ${ratio(under, n)}   (suggested lower than ONIS: the safety metric)`,
  );
  console.log(`  over-prioritized     ${ratio(over, n)}`);
  console.log("  confusion (rows: ONIS, columns: suggested)");
  console.log(
    `  ${"".padEnd(10)}${PRIORITIES.map((p) => p.padStart(10)).join("")}`,
  );
  for (const [index, row] of confusion.entries()) {
    console.log(
      `  ${(PRIORITIES[index] ?? "").padEnd(10)}${row.map((c) => String(c).padStart(10)).join("")}`,
    );
  }
}

function ratio(count: number, total: number): string {
  const share = total === 0 ? 0 : count / total;
  return `${String(count).padStart(4)} / ${total} (${(share * 100).toFixed(1)} %)`;
}

/** Log loss, Brier score, calibration of the top level, outside mass. */
function printProbabilityMetrics(
  results: {
    truth: Priority;
    probabilities: Probabilities;
    outsideMass: number;
  }[],
): void {
  let logLoss = 0;
  let brier = 0;
  let outside = 0;
  let argmaxCorrect = 0;
  const bins = [0.25, 0.4, 0.6, 0.8, 0.9, 1].map((upper) => ({
    upper,
    count: 0,
    confidence: 0,
    correct: 0,
  }));
  for (const { truth, probabilities, outsideMass } of results) {
    logLoss -= Math.log(Math.max(probabilities[truth], 1e-12));
    for (const level of PRIORITIES) {
      brier += (probabilities[level] - (level === truth ? 1 : 0)) ** 2;
    }
    outside += outsideMass;
    const top = PRIORITIES.reduce((best, level) =>
      probabilities[level] > probabilities[best] ? level : best,
    );
    const bin = bins.find(({ upper }) => probabilities[top] <= upper);
    if (bin !== undefined) {
      bin.count++;
      bin.confidence += probabilities[top];
      bin.correct += top === truth ? 1 : 0;
    }
    argmaxCorrect += top === truth ? 1 : 0;
  }
  const n = Math.max(results.length, 1);
  console.log(
    `  accuracy (most likely level, before the decision step) ${ratio(argmaxCorrect, results.length)}`,
  );
  console.log(`  log loss             ${(logLoss / n).toFixed(3)}`);
  console.log(
    `  Brier score          ${(brier / n).toFixed(3)}   (sum over the 4 levels; 0 is perfect, 2 the worst)`,
  );
  console.log(
    `  mean outside mass    ${(outside / n).toFixed(4)}   (should be near 0)`,
  );
  console.log("  calibration of the most likely level");
  console.log("    top p up to   tickets   mean p   correct");
  for (const bin of bins) {
    if (bin.count > 0) {
      console.log(
        `    ${bin.upper.toFixed(2).padStart(11)} ${String(bin.count).padStart(9)} ${(bin.confidence / bin.count).toFixed(3).padStart(8)} ${(bin.correct / bin.count).toFixed(3).padStart(9)}`,
      );
    }
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      split: { type: "string", default: "dev" },
      "base-url": { type: "string" },
      model: { type: "string" },
      "api-key-env": { type: "string" },
    },
  });
  const [path] = positionals;
  const split = values.split;
  if (path === undefined || !["dev", "test", "all"].includes(split)) {
    console.error(
      "Usage: pnpm eval:triage <tickets.csv> [--split dev|test|all] [--base-url <url>] [--model <id>] [--api-key-env <VAR>]",
    );
    process.exit(2);
  }
  const tickets = readTickets(path).filter(
    (ticket) => split === "all" || isTest(ticket.text) === (split === "test"),
  );
  const saved = await savedEndpoint();
  const keyVar = values["api-key-env"];
  const endpoint = {
    ...saved,
    baseUrl: values["base-url"] ?? saved.baseUrl,
    model: values.model ?? saved.model,
    // oxlint-disable-next-line no-restricted-properties -- a CLI flag names the variable; the server never reads it
    apiKey: keyVar === undefined ? saved.apiKey : (process.env[keyVar] ?? ""),
  };
  console.log(
    `${tickets.length} tickets (${split} split) from ${path}; model ${endpoint.model} @ ${endpoint.baseUrl}`,
  );

  const results: {
    truth: Priority;
    suggested: Priority;
    probabilities: Probabilities;
    outsideMass: number;
  }[] = [];
  // Failure reasons with their counts: one broken setting fails them all.
  const failures = new Map<string, number>();
  for (const [index, ticket] of tickets.entries()) {
    // Historical tickets carry no recording, only the module at most.
    const result = await classifyWith(endpoint, ticket.text, {
      screen: ticket.module,
      url: "",
      recording: null,
    });
    process.stderr.write(`\r${index + 1}/${tickets.length}`);
    if (!result.ok) {
      failures.set(result.error, (failures.get(result.error) ?? 0) + 1);
      continue;
    }
    results.push({
      truth: ticket.priority,
      suggested: result.value.priority,
      probabilities: result.value.probabilities,
      outsideMass: result.value.outsideMass,
    });
  }
  process.stderr.write("\n");
  for (const [reason, count] of failures) {
    console.log(`${count} × no answer: ${reason}`);
  }

  console.log(
    `\nModel vs. ONIS (${results.length} rated, ${tickets.length - results.length} without an answer)`,
  );
  printLabelMetrics(results);
  printProbabilityMetrics(results);

  const rated = tickets.flatMap((ticket) =>
    ticket.reporterPriority === null
      ? []
      : [{ truth: ticket.priority, suggested: ticket.reporterPriority }],
  );
  if (rated.length > 0) {
    console.log(
      `\nReporter vs. ONIS, the baseline to beat (${rated.length} tickets with a reporter priority)`,
    );
    printLabelMetrics(rated);
  }
}

await main();

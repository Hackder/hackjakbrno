import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import { processEnv } from "./config.ts";
import { writeReport } from "./report.ts";
import { statusText, summarize } from "./status.ts";

// The night's entry point, token-free except for the Claude calls it makes:
// runs run.ts in one run dir (restarted with a new seed when it exits, up
// to 5 times), checks it is alive every 3 min, and every 15 min, only when
// there are new finding signatures, pauses it (the ports are free for
// replays) and wakes `claude -p` with fix.md in the nightly-fixes worktree.
// At the end: the report, then one Opus call with morning.md.
//
//   node src/watch.ts [--hours 8] [--run-dir DIR] [--deepseek-budget 100]
//     [--model qwen|deepseek] [--claude-calls 20] [--claude-bin claude]
//     [--fix-every 15]

const { values } = parseArgs({
  options: {
    hours: { type: "string", default: "8" },
    "run-dir": { type: "string" },
    "deepseek-budget": { type: "string", default: "100" },
    /** The runner's --model: one model for every episode instead of the mix. */
    model: { type: "string" },
    "claude-calls": { type: "string", default: "20" },
    "claude-bin": { type: "string", default: "claude" },
    /** Minutes between looks at new signatures. */
    "fix-every": { type: "string", default: "15" },
  },
});
const root = resolve(import.meta.dirname, "../..");
const worktree = resolve(root, "../hackjakbrno-nightly-fixes");
const runDir = resolve(
  values["run-dir"] ??
    join(
      import.meta.dirname,
      "../out",
      Temporal.Now.plainDateTimeISO()
        .round("second")
        .toString()
        .replaceAll(":", "-"),
    ),
);
mkdirSync(runDir, { recursive: true });
const files = {
  pause: join(runDir, "PAUSE"),
  paused: join(runDir, "PAUSED"),
  episodes: join(runDir, "episodes.jsonl"),
  notes: join(runDir, "claude-notes.md"),
};
const end = Temporal.Now.instant().add({
  milliseconds: Math.round(Number(values.hours) * 3_600_000),
});
const claudeCap = Number(values["claude-calls"]);
// The child processes find this Node (26) first, the replays too.
const childEnv = {
  ...processEnv,
  PATH: `${dirname(process.execPath)}${delimiter}${processEnv.PATH ?? ""}`,
};

function log(message: string) {
  const line = `${Temporal.Now.instant().toString()} ${message}`;
  console.log(line);
  appendFileSync(join(runDir, "watch.log"), `${line}\n`);
}

function minutesLeft(): number {
  return Temporal.Now.instant().until(end).total("minutes");
}

// The runner, restarted on exit while there is time.
let runner: ChildProcess | undefined;
let runnerStartedAt = Temporal.Now.instant();
let restarts = 0;
let stopping = false;
function startRunner() {
  const seed = Math.floor(Math.random() * 1_000_000_000);
  const output = openSync(join(runDir, "runner.log"), "a");
  runnerStartedAt = Temporal.Now.instant();
  const child = spawn(
    process.execPath,
    [
      join(import.meta.dirname, "run.ts"),
      "--run-dir",
      runDir,
      "--hours",
      String(minutesLeft() / 60),
      "--seed",
      String(seed),
      "--deepseek-budget",
      values["deepseek-budget"],
      ...(values.model === undefined ? [] : ["--model", values.model]),
    ],
    { cwd: root, env: childEnv, stdio: ["ignore", output, output] },
  );
  runner = child;
  log(`runner started (pid ${String(child.pid)}, seed ${String(seed)})`);
  child.once("exit", (code, signal) => {
    log(`runner exited (${String(code ?? signal)})`);
    if (stopping || minutesLeft() <= 1) {
      return;
    }
    if (restarts >= 5) {
      log("runner restarted 5 times already: not again");
      return;
    }
    restarts++;
    startRunner();
  });
}

function runnerAlive(): boolean {
  return runner?.exitCode === null && runner.signalCode === null;
}

/**
 * `claude -p` with `prompt` on stdin, capped in time; its output goes to
 * claude-notes.md. Whether it finished well.
 */
async function callClaude(options: {
  title: string;
  prompt: string;
  model: string;
  cwd: string;
  tools: string[];
  timeoutMin: number;
}): Promise<boolean> {
  log(`claude (${options.model}): ${options.title}`);
  const child = spawn(
    values["claude-bin"],
    [
      "-p",
      "--model",
      options.model,
      "--max-turns",
      "80",
      "--permission-mode",
      "dontAsk",
      "--add-dir",
      root,
      runDir,
      "--allowedTools",
      ...options.tools,
    ],
    { cwd: options.cwd, env: childEnv, stdio: ["pipe", "pipe", "pipe"] },
  );
  child.stdin.end(options.prompt);
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  const timer = setTimeout(() => {
    child.kill("SIGTERM");
  }, options.timeoutMin * 60_000);
  const started = Temporal.Now.instant();
  const code = await new Promise<number | null>((done) => {
    child.once("exit", done);
    child.once("error", (error) => {
      output += String(error);
      done(-1);
    });
  });
  clearTimeout(timer);
  const timedOut =
    started.until(Temporal.Now.instant()).total("minutes") >=
    options.timeoutMin;
  const ok = code === 0 && !timedOut;
  const outcome = timedOut ? "timed out" : `exit ${String(code)}`;
  appendFileSync(
    files.notes,
    `\n## ${Temporal.Now.instant().toString()} ${options.title} (${options.model}, ${outcome})\n\n${output}\n`,
  );
  log(`claude: ${outcome}`);
  return ok;
}

/** The nightly-fixes worktree beside the checkout, from origin/main when new. */
function ensureWorktree() {
  if (existsSync(worktree)) {
    return;
  }
  spawnSync("git", ["fetch", "origin"], { cwd: root, stdio: "inherit" });
  const branch = spawnSync(
    "git",
    ["rev-parse", "--verify", "--quiet", "refs/heads/nightly-fixes"],
    { cwd: root },
  );
  const args =
    branch.status === 0
      ? ["worktree", "add", worktree, "nightly-fixes"]
      : ["worktree", "add", "-b", "nightly-fixes", worktree, "origin/main"];
  const added = spawnSync("git", args, { cwd: root, stdio: "inherit" });
  if (added.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed`);
  }
}

/** Pauses the runner, wakes Claude on the new signatures, resumes. */
async function fixSession(since: string) {
  writeFileSync(files.pause, since);
  log("PAUSE: waiting for the runner to finish its episode");
  // An episode takes minutes (a probe longer); a dead runner frees the ports too.
  for (let waited = 0; waited < 360 && runnerAlive(); waited++) {
    if (existsSync(files.paused)) {
      break;
    }
    await sleep(5000);
  }
  try {
    ensureWorktree();
    const summary = summarize([runDir], since);
    const findings = summary.newSignatures.map(({ first, count }) =>
      JSON.stringify({ count, ...first }),
    );
    const prompt = [
      readFileSync(join(import.meta.dirname, "../fix.md"), "utf8"),
      "## This call",
      "",
      `- Run dir: ${runDir}`,
      `- Main checkout (replay from here, never edit it): ${root}`,
      `- Your worktree (branch nightly-fixes, cwd): ${worktree}`,
      `- Replay: node ${join(root, "nightly/src/run.ts")} --replay <seed> --model <model>`,
      "",
      "## Status",
      "",
      "```",
      statusText(runDir, since),
      "```",
      "",
      "## New signatures (count, then the first finding)",
      "",
      "```jsonl",
      ...findings,
      "```",
    ].join("\n");
    return await callClaude({
      title: `fix: ${String(findings.length)} new signatures since ${since}`,
      prompt,
      model: "sonnet",
      cwd: worktree,
      tools: [
        "Read",
        "Grep",
        "Glob",
        "Edit",
        "Write",
        "Bash(git *)",
        "Bash(node *)",
        "Bash(pnpm *)",
      ],
      timeoutMin: 25,
    });
  } catch (error) {
    log(`fix session failed: ${String(error)}`);
    return false;
  } finally {
    rmSync(files.pause, { force: true });
    log("PAUSE removed");
  }
}

process.once("SIGINT", () => {
  stopping = true;
  runner?.kill("SIGTERM");
  process.exit(130);
});

log(`watch: ${runDir}, until ${end.toString()}`);
rmSync(files.pause, { force: true });
startRunner();
let lastAlive = Temporal.Now.instant();
let lastFix = Temporal.Now.instant();
let since = Temporal.Now.instant().toString();
let claudeCalls = 0;
let claudeFailures = 0;
while (minutesLeft() > 0) {
  await sleep(15_000);
  const now = Temporal.Now.instant();

  // Alive: a runner with no episode for 30 min (not paused) hangs.
  if (lastAlive.until(now).total("minutes") >= 3) {
    lastAlive = now;
    const lastEpisode = existsSync(files.episodes)
      ? Temporal.Instant.fromEpochMilliseconds(
          Math.round(statSync(files.episodes).mtimeMs),
        )
      : runnerStartedAt;
    const latest =
      Temporal.Instant.compare(lastEpisode, runnerStartedAt) > 0
        ? lastEpisode
        : runnerStartedAt;
    const idleMin = latest.until(now).total("minutes");
    log(
      `alive: runner ${runnerAlive() ? "running" : "not running"}, last episode or start ${String(Math.round(idleMin))} min ago`,
    );
    if (runnerAlive() && !existsSync(files.pause) && idleMin > 30) {
      log("runner hangs: stopping it (it restarts)");
      runner?.kill("SIGTERM");
    }
  }

  // Fixes: only new signatures wake Claude.
  if (lastFix.until(now).total("minutes") >= Number(values["fix-every"])) {
    lastFix = now;
    const fresh = summarize([runDir], since).newSignatures.length;
    if (fresh > 0 && claudeCalls < claudeCap && claudeFailures < 2) {
      claudeCalls++;
      const snapshot = since;
      since = now.toString();
      claudeFailures = (await fixSession(snapshot)) ? 0 : claudeFailures + 1;
      if (claudeFailures >= 2) {
        log("2 Claude calls failed in a row: no more fix sessions");
      }
    }
  }
}

// The end: the runner stops, the report, the morning write-up.
stopping = true;
if (runnerAlive()) {
  const exited = new Promise((done) => runner?.once("exit", done));
  runner?.kill("SIGTERM");
  await exited;
}
const summaryPath = writeReport([runDir]);
log(`report: ${summaryPath}`);
await callClaude({
  title: "morning",
  prompt: [
    readFileSync(join(import.meta.dirname, "../morning.md"), "utf8"),
    "",
    `- Run dir: ${runDir} (summary.md, claude-notes.md, findings.jsonl, episodes.jsonl)`,
    `- Main checkout: ${root}`,
    `- Fixes branch: nightly-fixes (worktree ${worktree})`,
  ].join("\n"),
  model: "opus",
  cwd: root,
  tools: ["Read", "Grep", "Glob", "Write", "Bash(git *)"],
  timeoutMin: 30,
});
log("watch: done");
process.exit(0);

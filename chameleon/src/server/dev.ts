// `pnpm dev:server`: runs main.ts and restarts it when a server/shared source
// file changes or when it exits for any other reason (crash, killed), unlike
// `node --watch`, which waits for a file change after a crash. Everything the
// server prints is copied, timestamped, to data/server.log (gitignored), so
// a crash is visible even when the dev server runs in the background.
import { type ChildProcess, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, watch } from "node:fs";
import { resolve } from "node:path";

const packageRoot = resolve(import.meta.dirname, "../..");
const logPath = resolve(packageRoot, "data/server.log");
mkdirSync(resolve(packageRoot, "data"), { recursive: true });

function log(text: string): void {
  const time = Temporal.Now.plainDateTimeISO().round("second").toString();
  const lines = text
    .trimEnd()
    .split("\n")
    .map((line) => `[${time}] ${line}\n`)
    .join("");
  process.stdout.write(lines);
  appendFileSync(logPath, lines);
}

let child: ChildProcess | null = null;
let stopping = false;
let sourceChanged = false;
let restartTimer: NodeJS.Timeout | undefined;

function start(): void {
  const startedAt = Temporal.Now.instant();
  const server = spawn(
    process.execPath,
    ["--env-file-if-exists=.env", "src/server/main.ts"],
    { cwd: packageRoot, stdio: ["ignore", "pipe", "pipe"] },
  );
  server.stdout.on("data", (chunk) => log(String(chunk)));
  server.stderr.on("data", (chunk) => log(String(chunk)));
  server.on("exit", (code, signal) => {
    child = null;
    if (stopping) {
      process.exit(0);
    }
    if (sourceChanged) {
      sourceChanged = false;
      start();
      return;
    }
    // A server that dies right after starting (syntax error, port taken)
    // is retried less often, so the log is not flooded.
    const ranMs = startedAt.until(Temporal.Now.instant()).total("milliseconds");
    const delayMs = ranMs < 5000 ? 5000 : 500;
    log(
      `Server exited (${signal ?? `code ${String(code)}`}), restarting in ${String(delayMs)} ms. Log: ${logPath}`,
    );
    restartTimer = setTimeout(start, delayMs);
  });
  child = server;
}

// Restart on source changes (debounced: editors and formatters touch several files).
let changeTimer: NodeJS.Timeout | undefined;
for (const folder of ["src/server", "src/shared"]) {
  watch(resolve(packageRoot, folder), { recursive: true }, (_event, file) => {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      log(`Change in ${folder}/${file ?? ""}, restarting.`);
      if (child === null) {
        clearTimeout(restartTimer);
        start();
      } else {
        sourceChanged = true;
        child.kill();
      }
    }, 150);
  });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    stopping = true;
    if (child === null) {
      process.exit(0);
    }
    child.kill();
  });
}

log(`Dev server runner started (pid ${String(process.pid)}).`);
start();

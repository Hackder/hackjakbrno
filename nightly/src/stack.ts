import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import { z } from "zod/v4";

import { config, processEnv } from "./config.ts";

// The apps the demo needs, on this run's own data: Chameleon (dev: Vite on
// 5173, API on 5180), the reporter portal (production start), the fake
// ALVAO and the run's own IRIS container. Nothing already listening is
// touched: a taken port stops the run.

const root = resolve(import.meta.dirname, "../..");

/** Whether something accepts connections on the port (IPv4 or IPv6 loopback). */
async function listening(port: number): Promise<boolean> {
  const answers = await Promise.all(
    ["127.0.0.1", "::1"].map(
      async (host) =>
        new Promise<boolean>((done) => {
          const socket = connect({ host, port });
          socket.once("connect", () => {
            socket.destroy();
            done(true);
          });
          socket.once("error", () => done(false));
        }),
    ),
  );
  return answers.includes(true);
}

/** Fails with whom to ask when a port the stack needs is in use. */
async function assertPortsFree(): Promise<void> {
  const taken = [];
  for (const { port, app } of config.ports) {
    if (await listening(port)) {
      taken.push(`${String(port)} (${app})`);
    }
  }
  if (taken.length > 0) {
    throw new Error(
      `Ports in use: ${taken.join(", ")}. The nightly run starts its own apps and never stops anyone else's: ask whoever runs them (on the Mac, Juraj; on the WSL, Samko) to stop their dev servers, then start again.`,
    );
  }
}

/**
 * Stops what an earlier runner on this data started and did not stop (it
 * was killed): the process groups in its pid file, then waits for the ports.
 */
async function stopLeftovers(pidFile: string): Promise<void> {
  if (!existsSync(pidFile)) {
    return;
  }
  for (const pid of readFileSync(pidFile, "utf8").split("\n").filter(Boolean)) {
    try {
      process.kill(-Number(pid), "SIGTERM");
    } catch {
      // Already gone.
    }
  }
  rmSync(pidFile);
  for (let tries = 0; tries < 60; tries++) {
    const busy = await Promise.all(
      config.ports.map(async ({ port }) => listening(port)),
    );
    if (!busy.includes(true)) {
      return;
    }
    await sleep(500);
  }
}

/** Builds the extension for production and returns the folder to load. */
export function buildExtension(): string {
  const built = spawnSync(
    "pnpm",
    ["--filter", "@hack/reporter", "exec", "wxt", "build"],
    { cwd: root, stdio: "inherit" },
  );
  if (built.status !== 0) {
    throw new Error("wxt build failed");
  }
  const dist = join(root, "reporter/dist/extension");
  const folder = readdirSync(dist).find(
    (name) =>
      !name.endsWith("-dev") && existsSync(join(dist, name, "manifest.json")),
  );
  if (folder === undefined) {
    throw new Error(`No production build in ${dist}`);
  }
  return join(dist, folder);
}

const IrisAnswerSchema = z.object({
  status: z.object({ errors: z.array(z.object({ error: z.string() })) }),
});

/** Runs one SQL statement in the run's IRIS (the Atelier REST API, as the reporter does). */
async function irisSql(query: string): Promise<void> {
  const response = await fetch(
    `${config.iris.url}/api/atelier/v1/USER/action/query`,
    {
      method: "POST",
      headers: {
        Authorization: config.iris.auth,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(60_000),
    },
  );
  const [error] = IrisAnswerSchema.parse(await response.json()).status.errors;
  if (error !== undefined) {
    throw new Error(`IRIS: ${error.error}`);
  }
}

function docker(...args: string[]): string {
  const result = spawnSync("docker", args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(" ")}: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

/**
 * Starts the run's IRIS container, or creates it from the demo's image
 * when there is none or the image changed; makes reporter/iris/setup.sql's
 * tables (the image may predate running it itself) and empties them, so
 * the reporter indexes its own reports and manuals (`resetIrisFlags`).
 * The demo's container is never touched.
 */
async function startIris(): Promise<void> {
  const { image, container, url } = config.iris;
  const imageId = docker("image", "inspect", "-f", "{{.Id}}", image);
  const current = spawnSync(
    "docker",
    ["container", "inspect", "-f", "{{.Image}}", container],
    { encoding: "utf8" },
  ).stdout.trim();
  if (current === imageId) {
    docker("start", container);
  } else {
    if (current !== "") {
      // A stop, not rm -f: IRIS loses its latest writes when killed.
      docker("stop", container);
      docker("rm", container);
    }
    docker(
      "run",
      "-d",
      "--name",
      container,
      "--stop-timeout",
      "60",
      "-p",
      `127.0.0.1:${new URL(url).port}:52773`,
      image,
    );
  }
  const deadline = Temporal.Now.instant().add({
    milliseconds: config.timeouts.irisMs,
  });
  while (
    !(await irisSql("SELECT 1").then(
      () => true,
      () => false,
    ))
  ) {
    if (Temporal.Instant.compare(Temporal.Now.instant(), deadline) > 0) {
      throw new Error(`IRIS (${container}) not answering; see docker logs`);
    }
    await sleep(1000);
  }
  const setup = readFileSync(join(root, "reporter/iris/setup.sql"), "utf8");
  const statements = setup
    .split(/^go$/m)
    .map((part) => part.trim())
    .filter(Boolean);
  for (const statement of statements) {
    try {
      await irisSql(statement);
    } catch (error) {
      // IRIS has no CREATE INDEX IF NOT EXISTS: an existing one is SQLCODE -324.
      if (!(error instanceof Error && error.message.includes("-324"))) {
        throw error;
      }
    }
  }
  for (const table of [
    "Similarity.Report",
    "Similarity.DocumentChunk",
    "Storage.Object",
  ]) {
    await irisSql(`DELETE FROM ${table}`);
  }
}

/** Marks a continued run's reports and manuals as not in IRIS, which was just emptied. */
function resetIrisFlags(reporterDb: string): void {
  if (!existsSync(reporterDb)) {
    return;
  }
  const db = new DatabaseSync(reporterDb);
  db.exec(`UPDATE reports SET similarity_indexed = 0;
    UPDATE documents SET iris_indexed = 0, iris_index_error = ''`);
  db.close();
}

const PendingSchema = z.object({
  left: z.number(),
  error: z.string().nullable(),
});

/**
 * Waits until the portal has every manual in IRIS, or fails with the
 * reason it left on them.
 */
export async function waitForIrisManuals(dataDir: string): Promise<void> {
  const db = new DatabaseSync(join(dataDir, "reporter/reporter.db"), {
    readOnly: true,
  });
  const pending = db.prepare(
    "SELECT COUNT(*) AS left, MAX(iris_index_error) AS error FROM documents WHERE iris_indexed = 0",
  );
  const deadline = Temporal.Now.instant().add({
    milliseconds: config.timeouts.irisMs,
  });
  try {
    for (;;) {
      const { left, error } = PendingSchema.parse(pending.get());
      if (left === 0) {
        return;
      }
      if (Temporal.Instant.compare(Temporal.Now.instant(), deadline) > 0) {
        throw new Error(
          `${String(left)} manuals not in IRIS: ${error === null || error === "" ? "no reason given" : error}`,
        );
      }
      await sleep(1000);
    }
  } finally {
    db.close();
  }
}

export interface Stack {
  /** Stops every app this stack started; resolves once they have exited. */
  stop: () => Promise<void>;
}

/**
 * Starts the three apps on data under `dataDir`, logs to `logDir`, and
 * resolves once each answers its health check. Their children stop with
 * this process; ones a killed runner left behind stop on the next start.
 */
export async function startStack(
  dataDir: string,
  logDir: string,
): Promise<Stack> {
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(logDir, { recursive: true });
  const pidFile = join(dataDir, "stack.pids");
  await stopLeftovers(pidFile);
  await assertPortsFree();
  await startIris();
  resetIrisFlags(join(dataDir, "reporter/reporter.db"));
  const apps = [
    {
      name: "chameleon",
      filter: "@hack/chameleon",
      script: "dev",
      env: { DB_PATH: join(dataDir, "chameleon.sqlite") },
      health: `${config.chameleonApi}/admin-api/faults`,
    },
    {
      name: "reporter",
      filter: "@hack/reporter",
      script: "start",
      env: { DATABASE_URL: `file:${join(dataDir, "reporter/reporter.db")}` },
      health: `${config.portalUrl}/health`,
    },
    {
      name: "alvao",
      filter: "@hack/alvao",
      script: "start",
      env: {
        ALVAO_DB: join(dataDir, "alvao.sqlite"),
        ALVAO_PORT: new URL(config.alvaoUrl).port,
      },
      health: `${config.alvaoUrl}/`,
    },
  ];
  const children: ChildProcess[] = [];
  function kill() {
    for (const child of children) {
      if (child.pid !== undefined && child.exitCode === null) {
        // The whole group: pnpm, its shell and the server under it.
        process.kill(-child.pid, "SIGTERM");
      }
    }
  }
  async function stop() {
    process.off("exit", kill);
    const exited = children.map(async (child) =>
      child.exitCode === null
        ? new Promise((done) => child.once("exit", done))
        : undefined,
    );
    kill();
    await Promise.all(exited);
    // The servers under pnpm may let go of their ports a moment later.
    await stopLeftovers(pidFile);
  }
  process.once("exit", kill);
  for (const app of apps) {
    const log = openSync(join(logDir, `${app.name}.log`), "a");
    children.push(
      spawn("pnpm", ["--filter", app.filter, app.script], {
        cwd: root,
        env: { ...processEnv, ...app.env },
        stdio: ["ignore", log, log],
        detached: true,
      }),
    );
  }
  writeFileSync(pidFile, children.map((child) => String(child.pid)).join("\n"));
  // Health: each answers 2xx, or the run stops with its log's name.
  const deadline = Temporal.Now.instant().add({
    milliseconds: config.timeouts.healthMs,
  });
  for (const [index, app] of apps.entries()) {
    for (;;) {
      if (children[index]?.exitCode !== null) {
        await stop();
        throw new Error(`${app.name} exited; see ${logDir}/${app.name}.log`);
      }
      const ok = await fetch(app.health).then(
        (response) => response.ok,
        () => false,
      );
      if (ok) {
        break;
      }
      if (Temporal.Instant.compare(Temporal.Now.instant(), deadline) > 0) {
        await stop();
        throw new Error(
          `${app.name} not healthy; see ${logDir}/${app.name}.log`,
        );
      }
      await sleep(500);
    }
  }
  // The run starts with no tickets.
  await fetch(`${config.alvaoUrl}/admin-api/reset-db`, { method: "POST" });
  return { stop };
}

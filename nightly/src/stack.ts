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
import { setTimeout as sleep } from "node:timers/promises";

import { config, processEnv } from "./config.ts";

// The apps the demo needs, on this run's own data: Chameleon (dev: Vite on
// 5173, API on 5180), the reporter portal (production start) and the fake
// ALVAO. Nothing already listening is touched: a taken port stops the run.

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

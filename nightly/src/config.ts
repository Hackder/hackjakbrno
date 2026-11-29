// The run's fixed facts: where everything listens, which model, how long
// to wait. The only module that reads the process environment.

import { existsSync } from "node:fs";
import { resolve } from "node:path";

// The keys (DEEPSEEK_API_KEY, JEV_API_KEY) come from the repo root's .env;
// variables already set in the environment win.
const dotenv = resolve(import.meta.dirname, "../../.env");
if (existsSync(dotenv)) {
  process.loadEnvFile(dotenv);
}
// oxlint-disable-next-line no-restricted-properties -- this is the env module
const env = process.env;

/** What the started apps inherit. */
export const processEnv = env;

export const config = {
  chameleonUrl: "http://localhost:5173",
  chameleonApi: "http://localhost:5180",
  portalUrl: "http://127.0.0.1:5190",
  /** The run's own fake ALVAO: tests never file into the shared one on 5191. */
  alvaoUrl: "http://localhost:5291",
  /** The fake ALVAO's application account (HTTP Basic). */
  alvaoAuth: `Basic ${btoa("reporter:reporter")}`,
  /** Fixed by the apps (the extension knows only 5173 and 5190). */
  ports: [
    { port: 5173, app: "Chameleon (Vite)" },
    { port: 5180, app: "Chameleon API" },
    { port: 5190, app: "reporter portal" },
    { port: 5291, app: "nightly's own fake ALVAO" },
  ],
  /** The portal's LLM (hint, title). Never logged. */
  deepseek: {
    url: "https://api.deepseek.com",
    // The id `pnpm eval:triage` ran with (reporter/seed/eval-report.md).
    llm: env.DEEPSEEK_MODEL ?? "deepseek-flash",
    key: env.DEEPSEEK_API_KEY ?? "",
  },
  /**
   * The decision model (System One, Jev) that sets the priority, as on the
   * demo portal. Never logged.
   */
  jev: {
    url: "https://api.typesafe.ai/v1",
    model: "jev-latest",
    key: env.JEV_API_KEY ?? "",
  },
  /**
   * The portal searches in InterSystems IRIS, as on stage, but in the run's
   * own container from the demo's image: test reports never reach the
   * demo's IRIS (reporter-iris on 52790).
   */
  iris: {
    image: "reporter-iris",
    container: "reporter-iris-nightly",
    url: "http://127.0.0.1:52791",
    auth: `Basic ${btoa("_SYSTEM:SYS")}`,
  },
  headed: env.HEADED === "1",
  // Generous: these mean "never came"; the stage limits (below) judge speed.
  timeouts: {
    /** A server coming up (the reporter's start pushes its schema first). */
    healthMs: 180_000,
    /** IRIS's container answering, and later every manual in its index. */
    irisMs: 300_000,
    /** One click or a screen appearing. */
    stepMs: 30_000,
    /** The automatic hint after the report window opens. */
    hintMs: 240_000,
    /** Odeslat until the ALVAO number shows. */
    sendMs: 120_000,
    /** The model's title and priority showing in the portal. */
    triageMs: 240_000,
    /**
     * The portal listing an earlier report as "stejná chyba": at once
     * normally, else the index's retry pass (every 5 minutes) plus margin.
     */
    sameErrorMs: 330_000,
  },
  /** What the pitch needs on stage; slower is a failed check. */
  stage: {
    /** The report window opening until the chemo hint shows. */
    hintMs: 10_000,
    /** Odeslat until the ALVAO number shows in the extension. */
    ticketMs: 15_000,
  },
};

/** Fails at start when a key the run needs is missing. */
export function assertKeys(): void {
  const missing = [
    ...(config.deepseek.key === "" ? ["DEEPSEEK_API_KEY"] : []),
    ...(config.jev.key === "" ? ["JEV_API_KEY"] : []),
  ];
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(" and ")}: put it in the repo root's .env (${dotenv}).`,
    );
  }
}

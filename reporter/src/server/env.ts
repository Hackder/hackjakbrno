import { existsSync, writeFileSync } from "node:fs";
import { z } from "zod/v4";
import { PASSWORD_HASH } from "./auth/password.ts";

// The only module that reads the process environment. Node loads `.env`
// into it (`--env-file-if-exists`, see package.json) before this runs.

export const envSchema = z.object({
  // Unset means production: the dev overlay, hot reload and the generated
  // .env need an explicit "development" (`pnpm dev`).
  NODE_ENV: z
    .enum(["development", "production"])
    .default("production")
    .describe("Deployment"),

  PORT: z.coerce.number().default(5190).describe("Port the app listens on"),

  // Loopback by default, so a dev server is not reachable from the network
  // unless asked for.
  HOST: z
    .string()
    .min(1)
    .default("127.0.0.1")
    .describe(
      "Address the app listens on: 127.0.0.1 only loopback, 0.0.0.0 every interface",
    ),

  DATABASE_URL: z
    .string()
    .default("file:./data/reporter.db")
    .describe("Database: a local libSQL/SQLite file"),

  PORTAL_URL: z
    .url()
    .default("http://127.0.0.1:5190")
    .describe(
      "Address of this portal as IT staff open it, for links in tickets",
    ),

  // ALVAO Service Desk, where every report becomes a ticket. The defaults
  // are the demo's fake ALVAO (alvao/ in the repository).
  ALVAO_URL: z
    .url()
    .default("http://127.0.0.1:5191/AlvaoRestApi/v1")
    .describe("ALVAO: REST API base URL, ending in /AlvaoRestApi/v1"),
  ALVAO_USER: z
    .string()
    .min(1)
    .default("reporter")
    .describe(
      "ALVAO: application account (HTTP Basic) that creates the tickets",
    ),
  ALVAO_PASSWORD: z
    .string()
    .default("reporter")
    .describe("ALVAO: password of that account"),
  ALVAO_SERVICE_ID: z.coerce
    .number()
    .int()
    .default(1)
    .describe("ALVAO: id of the service the tickets are filed in"),
  ALVAO_REQUESTER: z
    .string()
    .min(1)
    .default("Petr Křápek")
    .describe(
      "ALVAO: requester of the tickets, a name ALVAO's requester search finds",
    ),

  // Login
  AUTH_PASSWORD_HASH: z
    .string()
    .superRefine((value, ctx) => {
      if (!PASSWORD_HASH.test(value)) {
        ctx.addIssue({
          code: "custom",
          message:
            "is not a complete scrypt hash (scrypt:N:r:p:salt:hash); paste the line `pnpm auth:hash` prints",
        });
      }
    })
    .optional()
    .describe(
      "Login: scrypt hash of the built-in `admin` account's password; paste the line `pnpm auth:hash` prints. Unset leaves the portal open to anyone who can reach it",
    ),
  TRUST_PROXY_HOPS: z.coerce
    .number()
    .int()
    .min(0)
    .default(0)
    .describe(
      "Reverse proxies in front of the app that append to X-Forwarded-For; 0 uses the connection's address as the client IP",
    ),

  WHISPER_URL: z
    .url()
    .default("http://127.0.0.1:5191/inference")
    .describe("Dictation: inference URL of whisper.cpp's whisper-server"),

  // Triage: the local model that suggests a report's priority
  // (src/server/triage/). Without it reports still arrive, unrated.
  OLLAMA_URL: z
    .url()
    .default("http://127.0.0.1:11434")
    .describe("Triage: Ollama server for the priority model"),
  TRIAGE_MODEL: z
    .string()
    .min(1)
    .default("qwen3:8b")
    .describe("Triage: Ollama model that suggests the priority"),
  // Generous: the first call loads the model into memory, which takes
  // seconds to tens of seconds; nobody waits on it (it runs after the
  // report is stored).
  TRIAGE_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(60_000)
    .describe(
      "Triage: how long to wait for the model before leaving the priority to ONIS",
    ),
});

export type AppEnvOutput = Readonly<z.output<typeof envSchema>>;

// Renders the contents of a `.env` file with every variable from `envSchema`,
// its description and its default value, every line commented out.
function renderDefaultDotEnv(): string {
  const defaults = envSchema.parse({});
  const { properties = {} } = z.toJSONSchema(envSchema, {
    io: "input",
    unrepresentable: "any",
  });
  const lines: string[] = [
    "# Generated from src/server/env.ts. Uncomment a line to override its default.",
    "",
  ];
  for (const key of envSchema.keyof().options) {
    const property = properties[key];
    // A JSON schema property may be the literal `true`/`false` schema.
    const description =
      property === undefined || property === true || property === false
        ? undefined
        : property.description;
    if (description !== undefined && description !== "") {
      lines.push(`# ${description}`);
    }
    const value = defaults[key];
    lines.push(`# ${key}=${value === undefined ? "" : String(value)}`, "");
  }
  return lines.join("\n");
}

// Creates `.env` next to `package.json` from the defaults when it is missing.
// Called on app start in development so a fresh checkout runs without setup.
export function ensureDotEnv(): void {
  const dotEnv = new URL("../../.env", import.meta.url);
  if (existsSync(dotEnv)) {
    return;
  }
  writeFileSync(dotEnv, renderDefaultDotEnv());
  console.log("Created .env with default values");
}

/**
 * Ends the process on an environment it must not run with. An exit, not a
 * throw: under `tsx watch` an uncaught error leaves the watcher waiting
 * for a source change, and editing `.env` is not one.
 */
function loadEnv(): AppEnvOutput {
  // oxlint-disable-next-line no-restricted-properties -- this is the env module
  const result = envSchema.safeParse(process.env);
  if (result.success) {
    return Object.freeze(result.data);
  }
  // Values are never repeated: they may be secrets.
  const lines = result.error.issues.map((issue) => {
    const [key] = issue.path;
    return key === undefined
      ? `- ${issue.message}`
      : `- ${String(key)}: ${issue.message}`;
  });
  console.error(
    [
      "",
      "Environment validation failed (schema: src/server/env.ts, values from the process environment and .env).",
      ...lines,
      "",
    ].join("\n"),
  );
  process.exit(1);
}

export const env = loadEnv();

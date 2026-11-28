import { existsSync, writeFileSync } from "node:fs";
import { z } from "zod/v4";
import { PASSWORD_HASH } from "./auth/password.ts";

// The only module that reads the process environment. Node loads `.env`
// into it (`--env-file-if-exists`, see package.json) before this runs. Only
// what the server needs before it has a database, or must not be editable
// in the portal, is here; every other setting is in src/server/settings.ts.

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
    "# Everything else (model, ALVAO, dictation, timings) is set in the portal: Nastavení.",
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

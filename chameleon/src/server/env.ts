import { resolve } from "node:path";

import { z } from "zod/v4";

import { DEV_SERVER_PORT } from "../shared/ports.ts";

const EnvVariables = z.object({
  // Not PORT: dev tooling sets PORT for the Vite side.
  CHAMELEON_PORT: z.coerce.number().int().positive().default(DEV_SERVER_PORT),
  NODE_ENV: z.enum(["development", "production"]).default("development"),
  DB_PATH: z.string().optional(),
});

// oxlint-disable-next-line no-restricted-properties -- this is the env module
const parsed = EnvVariables.parse(process.env);

const packageRoot = resolve(import.meta.dirname, "../..");

/** Validated process configuration; the only place reading process.env. */
export const env = {
  port: parsed.CHAMELEON_PORT,
  isProduction: parsed.NODE_ENV === "production",
  dbPath: parsed.DB_PATH ?? resolve(packageRoot, "data/chameleon.sqlite"),
  /** Built client (vite build output), served in production. */
  clientDist: resolve(packageRoot, "dist"),
} as const;

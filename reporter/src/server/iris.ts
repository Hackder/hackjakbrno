import { z } from "zod/v4";
import { jsonParse } from "../shared/std.ts";
import type { Settings } from "./settings.ts";

// InterSystems IRIS over HTTP: one SQL statement per call through the
// Atelier REST API (`/api/atelier/v1/<namespace>/action/query`, the API
// the VS Code ObjectScript extension uses), so no driver and no ObjectScript.
// Only similarity.ts calls it.

const NAMESPACE = "USER";

const AnswerSchema = z.object({
  status: z.object({
    errors: z.array(z.looseObject({ error: z.string() })),
  }),
  result: z.object({
    content: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
});

/**
 * Runs one SQL statement with `?` parameters and returns its rows parsed
 * by `row` (none for a statement that is not a query). Throws when IRIS
 * does not answer within the timeout, refuses the login or reports an SQL
 * error.
 */
export async function irisQuery<T>(
  { url, user, password, timeoutMs }: Settings["iris"],
  row: z.ZodType<T>,
  query: string,
  parameters: (string | number)[] = [],
): Promise<T[]> {
  const response = await fetch(
    `${url.replace(/\/$/, "")}/api/atelier/v1/${NAMESPACE}/action/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
        "Content-Type": "application/json",
        // Otherwise IRIS picks the first language it has (Arabic messages).
        "Accept-Language": "en",
      },
      body: JSON.stringify({ query, parameters }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  const text = await response.text();
  // An SQL error answers 200 with its errors in the envelope; a failed
  // login 401 with no body.
  const json = jsonParse(text);
  const answer = AnswerSchema.safeParse(json.ok ? json.value : null);
  if (!answer.success) {
    throw new Error(
      `IRIS answered ${String(response.status)}: ${text.slice(0, 300)}`,
    );
  }
  const [error] = answer.data.status.errors;
  if (error !== undefined) {
    throw new Error(`IRIS: ${error.error}`);
  }
  return z.array(row).parse(answer.data.result.content ?? []);
}

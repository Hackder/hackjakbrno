import { type StandardSchemaV1 } from "@standard-schema/spec";
import { type Context } from "hono";
import { HTTPException } from "hono/http-exception";

/**
 * Third argument of every `sValidator(...)`: turns a failed validation into
 * the API's error body (`{ error, message }`, message in Czech).
 */
export function rejectInvalid(result: {
  success: boolean;
  error?: readonly StandardSchemaV1.Issue[];
}): void {
  if (!result.success) {
    const detail = (result.error ?? [])
      .map(
        (issue) =>
          `${(issue.path ?? []).map(String).join(".")}: ${issue.message}`,
      )
      .join("; ");
    throw new HTTPException(400, {
      message: `Neplatný požadavek (${detail}).`,
    });
  }
}

/** app.onError: every failure answers `{ error, message }`. */
export function handleError(cause: Error, c: Context): Response {
  if (cause instanceof HTTPException) {
    return c.json({ error: "http", message: cause.message }, cause.status);
  }
  console.error(cause);
  return c.json(
    { error: "internal", message: "Interní chyba serveru. Kontaktujte ONIS." },
    500,
  );
}

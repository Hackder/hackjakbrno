/** A value or an error, for operations that fail without throwing. */
type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

/**
 * JSON.parse that returns a Result instead of throwing. The value is unknown:
 * run a zod schema over it before use.
 */
export function jsonParse(text: string): Result<unknown, SyntaxError> {
  try {
    // oxlint-disable-next-line local/no-json-parse -- this is the one sanctioned wrapper
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch (cause) {
    return {
      ok: false,
      error:
        cause instanceof SyntaxError ? cause : new SyntaxError(String(cause)),
    };
  }
}

/** Busy-waits on the current thread; used to simulate a frozen UI. */
export function blockThread(milliseconds: number): void {
  const end = performance.now() + milliseconds;
  while (performance.now() < end) {
    // spin
  }
}

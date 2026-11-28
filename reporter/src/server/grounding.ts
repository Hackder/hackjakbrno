// The hint's grounding check (hint.ts): every name the model quotes („…“
// or "…": a button, a field, a window, a message) must be one the user saw
// (the recording's digest), wrote, or a manual passage gives; otherwise
// the model made it up.

const QUOTED = /[„“"]([^„“”"]+)[“”"]/g;

function normal(text: string): string {
  return text
    .toLowerCase()
    .replace(/[„“”"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether each quoted name in `line` appears in `seen`, case and spaces aside. */
export function grounded(line: string, seen: string): boolean {
  const haystack = normal(seen);
  return [...line.matchAll(QUOTED)].every(([, name = ""]) =>
    haystack.includes(normal(name)),
  );
}

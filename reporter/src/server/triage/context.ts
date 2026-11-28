import { z } from "zod/v4";
import { jsonParse } from "../../shared/std.ts";
import type { ReportInput, RrwebEvent } from "../../shared/report.ts";

// The technical context the model sees next to the report text (D3): which
// screen, and what the recording shows went wrong: console errors and
// failed or slow requests. ONIS's prompt reads them under
// `# TECHNICKÝ KONTEXT` (./prompt.ts). Counts and lengths are capped so the
// prompt stays short; the most recent entries are kept, being the closest
// to the problem. Recent user actions are left out: naming them would mean
// resolving rrweb node ids against the snapshots, not worth it yet.

/** A request this slow counts as time pressure even when it succeeded. */
export const SLOW_REQUEST_MS = 3000;
const MAX_ERRORS = 5;
const MAX_REQUESTS = 5;
const MAX_CHARS = 200;

export interface ContextRequest {
  method: string;
  url: string;
  /** 0: the request failed without an answer (network error, CORS). */
  status: number;
  durationMs: number;
}

export interface TechnicalContext {
  /** The screen (page title), or the ticket's module in the eval. */
  screen: string;
  url: string;
  /** What the recording shows; null without one (historical tickets). */
  recording: {
    consoleErrors: string[];
    requests: ContextRequest[];
  } | null;
}

// rrweb EventType.Custom (5): the recorder's fetch/XHR log
// (src/extension/entrypoints/recorder.content.ts).
const NetworkEventSchema = z.object({
  type: z.literal(5),
  data: z.object({
    tag: z.literal("network"),
    payload: z.object({
      method: z.string(),
      url: z.string(),
      status: z.number(),
      durationMs: z.number(),
    }),
  }),
});

// rrweb EventType.Plugin (6) from the console plugin. Its `error` level also
// carries uncaught errors and unhandled rejections. Each argument arrives
// JSON-encoded.
const ConsoleErrorEventSchema = z.object({
  type: z.literal(6),
  data: z.object({
    plugin: z.literal("rrweb/console@1"),
    payload: z.object({
      level: z.literal("error"),
      payload: z.array(z.string()),
    }),
  }),
});

function clip(text: string): string {
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}…` : text;
}

/** A console argument as the page logged it: strings unquoted. */
function consoleArgument(encoded: string): string {
  const parsed = jsonParse(encoded);
  const text = z.string().safeParse(parsed.ok ? parsed.value : null);
  return text.success ? text.data : encoded;
}

/** The context of a report from the extension, from its recording. */
export function extractContext(
  input: Pick<ReportInput, "pageTitle" | "pageUrl" | "events">,
): TechnicalContext {
  return {
    screen: input.pageTitle,
    url: input.pageUrl,
    recording: recordedProblems(input.events),
  };
}

function recordedProblems(
  events: RrwebEvent[],
): NonNullable<TechnicalContext["recording"]> {
  const consoleErrors: string[] = [];
  const requests: ContextRequest[] = [];
  for (const event of events) {
    const network = NetworkEventSchema.safeParse(event);
    if (network.success) {
      const { method, url, status, durationMs } = network.data.data.payload;
      if (status === 0 || status >= 400 || durationMs >= SLOW_REQUEST_MS) {
        requests.push({ method, url: clip(url), status, durationMs });
      }
      continue;
    }
    const logged = ConsoleErrorEventSchema.safeParse(event);
    if (logged.success) {
      const message = clip(
        logged.data.data.payload.payload.map(consoleArgument).join(" "),
      );
      // A repeated error says nothing new; keep its latest place.
      const seen = consoleErrors.indexOf(message);
      if (seen !== -1) {
        consoleErrors.splice(seen, 1);
      }
      consoleErrors.push(message);
    }
  }
  return {
    consoleErrors: consoleErrors.slice(-MAX_ERRORS),
    requests: requests.slice(-MAX_REQUESTS),
  };
}

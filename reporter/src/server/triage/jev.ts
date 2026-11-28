import { z } from "zod/v4";
import { type Result, err, ok } from "../../shared/std.ts";
import type { Classification } from "./classify.ts";
import { PRIORITIES, type Probabilities, decide } from "./decision.ts";
import { userMessage } from "./prompt.ts";

// Jev by TypeSafe (https://docs.typesafe.ai/api/system-one.md), the
// optional priority model: a System One model that answers typed questions
// about a state with calibrated probabilities. So one call, and its four
// numbers go to `decide()` as they are: no digit, no logprobs, no variants
// and no `calibrate()` (./calibration.ts is for the chat models'
// overconfident logprobs). Asked as one Score question (ordered levels, the
// docs' question type for severity) with ONIS's prompt as its instructions;
// the few-shot examples (./examples.ts) are chat turns and are not sent.

/** Where Jev is (the model settings' Jev fields). */
export interface JevEndpoint {
  /** Includes the version path, e.g. https://api.typesafe.ai/v1. */
  baseUrl: string;
  apiKey: string;
  /** A model id or alias, e.g. jev-latest. */
  model: string;
  /** The priority prompt, sent as the question's instructions. */
  prompt: string;
  timeoutMs: number;
}

/** The Score levels: a level's position in the array is its score, lowest first. */
const LEVELS = PRIORITIES.toReversed();

// The part of the answer we read: the versioned model id and the Score
// answer's probability per level, keyed by its position as a string.
const SystemOneResponseSchema = z.object({
  model: z.string(),
  answers: z.object({
    priority: z.object({
      type: z.literal("score"),
      probabilities: z.record(z.string(), z.number()),
    }),
  }),
});

/**
 * Asks Jev at `endpoint` for the report's priority from its text and its
 * recording's digest (./digest.ts). Never throws: a failure is its reason
 * in Czech, and then ONIS sets the priority by hand, as with the main
 * model.
 */
export async function classifyJev(
  endpoint: JevEndpoint,
  { text, recording }: { text: string; recording: string },
): Promise<Result<Classification, string>> {
  if (endpoint.apiKey === "") {
    return err("Chybí API klíč Jevu.");
  }
  const started = performance.now();
  let response: Response;
  try {
    response = await fetch(
      `${endpoint.baseUrl.replace(/\/+$/u, "")}/systemone`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${endpoint.apiKey}`,
        },
        signal: AbortSignal.timeout(endpoint.timeoutMs),
        body: JSON.stringify({
          model: endpoint.model,
          state: userMessage(text, recording),
          questions: {
            priority: {
              type: "score",
              instructions: endpoint.prompt,
              criteria: LEVELS,
            },
          },
        }),
      },
    );
  } catch (error) {
    return err(`Jev je nedostupný: ${String(error)}`);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    return err(`Jev odpověděl HTTP ${response.status}: ${body.slice(0, 500)}`);
  }
  const parsed = SystemOneResponseSchema.safeParse(
    await response.json().catch(() => null),
  );
  if (!parsed.success) {
    return err("Odpověď Jevu nemá pravděpodobnosti stupňů priority.");
  }
  const shares = levelShares(parsed.data.answers.priority.probabilities);
  if (shares === null) {
    return err("Jev nedal žádnému stupni priority nenulovou pravděpodobnost.");
  }
  return ok({
    ...shares,
    priority: decide(shares.probabilities),
    model: `${parsed.data.model} @ ${URL.parse(endpoint.baseUrl)?.host ?? endpoint.baseUrl}`,
    latencyMs: Math.round(performance.now() - started),
  });
}

/**
 * The levels' probabilities from the Score answer's (keys "0"…"3", lowest
 * first), normalized to sum to 1; what they lacked of 1 is the outside
 * mass. Null when no level has any.
 */
function levelShares(
  scores: Record<string, number>,
): { probabilities: Probabilities; outsideMass: number } | null {
  const raw = LEVELS.map((_, position) =>
    Math.max(0, scores[String(position)] ?? 0),
  );
  const total = raw.reduce((sum, value) => sum + value, 0);
  if (total === 0) {
    return null;
  }
  const [Nízká = 0, Střední = 0, Vysoká = 0, Kritická = 0] = raw.map(
    (value) => value / total,
  );
  return {
    probabilities: { Kritická, Vysoká, Střední, Nízká },
    outsideMass: Math.max(0, 1 - total),
  };
}

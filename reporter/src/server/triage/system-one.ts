import { z } from "zod/v4";
import { type Result, err, ok } from "../../shared/std.ts";
import type { Classification, ModelEndpoint } from "./classify.ts";
import { PRIORITIES, type Probabilities, decide } from "./decision.ts";
import { userMessage } from "./prompt.ts";

// The System One protocol (https://docs.typesafe.ai/api/system-one.md),
// the decision model's: served by TypeSafe's cloud (jev-latest) or locally
// by vLLM for a generation model (POST /v1/systemone, no key by default;
// https://docs.vllm.ai/en/latest/models/structured_decisions_models/). A
// model that answers
// typed questions about a state with calibrated probabilities. So one
// call, and its four numbers go to `decide()` as they are: no digit, no
// logprobs, no variants and no `calibrate()` (./calibration.ts is for the
// language models' overconfident logprobs). Asked as one Score question
// (ordered levels, the docs' question type for severity) with ONIS's
// prompt as its instructions; the few-shot examples (./examples.ts) are
// chat turns and are not sent.

/** The Score levels: a level's position in the array is its score, lowest first. */
const LEVELS = PRIORITIES.toReversed();

// The part of the answer we read: the versioned model id, the Score
// answer's probability per level, keyed by its position as a string, and
// vLLM's own measure of the mass outside the levels.
const SystemOneResponseSchema = z.object({
  model: z.string(),
  answers: z.object({
    priority: z.object({
      type: z.literal("score"),
      probabilities: z.record(z.string(), z.number()),
    }),
  }),
  diagnostics: z
    .object({ label_mass: z.number().min(0).max(1) })
    .optional()
    .catch(undefined),
});

/**
 * Asks the decision model at `endpoint` for the report's priority from
 * its text and its recording's digest (./digest.ts), with `prompt` as the
 * question's instructions. Never throws: a failure is its reason in Czech,
 * and then ONIS sets the priority by hand, as with the language model.
 */
export async function classifySystemOne(
  endpoint: ModelEndpoint,
  prompt: string,
  { text, recording }: { text: string; recording: string },
): Promise<Result<Classification, string>> {
  // Only TypeSafe needs a key; a local vLLM runs without.
  const headers = new Headers({ "Content-Type": "application/json" });
  if (endpoint.apiKey !== "") {
    headers.set("Authorization", `Bearer ${endpoint.apiKey}`);
  }
  const started = performance.now();
  let response: Response;
  try {
    response = await fetch(
      `${endpoint.baseUrl.replace(/\/+$/u, "")}/systemone`,
      {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(endpoint.timeoutMs),
        body: JSON.stringify({
          model: endpoint.model,
          state: userMessage(text, recording),
          questions: {
            priority: {
              type: "score",
              instructions: prompt,
              criteria: LEVELS,
            },
          },
        }),
      },
    );
  } catch (error) {
    return err(`Rozhodovací model je nedostupný: ${String(error)}`);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    return err(
      `Rozhodovací model odpověděl HTTP ${response.status}: ${body.slice(0, 500)}`,
    );
  }
  const parsed = SystemOneResponseSchema.safeParse(
    await response.json().catch(() => null),
  );
  if (!parsed.success) {
    return err(
      "Odpověď rozhodovacího modelu nemá pravděpodobnosti stupňů priority.",
    );
  }
  const shares = levelShares(parsed.data.answers.priority.probabilities);
  if (shares === null) {
    return err(
      "Rozhodovací model nedal žádnému stupni priority nenulovou pravděpodobnost.",
    );
  }
  const labelMass = parsed.data.diagnostics?.label_mass;
  return ok({
    ...shares,
    outsideMass: labelMass === undefined ? shares.outsideMass : 1 - labelMass,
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

import { z } from "zod/v4";
import { env } from "../env.ts";
import type { TechnicalContext } from "./context.ts";
import {
  PRIORITIES,
  type Priority,
  type Probabilities,
  decide,
} from "./decision.ts";
import { SYSTEM_PROMPT, userMessage } from "./prompt.ts";

// The probability source, approach A (error-categorization.md, section 6):
// ONIS's prompt asks for one digit 1-4, and the probabilities of those
// digits as the model's first token are the distribution over the levels.
// Then the decision step (./decision.ts) picks the suggestion. Used by the
// server for every report and by the eval runner (./eval.ts), so both
// measure the same thing.

/** Alternatives Ollama lists for the first token; its upper limit. */
const TOP_LOGPROBS = 20;

/** What one classification gives ONIS and the eval. */
export interface Classification {
  probabilities: Probabilities;
  /**
   * Probability the model gave to anything but a digit 1-4 (other tokens,
   * and what is beyond the listed alternatives). Should be near 0; if not,
   * the prompt or the output format is broken. Logged and stored for the
   * eval, never part of the decision.
   */
  outsideMass: number;
  priority: Priority;
  model: string;
  latencyMs: number;
}

// The part of Ollama's /api/chat answer we read (`logprobs: true`). Every
// generated token has its own entry; ours is the first.
const TokenSchema = z.object({ token: z.string(), logprob: z.number() });
const ChatResponseSchema = z.object({
  logprobs: z
    .array(TokenSchema.extend({ top_logprobs: z.array(TokenSchema).nullish() }))
    .nullish(),
});
export type ChatResponse = z.infer<typeof ChatResponseSchema>;

/**
 * The distribution over the levels from Ollama's chat answer, or null when
 * the first token's alternatives hold no digit 1-4. Tokens that trim to the
 * same digit (`"1"`, `" 1"`) are summed, then the four are renormalized.
 */
export function probabilitiesFromLogprobs(
  response: ChatResponse,
): Pick<Classification, "probabilities" | "outsideMass"> | null {
  const first = response.logprobs?.[0];
  if (first === undefined) {
    return null;
  }
  const alternatives = first.top_logprobs ?? [];
  const candidates = alternatives.length > 0 ? alternatives : [first];
  const mass = [0, 0, 0, 0];
  for (const { token, logprob } of candidates) {
    const index = ["1", "2", "3", "4"].indexOf(token.trim());
    if (index !== -1) {
      mass[index] = (mass[index] ?? 0) + Math.exp(logprob);
    }
  }
  const labelMass = mass.reduce((sum, value) => sum + value, 0);
  if (labelMass === 0) {
    return null;
  }
  const probabilities: Probabilities = {
    Kritická: 0,
    Vysoká: 0,
    Střední: 0,
    Nízká: 0,
  };
  for (const [index, priority] of PRIORITIES.entries()) {
    probabilities[priority] = (mass[index] ?? 0) / labelMass;
  }
  return { probabilities, outsideMass: Math.max(0, 1 - labelMass) };
}

/**
 * The model's suggested priority for a report, or null when the model is
 * unavailable, too slow (TRIAGE_TIMEOUT_MS) or answers without a digit:
 * then ONIS sets the priority by hand (D9). Never throws.
 */
export async function classify(
  text: string,
  context: TechnicalContext,
): Promise<Classification | null> {
  const started = performance.now();
  try {
    const response = await fetch(new URL("/api/chat", env.OLLAMA_URL), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(env.TRIAGE_TIMEOUT_MS),
      body: JSON.stringify({
        model: env.TRIAGE_MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userMessage(text, context) },
        ],
        stream: false,
        // qwen3 thinks first by default; we need the digit as token one.
        think: false,
        logprobs: true,
        top_logprobs: TOP_LOGPROBS,
        options: { temperature: 0, num_predict: 1 },
      }),
    });
    if (!response.ok) {
      console.error(
        `Triage: ${env.TRIAGE_MODEL} answered HTTP ${response.status}: ${await response.text()}`,
      );
      return null;
    }
    const parsed = ChatResponseSchema.safeParse(await response.json());
    const result = parsed.success
      ? probabilitiesFromLogprobs(parsed.data)
      : null;
    if (result === null) {
      console.error(`Triage: ${env.TRIAGE_MODEL} answered no digit 1-4`);
      return null;
    }
    return {
      ...result,
      priority: decide(result.probabilities),
      model: env.TRIAGE_MODEL,
      latencyMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    console.error(`Triage: ${env.TRIAGE_MODEL} unavailable:`, String(error));
    return null;
  }
}

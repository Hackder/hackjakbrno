import type { Probabilities } from "./decision.ts";

// Calibration (error-categorization.md, section 6): turns the digits'
// logprobs into probabilities that mean what they say. Raw, qwen3:8b gives
// its top digit p ≈ 1 even when it is wrong, so the cost-based decision
// (./decision.ts) has nothing to weigh. Two standard fixes:
// - an ensemble: the same report is asked several times with the few-shot
//   examples in another order (./examples.ts), the usual source of an
//   LLM's few-shot variance, and the answers are averaged;
// - temperature scaling: each answer's logprobs are divided by one
//   temperature T fitted on the dev set (`pnpm eval:triage ... --fit`).
//   T > 1 spreads an overconfident answer; T = 1 changes nothing.

/**
 * The natural log of each digit's probability (1-4, in PRIORITIES order)
 * as the model's first token; -Infinity when it was not among the listed
 * alternatives.
 */
export type LabelLogprobs = [number, number, number, number];

/**
 * Calls per report (example orderings averaged), ~0.9 s each warm on
 * qwen3:8b. 3, not 5: on the dev set's test split 5 lowered the log loss
 * only from 0.736 to 0.716 for ~1.8 s more per report.
 */
export const VARIANTS = 3;

/**
 * The fitted temperature per model id; another model gets 1 (uncalibrated)
 * until it is fitted on its own. qwen3:8b: fitted with VARIANTS = 3 on the
 * dev split of the synthetic ./devset.csv (2026-11-28, refitted after the
 * gibberish rule and rows; 6.97 before), to be refitted on ONIS's real
 * tickets (D8).
 */
const TEMPERATURES = new Map([["qwen3:8b", 6.64]]);

export function temperatureFor(model: string): number {
  return TEMPERATURES.get(model) ?? 1;
}

/**
 * The calibrated distribution: per variant p_i ∝ exp(logprob_i / T) over
 * the four digits (temperature scaling; the log-normalizer cancels), then
 * the mean over the variants.
 */
export function calibrate(
  variants: LabelLogprobs[],
  temperature: number,
): Probabilities {
  const mean = [0, 0, 0, 0];
  for (const logprobs of variants) {
    // Shifting by the largest keeps exp() in range; the shift cancels.
    const top = Math.max(...logprobs);
    const scaled = logprobs.map((logprob) =>
      Math.exp((logprob - top) / temperature),
    );
    const total = scaled.reduce((sum, value) => sum + value, 0);
    for (const [index, value] of scaled.entries()) {
      mean[index] = (mean[index] ?? 0) + value / total / variants.length;
    }
  }
  const [Kritická = 0, Vysoká = 0, Střední = 0, Nízká = 0] = mean;
  return { Kritická, Vysoká, Střední, Nízká };
}

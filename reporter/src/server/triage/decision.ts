import { z } from "zod/v4";

// The decision step (error-categorization.md, section 7): turns the model's
// probabilities into the suggested level. It replaces ONIS's prompt rule
// "Při nejistotě mezi dvěma stupni zvol VYŠŠÍ" with numbers ONIS can tune:
// we suggest the level with the lowest expected cost, not the most likely
// one, so a real chance of a worse problem pushes the suggestion up.

/** ONIS's four levels, most severe first; the model answers digit index+1. */
export const PRIORITIES = ["Kritická", "Vysoká", "Střední", "Nízká"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** A probability per level, summing to 1. */
export const ProbabilitiesSchema = z.record(z.enum(PRIORITIES), z.number());
export type Probabilities = z.infer<typeof ProbabilitiesSchema>;

/**
 * COSTS[truth][suggested]: the cost of suggesting `suggested` when ONIS's
 * true level is `truth`. A proposal to confirm with the mentor and ONIS:
 * one level too high costs 1, one level too low costs 4 (rating a problem
 * too low delays a fix that patients wait for), both growing with the
 * distance. Edit the numbers here; nothing else needs to change.
 */
export const COSTS = {
  Kritická: { Kritická: 0, Vysoká: 4, Střední: 8, Nízká: 12 },
  Vysoká: { Kritická: 1, Vysoká: 0, Střední: 4, Nízká: 8 },
  Střední: { Kritická: 2, Vysoká: 1, Střední: 0, Nízká: 4 },
  Nízká: { Kritická: 3, Vysoká: 2, Střední: 1, Nízká: 0 },
} satisfies Record<Priority, Record<Priority, number>>;

/**
 * The level `j` minimizing Σ_i p(i) · costs[i][j]. A tie goes to the more
 * severe level, in the spirit of ONIS's "when unsure, pick the higher".
 */
export function decide(
  probabilities: Probabilities,
  costs: Record<Priority, Record<Priority, number>> = COSTS,
): Priority {
  let best: Priority = "Kritická";
  let bestCost = Infinity;
  for (const suggested of PRIORITIES) {
    let cost = 0;
    for (const truth of PRIORITIES) {
      cost += probabilities[truth] * costs[truth][suggested];
    }
    if (cost < bestCost) {
      best = suggested;
      bestCost = cost;
    }
  }
  return best;
}

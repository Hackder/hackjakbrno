import { z } from "zod/v4";

// The contract of the report window's help suggestion (`POST /api/hint`):
// while the user writes a report (or after they sent it, per the setting),
// the extension sends what the report carries so far (`HintRequest`, in
// ./report.ts next to the report it is a part of) and the server answers
// with a hint: what the problem likely is, steps, and the manuals'
// sections it comes from. The hint the user saw goes into the report
// (`ReportInput.hint`).

/** A manual's section a hint comes from. */
export const HintManualSchema = z.object({
  /** The manual (`Manual.id`). */
  id: z.number(),
  title: z.string(),
  /** Where in it: `page=N`, `md-<slug>` or "" (see `ChunkText`). */
  anchor: z.string(),
  /** "str. 3", the heading's text, or "". */
  label: z.string(),
  /** The section in the portal, relative to it (`/docs/<id>…`). */
  url: z.string(),
});
export type HintManual = z.infer<typeof HintManualSchema>;

export const HintResponseSchema = z.object({
  /**
   * "hint": a suggestion to show; "none": nothing useful found;
   * "unavailable": no answer (the setting is off, or the model failed).
   */
  status: z.enum(["hint", "none", "unavailable"]),
  /**
   * What the problem looks like: the user can solve it ("uzivatel"), a
   * fault of the system ("porucha"), a change request ("pozadavek"), or
   * unclear ("nejasne").
   */
  kind: z.enum(["uzivatel", "porucha", "pozadavek", "nejasne"]),
  /** One or two sentences to the user; "" unless "hint". */
  text: z.string(),
  /** What to do, in order; often empty. */
  steps: z.array(z.string()),
  manuals: z.array(HintManualSchema),
});
export type HintResponse = z.infer<typeof HintResponseSchema>;

/**
 * No answer: from the server, the model is off or failed; in the
 * extension, the server or its worker did not answer.
 */
export const UNAVAILABLE: HintResponse = {
  status: "unavailable",
  kind: "nejasne",
  text: "",
  steps: [],
  manuals: [],
};

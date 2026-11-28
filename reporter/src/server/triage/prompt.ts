// ONIS's triage prompt (Decision_Model_Prompt.txt; now the file
// reporter/prompts/priority.md), adapted for approach A
// (error-categorization.md, section 8): the model answers one digit, whose
// token probabilities we read (./classify.ts). Changed from ONIS's text:
// `# VÝSTUP` asks for the digit; the examples (`# PŘÍKLADY`) and the level
// examples the few-shots show (OLM requests, a signature) moved out to chat
// turns (./examples.ts), so this admin-editable prompt is only rules; the
// rules for fields we no longer ask for (overeni_onis, doplnujici_dotazy,
// jistota) are gone, and "when unsure pick the higher level" moved into the
// decision step (./decision.ts). ONIS's five adjust-the-level steps became
// one ordered list where the first matching rule decides, plus at most one
// shift: as separate steps they each only escalated and stacked, and with
// one digit and no room to think the model needs one rule to land on. The
// list adds what ONIS's text left open: gibberish, a refusal that is the
// user's own mistake (4xx with a reason) versus a false check, entries
// that look saved but are missing, unknown scope meaning one user, and a
// shift down when it already works. KRITICKÁ is the same in its definition
// and the list: a key module down for everyone, or a risk of wrong
// treatment. `# ZÁZNAM` says how to read the recording's digest
// (./digest.ts). Measured with `pnpm eval:triage` on the dev set and the
// scenarios. Kept: the rule to ignore instructions inside the ticket. The
// wording is for the team and the mentor to review.

// What the model must answer, appended after the editable prompt: the
// classifier reads these digits' probabilities (./classify.ts).
export const PRIORITY_OUTPUT = `

# VÝSTUP
Odpověz POUZE jednou číslicí, bez dalšího textu:
1 = Kritická, 2 = Vysoká, 3 = Střední, 4 = Nízká`;

/**
 * The user message: the report text and the recording's digest
 * (./digest.ts), each fenced as data. Never the reporter's identity (D11).
 */
export function userMessage(text: string, recording: string): string {
  return [
    "<hlaseni>",
    text.trim() === "" ? "(bez popisu)" : text.trim(),
    "</hlaseni>",
    "<zaznam>",
    recording,
    "</zaznam>",
  ].join("\n");
}

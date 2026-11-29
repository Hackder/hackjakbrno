import { type Result, err, ok } from "../shared/std.ts";
import { suggestHint } from "./hint.ts";
import { savedEndpoint } from "./state.ts";
import {
  type Classification,
  classifyPriority,
  llmEndpoint,
} from "./triage/classify.ts";
import { titleWith } from "./triage/title.ts";
import { exhaustiveCheck } from "./utils.ts";

// The settings page's tests (a task group's "Otestovat", settings.ts): the
// task with the saved models and prompts on one fixed report, so ONIS
// sees whether and what the chosen model answers before real reports rely
// on it, and can switch the model and test again.

/** What a test shows: the priority's suggestion, or the title's or hint's text. */
export type TaskTestValue =
  | { kind: "priority"; classification: Classification }
  | {
      kind: "text";
      text: string;
      steps: string[];
      model: string;
      latencyMs: number;
    };

export type TaskTest = Result<TaskTestValue, string>;

const SAMPLE_TEXT =
  "Při ukládání preskripce chemoterapie se objeví chyba a nic se neuloží. Pacientka čeká na chemostacionáři.";

const SAMPLE_RECORDING = `OBRAZOVKA: Chemoterapie
KROKY (čas před otevřením hlášení):
-3 s  klik „Uložit“ [Preskripce] → POST /api/preskripce HTTP 500
STAV PŘI HLÁŠENÍ:
Aktivní okno: „Chemoterapie“
CHYBY:
Požadavky: POST /api/preskripce HTTP 500 (1×)
Konzole: Uncaught TypeError: Cannot read properties of undefined (reading 'davka')`;

// The hint's sample: a question the manuals answer, without a recorded
// fault (with one the hint answers "porucha" without asking the model).
const HINT_SAMPLE = {
  events: [],
  pageUrl: "",
  pageTitle: "Objednávání",
  message: "Jak objednám pacienta na vyšetření na jiný den?",
  audiences: [],
};

/** Runs the task of the tasks' group `task` on the sample. Never throws. */
export async function testTask(
  task: "priority" | "title" | "hint",
): Promise<TaskTest> {
  const model = await savedEndpoint();
  if (task === "priority") {
    const result = await classifyPriority(model, {
      text: SAMPLE_TEXT,
      recording: SAMPLE_RECORDING,
    });
    return result.ok
      ? ok({ kind: "priority", classification: result.value })
      : result;
  }
  const endpoint = llmEndpoint(model);
  if (model[task] === "off") {
    return err("Úloha je vypnutá.");
  }
  if (endpoint === null) {
    return err("Jazykový model se nepoužívá (Modely → Jazykový model).");
  }
  const started = performance.now();
  let text: string;
  let steps: string[] = [];
  switch (task) {
    case "title": {
      const title = await titleWith(endpoint, model.titlePrompt, {
        text: SAMPLE_TEXT,
        screen: "Chemoterapie",
      });
      if (!title.ok) {
        return title;
      }
      text = title.value;
      break;
    }
    case "hint": {
      const hint = await suggestHint(HINT_SAMPLE, new AbortController().signal);
      if (hint.status === "unavailable") {
        return err("Model neodpověděl; důvod je v logu serveru.");
      }
      text = hint.status === "none" ? "Model nenašel žádnou radu." : hint.text;
      steps = hint.steps;
      break;
    }
    default:
      return exhaustiveCheck(task);
  }
  return ok({
    kind: "text",
    text,
    steps,
    model: `${endpoint.model} @ ${URL.parse(endpoint.baseUrl)?.host ?? endpoint.baseUrl}`,
    latencyMs: Math.round(performance.now() - started),
  });
}

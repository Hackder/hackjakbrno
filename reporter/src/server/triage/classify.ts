import assert from "node:assert/strict";
import { z } from "zod/v4";
import { type Result, err, ok } from "../../shared/std.ts";
import type { Settings } from "../settings.ts";
import { exhaustiveCheck } from "../utils.ts";
import {
  type LabelLogprobs,
  VARIANTS,
  calibrate,
  temperatureFor,
} from "./calibration.ts";
import { type Priority, type Probabilities, decide } from "./decision.ts";
import { exampleTurns } from "./examples.ts";
import { PRIORITY_OUTPUT, userMessage } from "./prompt.ts";
import { classifySystemOne } from "./system-one.ts";

// The probability source, approach A (error-categorization.md, section 6):
// the prompt asks for one digit 1-4, and the probabilities of those digits
// as the model's first token are the distribution over the levels. Asked
// in several variants and calibrated (./calibration.ts), as raw they are
// overconfident. Then the decision step (./decision.ts) picks the
// suggestion. This is the language model's protocol adapter, OpenAI Chat
// Completions, so any compatible provider works if it returns logprobs
// (local Ollama by default); `classifyPriority` picks it or the decision
// model's (./system-one.ts). Used by the server for every report,
// by the settings page's test and by the eval runner (./eval.ts), so all
// three measure the same thing.

/** Alternatives listed for the first token; OpenAI's upper limit. */
const TOP_LOGPROBS = 20;

/** Where a model is (one model's connection in the model settings). */
export interface ModelEndpoint {
  /** Includes the version path, e.g. http://127.0.0.1:11434/v1. */
  baseUrl: string;
  /** "" for none. */
  apiKey: string;
  model: string;
  /** One deadline for the whole task, so a hung model costs one timeout. */
  timeoutMs: number;
}

/** The language model's connection, or null when it is not used. */
export function llmEndpoint(model: Settings["model"]): ModelEndpoint | null {
  if (model.llmProtocol === "none") {
    return null;
  }
  return {
    baseUrl: model.llmUrl,
    apiKey: model.llmKey,
    model: model.llmModel,
    timeoutMs: model.llmTimeoutMs,
  };
}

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
  /** The model id and the API's host, e.g. "qwen3:8b @ 127.0.0.1:11434". */
  model: string;
  /** All variants together. */
  latencyMs: number;
}

// The part of the Chat Completions answer we read (`logprobs: true`): one
// entry per generated token, ours is the first.
const TokenSchema = z.object({ token: z.string(), logprob: z.number() });
const FirstTokenSchema = TokenSchema.extend({
  top_logprobs: z.array(TokenSchema).nullish(),
});
export type FirstToken = z.infer<typeof FirstTokenSchema>;
const ChatCompletionSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullish() }).nullish(),
        logprobs: z
          .object({ content: z.array(FirstTokenSchema).nullish() })
          .nullish(),
      }),
    )
    .min(1),
});
type ChatChoice = z.infer<typeof ChatCompletionSchema>["choices"][number];

/** What a caller of `chatCompletion` asks for: the messages and the answer's shape. */
interface ChatRequest {
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  max_tokens: number;
  logprobs?: boolean;
  top_logprobs?: number;
  /** A JSON object as the answer (../hint.ts). */
  response_format?: { type: "json_object" };
}

/**
 * The digits' logprobs from the first token's alternatives, or null when
 * they hold no digit 1-4. Tokens that trim to the same digit (`"1"`,
 * `" 1"`) are summed.
 */
export function labelLogprobs(
  first: FirstToken,
): { logprobs: LabelLogprobs; outsideMass: number } | null {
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
  const [one = 0, two = 0, three = 0, four = 0] = mass.map(Math.log);
  return {
    logprobs: [one, two, three, four],
    outsideMass: Math.max(0, 1 - labelMass),
  };
}

/**
 * Asks the language model at `endpoint` for the report's priority from its
 * text and its recording's digest (./digest.ts) with the priority `prompt`
 * (the answer format appended, ./prompt.ts), `variants` times
 * (one example order each, one after another: a local server answers one
 * at a time anyway) and calibrated with `temperature`; the eval overrides
 * both. A failed variant is left out of the average. Never throws: when
 * all fail, the result is the last reason in Czech (shown on the settings
 * page's test and logged), and then ONIS sets the priority by hand (D9).
 * The raw logprobs of each answered variant are for the eval's fitting.
 */
export async function classifyWith(
  endpoint: ModelEndpoint,
  prompt: string,
  { text, recording }: { text: string; recording: string },
  {
    variants = VARIANTS,
    temperature = temperatureFor(endpoint.model),
  }: { variants?: number; temperature?: number } = {},
): Promise<
  Result<Classification & { variantLogprobs: LabelLogprobs[] }, string>
> {
  const started = performance.now();
  const signal = AbortSignal.timeout(endpoint.timeoutMs);
  const answers: { logprobs: LabelLogprobs; outsideMass: number }[] = [];
  let failure = "";
  const report = userMessage(text, recording);
  for (let variant = 0; variant < variants; variant++) {
    const answer = await askVariant(
      endpoint,
      { prompt, report },
      variant,
      signal,
    );
    if (answer.ok) {
      answers.push(answer.value);
    } else {
      failure = answer.error;
    }
  }
  if (answers.length === 0) {
    return err(failure);
  }
  const variantLogprobs = answers.map(({ logprobs }) => logprobs);
  const probabilities = calibrate(variantLogprobs, temperature);
  return ok({
    probabilities,
    outsideMass:
      answers.reduce((sum, { outsideMass }) => sum + outsideMass, 0) /
      answers.length,
    priority: decide(probabilities),
    model: `${endpoint.model} @ ${URL.parse(endpoint.baseUrl)?.host ?? endpoint.baseUrl}`,
    latencyMs: Math.round(performance.now() - started),
    variantLogprobs,
  });
}

/** One Chat Completions call: the examples in `variant`'s order, then the report. */
async function askVariant(
  endpoint: ModelEndpoint,
  /** The priority prompt and the report as `userMessage` renders it. */
  { prompt, report }: { prompt: string; report: string },
  variant: number,
  signal: AbortSignal,
): Promise<Result<{ logprobs: LabelLogprobs; outsideMass: number }, string>> {
  const answer = await chatCompletion(
    endpoint,
    {
      messages: [
        { role: "system", content: prompt + PRIORITY_OUTPUT },
        ...exampleTurns(variant),
        { role: "user", content: report },
      ],
      max_tokens: 1,
      logprobs: true,
      top_logprobs: TOP_LOGPROBS,
    },
    signal,
  );
  if (!answer.ok) {
    return answer;
  }
  const choice = answer.value;
  const first = choice.logprobs?.content?.[0];
  if (first === undefined) {
    // Anthropic's compatible endpoint and OpenAI's reasoning models.
    return err(
      "Odpověď nemá logprobs: tento poskytovatel nebo model je nevrací, odhad priority s ním nejde.",
    );
  }
  const result = labelLogprobs(first);
  if (result === null) {
    return err(
      `Model neodpověděl číslicí 1–4 (odpověď: „${choice.message?.content ?? first.token}“). Žádá ji prompt?`,
    );
  }
  return ok(result);
}

/**
 * One Chat Completions call to `endpoint`'s model, at temperature 0 and
 * without thinking; returns the first choice, or why there is none in
 * Czech. Shared by the triage variants, the title (./title.ts) and the
 * hint (../hint.ts).
 */
export async function chatCompletion(
  endpoint: ModelEndpoint,
  request: ChatRequest,
  signal: AbortSignal,
): Promise<Result<ChatChoice, string>> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (endpoint.apiKey !== "") {
    headers.set("Authorization", `Bearer ${endpoint.apiKey}`);
  }
  let response: Response;
  try {
    response = await fetch(
      `${endpoint.baseUrl.replace(/\/+$/u, "")}/chat/completions`,
      {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify({
          model: endpoint.model,
          temperature: 0,
          stream: false,
          // Thinking models (qwen3) would think first; triage needs the
          // digit as token one. Unverified: providers may reject "none" for
          // a model without reasoning (then the test button shows their
          // HTTP 400).
          reasoning_effort: "none",
          ...request,
        }),
      },
    );
  } catch (error) {
    return err(`Model je nedostupný: ${String(error)}`);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    return err(
      `Model odpověděl HTTP ${response.status}: ${body.slice(0, 500)}`,
    );
  }
  const parsed = ChatCompletionSchema.safeParse(
    await response.json().catch(() => null),
  );
  if (!parsed.success) {
    return err("Odpověď není ve formátu Chat Completions.");
  }
  const [choice] = parsed.data.choices;
  assert(choice !== undefined, "the schema requires one choice");
  return ok(choice);
}

/**
 * The report's priority from the model the settings choose for it: the
 * language model (`classifyWith`) or the decision model (./system-one.ts).
 * Off, or a model not in use, is a failure like an unreachable model: the
 * priority stays with ONIS.
 */
export async function classifyPriority(
  model: Settings["model"],
  report: { text: string; recording: string },
): Promise<Result<Classification, string>> {
  switch (model.priority) {
    case "llm": {
      const endpoint = llmEndpoint(model);
      return endpoint === null
        ? err("Jazykový model se nepoužívá (Modely → Jazykový model).")
        : await classifyWith(endpoint, model.priorityPrompt, report);
    }
    case "decision":
      return model.decisionProtocol === "none"
        ? err("Rozhodovací model se nepoužívá (Modely → Rozhodovací model).")
        : await classifySystemOne(
            {
              baseUrl: model.decisionUrl,
              apiKey: model.decisionKey,
              model: model.decisionModel,
              timeoutMs: model.decisionTimeoutMs,
            },
            model.priorityPrompt,
            report,
          );
    case "off":
      return err("Odhad priority je vypnutý.");
    default:
      return exhaustiveCheck(model.priority);
  }
}

/**
 * The settings page's test: the priority's saved model on one fixed report,
 * so ONIS sees whether it answers before real reports rely on it.
 */
export async function classifySample(
  model: Settings["model"],
): Promise<Result<Classification, string>> {
  return await classifyPriority(model, {
    text: "Při ukládání preskripce chemoterapie se objeví chyba a nic se neuloží. Pacientka čeká na chemostacionáři.",
    recording: `OBRAZOVKA: Chemoterapie
KROKY (čas před otevřením hlášení):
-3 s  klik „Uložit“ [Preskripce] → POST /api/preskripce HTTP 500
STAV PŘI HLÁŠENÍ:
Aktivní okno: „Chemoterapie“
CHYBY:
Požadavky: POST /api/preskripce HTTP 500 (1×)
Konzole: Uncaught TypeError: Cannot read properties of undefined (reading 'davka')`,
  });
}

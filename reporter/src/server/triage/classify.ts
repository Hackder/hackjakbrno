import { z } from "zod/v4";
import { type Result, err, ok } from "../../shared/std.ts";
import { env } from "../env.ts";
import {
  type LabelLogprobs,
  VARIANTS,
  calibrate,
  temperatureFor,
} from "./calibration.ts";
import type { TechnicalContext } from "./context.ts";
import { type Priority, type Probabilities, decide } from "./decision.ts";
import { exampleTurns } from "./examples.ts";
import { userMessage } from "./prompt.ts";

// The probability source, approach A (error-categorization.md, section 6):
// the prompt asks for one digit 1-4, and the probabilities of those digits
// as the model's first token are the distribution over the levels. Asked
// in several variants and calibrated (./calibration.ts), as raw they are
// overconfident. Then the decision step (./decision.ts) picks the
// suggestion. The call is
// OpenAI Chat Completions, so any compatible provider works if it returns
// logprobs (local Ollama by default). Used by the server for every report,
// by the settings page's test and by the eval runner (./eval.ts), so all
// three measure the same thing.

/** Alternatives listed for the first token; OpenAI's upper limit. */
const TOP_LOGPROBS = 20;

/** Where the model is and what it is told (the portal's model settings). */
export interface ModelEndpoint {
  /** Includes the version path, e.g. http://127.0.0.1:11434/v1. */
  baseUrl: string;
  /** "" for none. */
  apiKey: string;
  model: string;
  /** The system prompt. */
  prompt: string;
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
 * Asks the model at `endpoint` for the report's priority, `variants` times
 * (one example order each, one after another: a local server answers one
 * at a time anyway) and calibrated with `temperature`; the eval overrides
 * both. A failed variant is left out of the average. Never throws: when
 * all fail, the result is the last reason in Czech (shown on the settings
 * page's test and logged), and then ONIS sets the priority by hand (D9).
 * The raw logprobs of each answered variant are for the eval's fitting.
 */
export async function classifyWith(
  endpoint: ModelEndpoint,
  text: string,
  context: TechnicalContext,
  {
    variants = VARIANTS,
    temperature = temperatureFor(endpoint.model),
  }: { variants?: number; temperature?: number } = {},
): Promise<
  Result<Classification & { variantLogprobs: LabelLogprobs[] }, string>
> {
  const started = performance.now();
  // One deadline for the whole report, so a hung model costs one timeout.
  const signal = AbortSignal.timeout(env.TRIAGE_TIMEOUT_MS);
  const answers: { logprobs: LabelLogprobs; outsideMass: number }[] = [];
  let failure = "";
  for (let variant = 0; variant < variants; variant++) {
    const answer = await askVariant(endpoint, text, context, variant, signal);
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
  text: string,
  context: TechnicalContext,
  variant: number,
  signal: AbortSignal,
): Promise<Result<{ logprobs: LabelLogprobs; outsideMass: number }, string>> {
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
          messages: [
            { role: "system", content: endpoint.prompt },
            ...exampleTurns(variant),
            { role: "user", content: userMessage(text, context) },
          ],
          max_tokens: 1,
          temperature: 0,
          logprobs: true,
          top_logprobs: TOP_LOGPROBS,
          stream: false,
          // Thinking models (qwen3) would think first; we need the digit as
          // token one. Unverified: providers may reject "none" for a model
          // without reasoning (then the test button shows their HTTP 400).
          reasoning_effort: "none",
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
  const first = choice?.logprobs?.content?.[0];
  if (first === undefined) {
    // Anthropic's compatible endpoint and OpenAI's reasoning models.
    return err(
      "Odpověď nemá logprobs: tento poskytovatel nebo model je nevrací, odhad priority s ním nejde.",
    );
  }
  const result = labelLogprobs(first);
  if (result === null) {
    return err(
      `Model neodpověděl číslicí 1–4 (odpověď: „${choice?.message?.content ?? first.token}“). Žádá ji prompt?`,
    );
  }
  return ok(result);
}

/**
 * The settings page's test: the saved model on one fixed report, so ONIS
 * sees whether it answers a digit with logprobs before real reports rely
 * on it.
 */
export async function classifySample(
  endpoint: ModelEndpoint,
): Promise<Result<Classification, string>> {
  return await classifyWith(
    endpoint,
    "Při ukládání preskripce chemoterapie se objeví chyba a nic se neuloží. Pacientka čeká na chemostacionáři.",
    {
      screen: "Chemoterapie",
      url: "http://nis.local/chemoterapie/preskripce",
      recording: {
        consoleErrors: [
          "Uncaught TypeError: Cannot read properties of undefined (reading 'davka')",
        ],
        requests: [
          {
            method: "POST",
            url: "http://nis.local/api/preskripce",
            status: 500,
            durationMs: 412,
          },
        ],
      },
    },
  );
}

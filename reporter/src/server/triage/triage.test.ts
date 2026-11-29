import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { z } from "zod/v4";
import type { ReportInput } from "../../shared/report.ts";
import { jsonParse } from "../../shared/std.ts";
import { PRIORITY_DECISION_PROMPT } from "../prompts.ts";
import { settingsFrom } from "../settings.ts";
import { VARIANTS, calibrate } from "./calibration.ts";
import {
  type FirstToken,
  classifyPriority,
  classifyWith,
  labelLogprobs,
} from "./classify.ts";
import { extractContext } from "./context.ts";
import { PRIORITIES, decide } from "./decision.ts";
import { PRIORITY_OUTPUT } from "./prompt.ts";
import { decisionQuestion } from "./system-one.ts";
import { cleanTitle, titleWith } from "./title.ts";

await test("decide: a 25 % chance of Kritická is enough to escalate (section 7)", () => {
  assert.equal(
    decide({ Kritická: 0.25, Vysoká: 0.6, Střední: 0.15, Nízká: 0 }),
    "Kritická",
  );
  assert.equal(
    decide({ Kritická: 0.05, Vysoká: 0.1, Střední: 0.8, Nízká: 0.05 }),
    "Střední",
  );
  assert.equal(
    decide({ Kritická: 0, Vysoká: 0, Střední: 0.1, Nízká: 0.9 }),
    "Nízká",
  );
});

await test("labelLogprobs + calibrate: sums digit variants, renormalizes, keeps the outside mass", () => {
  const result = labelLogprobs({
    token: "2",
    logprob: Math.log(0.5),
    top_logprobs: [
      { token: "2", logprob: Math.log(0.5) },
      { token: " 2", logprob: Math.log(0.1) },
      { token: "1", logprob: Math.log(0.2) },
      { token: "Vys", logprob: Math.log(0.1) },
      { token: "4\n", logprob: Math.log(0.0) },
    ],
  });
  assert.ok(result !== null);
  const { logprobs, outsideMass } = result;
  // T = 1 with one variant: the digits' mass renormalized, nothing else.
  const probabilities = calibrate([logprobs], 1);
  assert.ok(Math.abs(probabilities.Vysoká - 0.75) < 1e-9);
  assert.ok(Math.abs(probabilities.Kritická - 0.25) < 1e-9);
  assert.equal(probabilities.Střední, 0);
  assert.equal(probabilities.Nízká, 0);
  assert.ok(Math.abs(outsideMass - 0.2) < 1e-9);
  // Without alternatives, the chosen token alone counts.
  const alone = labelLogprobs({ token: "3", logprob: Math.log(0.9) });
  assert.ok(alone !== null);
  assert.equal(calibrate([alone.logprobs], 1).Střední, 1);
  assert.equal(
    labelLogprobs({
      token: "Vys",
      logprob: -0.1,
      top_logprobs: [],
    }),
    null,
  );
});

await test("calibrate: averages the variants, a higher temperature spreads the mass", () => {
  const sure = [Math.log(0.9), Math.log(0.1), -Infinity, -Infinity] as const;
  const other = [Math.log(0.1), Math.log(0.9), -Infinity, -Infinity] as const;
  const mean = calibrate([[...sure], [...other]], 1);
  assert.ok(Math.abs(mean.Kritická - 0.5) < 1e-9);
  assert.ok(Math.abs(mean.Vysoká - 0.5) < 1e-9);
  // T = 2 is the square root of the odds: 9:1 becomes 3:1.
  const spread = calibrate([[...sure]], 2);
  assert.ok(Math.abs(spread.Kritická - 0.75) < 1e-9);
  assert.equal(spread.Střední, 0);
});

/** The fake's fixed Chat Completions answer. */
interface ChatAnswer {
  choices: {
    message: { content: string };
    logprobs: { content: FirstToken[] } | null;
  }[];
}

/** What the fake received. */
interface SeenRequest {
  path: string | undefined;
  auth: string | undefined;
  body: unknown;
}

/** A fake model server always answering `answer` (with HTTP `status`). */
async function fakeModel(
  answer:
    | ChatAnswer
    | ReturnType<typeof systemOneAnswer>
    | typeof VLLM_ANSWER
    | { detail: string },
  status = 200,
): Promise<{
  baseUrl: string;
  requests: SeenRequest[];
  close: () => void;
}> {
  const requests: SeenRequest[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      const json = jsonParse(body);
      requests.push({
        path: req.url,
        auth: req.headers.authorization,
        body: json.ok ? json.value : null,
      });
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return {
    // A trailing slash, which the join must not double.
    baseUrl: `http://127.0.0.1:${port}/v1/`,
    requests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

const NO_RECORDING = "Záznam z prohlížeče není k dispozici.";

await test("classifyWith: reads the first token's top_logprobs of a Chat Completions answer", async () => {
  const model = await fakeModel({
    choices: [
      {
        message: { content: "1" },
        logprobs: {
          content: [
            {
              token: "1",
              logprob: Math.log(0.6),
              top_logprobs: [
                { token: "1", logprob: Math.log(0.6) },
                { token: "2", logprob: Math.log(0.4) },
              ],
            },
          ],
        },
      },
    ],
  });
  const endpoint = {
    baseUrl: model.baseUrl,
    apiKey: "secret",
    model: "m",
    timeoutMs: 5000,
  };
  const result = await classifyWith(endpoint, "P", {
    text: "Nejde nic",
    recording: NO_RECORDING,
  });
  model.close();
  assert.ok(result.ok);
  assert.ok(Math.abs(result.value.probabilities.Kritická - 0.6) < 1e-9);
  assert.equal(result.value.priority, "Kritická");
  assert.match(result.value.model, /^m @ 127\.0\.0\.1:\d+$/u);
  // One call per variant: the system prompt, the examples, the report last.
  assert.equal(model.requests.length, VARIANTS);
  assert.equal(result.value.variantLogprobs.length, VARIANTS);
  assert.partialDeepStrictEqual(model.requests[0], {
    path: "/v1/chat/completions",
    auth: "Bearer secret",
    body: {
      model: "m",
      max_tokens: 1,
      logprobs: true,
      messages: [
        { role: "system", content: `P${PRIORITY_OUTPUT}` },
        { role: "user" },
      ],
    },
  });
  const sent = z
    .object({ messages: z.array(z.object({ content: z.string() })) })
    .array()
    .parse(model.requests.map(({ body }) => body));
  assert.equal(
    sent[0]?.messages.at(-1)?.content,
    `<hlaseni>\nNejde nic\n</hlaseni>\n<zaznam>\n${NO_RECORDING}\n</zaznam>`,
  );
  // The variants differ in the examples' order.
  assert.notDeepEqual(sent[0].messages, sent[1]?.messages);
});

await test("classifyWith: an answer without logprobs is its own failure", async () => {
  const model = await fakeModel({
    choices: [{ message: { content: "2" }, logprobs: null }],
  });
  const endpoint = {
    baseUrl: model.baseUrl,
    apiKey: "",
    model: "m",
    timeoutMs: 5000,
  };
  const result = await classifyWith(endpoint, "P", {
    text: "Nejde nic",
    recording: NO_RECORDING,
  });
  model.close();
  assert.ok(!result.ok);
  assert.match(result.error, /nemá logprobs/u);
  assert.deepEqual(
    model.requests.map(({ auth }) => auth),
    Array.from({ length: VARIANTS }, () => undefined),
  );
});

/** A System One Score answer as its API reference shows it, for our four levels. */
function systemOneAnswer(probabilities: Record<string, number>) {
  return {
    model: "jev-1.14.0",
    answers: {
      priority: {
        type: "score",
        score: 1.4,
        confidence: 0.35,
        legend: {
          "0": "Nízká",
          "1": "Střední",
          "2": "Vysoká",
          "3": "Kritická",
        },
        probabilities,
      },
    },
    usage: { input_tokens: 900, output_tokens: 20 },
  };
}

const DECISION_PROMPT = `Jak vážné?

## Nízká
Dotaz.
- „Kde to najdu?“

## Střední
Jeden uživatel.

## Vysoká
Klíčový proces
stojí.

## Kritická
Ohrožený pacient.`;

/** The model settings with the decision model at `url` doing the priority. */
function decisionSettings(url: string, key = "decision-key") {
  return {
    ...settingsFrom(new Map()).model,
    ...settingsFrom(new Map()).tasks,
    priority: "decision" as const,
    decisionProtocol: "systemone" as const,
    decisionUrl: url,
    decisionKey: key,
    decisionTimeoutMs: 5000,
    decisionPrompt: DECISION_PROMPT,
  };
}

const REPORT = { text: "Nejde nic", recording: NO_RECORDING };

await test("classifyPriority: the decision model's Score probabilities go to decide() without calibration", async () => {
  const decision = await fakeModel(
    systemOneAnswer({ "0": 0.05, "1": 0.45, "2": 0.4, "3": 0.1 }),
  );
  const result = await classifyPriority(
    decisionSettings(decision.baseUrl),
    REPORT,
  );
  decision.close();
  assert.ok(result.ok);
  const { probabilities, outsideMass, priority, model } = result.value;
  const expected = { Kritická: 0.1, Vysoká: 0.4, Střední: 0.45, Nízká: 0.05 };
  for (const level of PRIORITIES) {
    assert.ok(Math.abs(probabilities[level] - expected[level]) < 1e-9);
  }
  assert.ok(outsideMass < 1e-9);
  // Střední is likeliest, but a 50 % chance of worse costs more.
  assert.equal(priority, "Vysoká");
  assert.match(model, /^jev-1\.14\.0 @ 127\.0\.0\.1:\d+$/u);
  // One call: the report as the state, the prompt as one Score question
  // with a structured level per section.
  assert.deepEqual(decision.requests, [
    {
      path: "/v1/systemone",
      auth: "Bearer decision-key",
      body: {
        model: "jev-latest",
        state: { hlaseni: "Nejde nic", zaznam: NO_RECORDING },
        questions: {
          priority: {
            type: "score",
            instructions: "Jak vážné?",
            criteria: [
              { level: "Nízká", what: "Dotaz.", examples: ["„Kde to najdu?“"] },
              { level: "Střední", what: "Jeden uživatel.", examples: [] },
              { level: "Vysoká", what: "Klíčový proces stojí.", examples: [] },
              { level: "Kritická", what: "Ohrožený pacient.", examples: [] },
            ],
          },
        },
      },
    },
  ]);
});

await test("decisionQuestion: the default prompt has the four levels, a prompt without them is a reason", () => {
  const question = decisionQuestion(PRIORITY_DECISION_PROMPT);
  assert.ok(question.ok);
  assert.ok(
    question.value.criteria.every(({ examples }) => examples.length > 0),
  );
  const broken = decisionQuestion("Jak vážné?\n\n## Nízká\nDotaz.");
  assert.ok(!broken.ok);
  assert.match(broken.error, /## Kritická/u);
});

await test("classifyPriority: what the decision model's levels lack of 1 is the outside mass", async () => {
  const decision = await fakeModel(systemOneAnswer({ "0": 0.6, "1": 0.2 }));
  const result = await classifyPriority(
    decisionSettings(decision.baseUrl),
    REPORT,
  );
  decision.close();
  assert.ok(result.ok);
  assert.ok(Math.abs(result.value.outsideMass - 0.2) < 1e-9);
  assert.ok(Math.abs(result.value.probabilities.Nízká - 0.75) < 1e-9);
  assert.equal(result.value.probabilities.Kritická, 0);
});

await test("classifyPriority: a decision model failure is a reason, like the language model's", async () => {
  const decision = await fakeModel({ detail: "Invalid API key" }, 401);
  const refused = await classifyPriority(
    decisionSettings(decision.baseUrl),
    REPORT,
  );
  decision.close();
  assert.ok(!refused.ok);
  assert.match(refused.error, /HTTP 401.*Invalid API key/u);
});

// A local vLLM's answer: no usage, a diagnostics object with the mass the
// levels' tokens had.
const VLLM_ANSWER = {
  model: "Qwen/Qwen3-8B",
  answers: {
    priority: {
      type: "score",
      probabilities: { "0": 0.1, "1": 0.2, "2": 0.3, "3": 0.4 },
    },
  },
  diagnostics: { label_mass: 0.9 },
};

await test("classifyPriority: a local vLLM without a key gets no Authorization, and its label mass is the levels'", async () => {
  const vllm = await fakeModel(VLLM_ANSWER);
  const result = await classifyPriority(
    { ...decisionSettings(vllm.baseUrl, ""), decisionModel: "Qwen/Qwen3-8B" },
    REPORT,
  );
  vllm.close();
  assert.ok(result.ok);
  assert.equal(result.value.priority, "Kritická");
  assert.ok(Math.abs(result.value.outsideMass - 0.1) < 1e-9);
  assert.match(result.value.model, /^Qwen\/Qwen3-8B @ 127\.0\.0\.1:\d+$/u);
  assert.equal(vllm.requests[0]?.auth, undefined);
});

await test("classifyPriority: off, or its model not in use, is a reason without a call", async () => {
  const model = await fakeModel({ detail: "not called" }, 500);
  const settings = {
    ...decisionSettings(model.baseUrl),
    llmUrl: model.baseUrl,
  };
  const results = await Promise.all([
    classifyPriority({ ...settings, priority: "off" }, REPORT),
    classifyPriority({ ...settings, decisionProtocol: "none" }, REPORT),
    classifyPriority(
      { ...settings, priority: "llm", llmProtocol: "none" },
      REPORT,
    ),
  ]);
  model.close();
  assert.deepEqual(
    results.map((result) => (result.ok ? "" : result.error)),
    [
      "Odhad priority je vypnutý.",
      "Rozhodovací model se nepoužívá (Modely → Rozhodovací model).",
      "Jazykový model se nepoužívá (Modely → Jazykový model).",
    ],
  );
  assert.equal(model.requests.length, 0);
});

await test("extractContext: failed or slow requests and console errors from the recording", () => {
  function network(status: number, durationMs: number, url: string) {
    return {
      type: 5,
      timestamp: 1,
      data: {
        tag: "network",
        payload: { method: "POST", url, status, durationMs },
      },
    };
  }
  function consoleError(...args: string[]) {
    return {
      type: 6,
      timestamp: 2,
      data: {
        plugin: "rrweb/console@1",
        payload: {
          level: "error",
          trace: [],
          payload: args.map((a) => JSON.stringify(a)),
        },
      },
    };
  }
  const input: ReportInput = {
    message: "Nejde uložit chemoterapii",
    pageUrl: "http://nis.local/chemo/42",
    pageTitle: "Chemoterapie",
    userAgent: "test",
    attachments: [],
    events: [
      { type: 4, timestamp: 0, data: { href: "http://nis.local/chemo/42" } },
      network(200, 120, "http://nis.local/api/ok"),
      network(500, 80, "http://nis.local/api/save"),
      network(200, 4200, "http://nis.local/api/slow"),
      network(0, 10, "http://nis.local/api/offline"),
      consoleError("Uncaught TypeError: x is undefined"),
      consoleError("Uncaught TypeError: x is undefined"),
      {
        type: 6,
        timestamp: 3,
        data: {
          plugin: "rrweb/console@1",
          payload: { level: "warn", trace: [], payload: ['"just a warning"'] },
        },
      },
      consoleError("Save failed", "x".repeat(500)),
    ],
  };
  const context = extractContext(input);
  assert.equal(context.screen, "Chemoterapie");
  assert.ok(context.recording !== null);
  assert.deepEqual(
    context.recording.requests.map(({ url, status }) => `${status} ${url}`),
    [
      "500 http://nis.local/api/save",
      "200 http://nis.local/api/slow",
      "0 http://nis.local/api/offline",
    ],
  );
  const errors = context.recording.consoleErrors;
  assert.equal(errors.length, 2);
  assert.equal(errors[0], "Uncaught TypeError: x is undefined");
  assert.match(errors[1] ?? "", /^Save failed x{188}…$/u);
});

await test("cleanTitle: first line, no wrapping quotes or trailing period, capped at 100", () => {
  assert.equal(
    cleanTitle(
      " „Uložení preskripce chemoterapie selže (HTTP 500).“ \nVysvětlení",
    ),
    "Uložení preskripce chemoterapie selže (HTTP 500)",
  );
  assert.equal(cleanTitle('"Nejde tisk"'), "Nejde tisk");
  assert.equal(cleanTitle("Nelze číst 'davka'"), "Nelze číst 'davka'");
  assert.equal(cleanTitle("  \n"), "");
  const long = cleanTitle("a".repeat(150));
  assert.equal(long.length, 100);
  assert.ok(long.endsWith("…"));
});

await test("titleWith: empty text skips the model, its marker gets the fixed title", async () => {
  const model = await fakeModel({
    choices: [{ message: { content: "BEZ POPISU." }, logprobs: null }],
  });
  const endpoint = {
    baseUrl: model.baseUrl,
    apiKey: "",
    model: "m",
    timeoutMs: 5000,
  };
  const prompt = "T {{NO_DESCRIPTION}}";
  try {
    assert.deepEqual(
      await titleWith(endpoint, prompt, { text: "  ", screen: "" }),
      {
        ok: true,
        value: "Hlášení bez popisu: NIS",
      },
    );
    assert.equal(model.requests.length, 0);
    assert.deepEqual(
      await titleWith(endpoint, prompt, {
        text: "sdlbrlibeigb",
        screen: "Čekárna",
      }),
      {
        ok: true,
        value: "Hlášení bez popisu: Čekárna",
      },
    );
  } finally {
    model.close();
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportInput } from "../../shared/report.ts";
import { probabilitiesFromLogprobs } from "./classify.ts";
import { extractContext } from "./context.ts";
import { decide } from "./decision.ts";
import { userMessage } from "./prompt.ts";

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

await test("probabilitiesFromLogprobs: sums digit variants, renormalizes, keeps the outside mass", () => {
  const result = probabilitiesFromLogprobs({
    logprobs: [
      {
        token: "2",
        logprob: Math.log(0.5),
        top_logprobs: [
          { token: "2", logprob: Math.log(0.5) },
          { token: " 2", logprob: Math.log(0.1) },
          { token: "1", logprob: Math.log(0.2) },
          { token: "Vys", logprob: Math.log(0.1) },
          { token: "4\n", logprob: Math.log(0.0) },
        ],
      },
      { token: "\n", logprob: 0, top_logprobs: [{ token: "3", logprob: 0 }] },
    ],
  });
  assert.ok(result !== null);
  const { probabilities, outsideMass } = result;
  assert.ok(Math.abs(probabilities.Vysoká - 0.75) < 1e-9);
  assert.ok(Math.abs(probabilities.Kritická - 0.25) < 1e-9);
  assert.equal(probabilities.Střední, 0);
  assert.equal(probabilities.Nízká, 0);
  assert.ok(Math.abs(outsideMass - 0.2) < 1e-9);
});

await test("probabilitiesFromLogprobs: no digit or no logprobs is no answer", () => {
  assert.equal(
    probabilitiesFromLogprobs({
      logprobs: [
        {
          token: "Vys",
          logprob: -0.1,
          top_logprobs: [{ token: "Vys", logprob: -0.1 }],
        },
      ],
    }),
    null,
  );
  assert.equal(probabilitiesFromLogprobs({}), null);
  // Without alternatives, the chosen token alone counts.
  const alone = probabilitiesFromLogprobs({
    logprobs: [{ token: "3", logprob: Math.log(0.9) }],
  });
  assert.equal(alone?.probabilities.Střední, 1);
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

  const message = userMessage(input.message, context);
  assert.match(message, /<hlaseni>\nNejde uložit chemoterapii\n<\/hlaseni>/u);
  assert.match(
    message,
    /POST http:\/\/nis\.local\/api\/save → HTTP 500, 80 ms/u,
  );
  assert.match(message, /api\/offline → bez odpovědi/u);
});

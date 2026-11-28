import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { z } from "zod/v4";
import { jsonParse } from "../shared/std.ts";
import { irisQuery } from "./iris.ts";
import { reportText } from "./similarity.ts";

await test("reportText: the words, the screen, the errors, failed requests without ids", () => {
  const text = reportText({
    message: " Výsledky se nenačtou. ",
    pageUrl: "http://nis.mou.cz/",
    pageTitle: "Laboratorní výsledky",
    userAgent: "Chrome",
    events: [
      {
        type: 5,
        timestamp: 1,
        data: {
          tag: "network",
          payload: {
            method: "GET",
            url: "http://nis.mou.cz/api/patients/1042/lab?x=1",
            status: 500,
            durationMs: 80,
          },
        },
      },
      {
        type: 5,
        timestamp: 2,
        data: {
          tag: "network",
          payload: {
            method: "GET",
            url: "http://nis.mou.cz/api/slow",
            status: 200,
            durationMs: 5000,
          },
        },
      },
      {
        type: 6,
        timestamp: 3,
        data: {
          plugin: "rrweb/console@1",
          payload: { level: "error", payload: ['"TypeError: x is undefined"'] },
        },
      },
    ],
  });
  assert.equal(
    text,
    [
      "Výsledky se nenačtou.",
      "Obrazovka: Laboratorní výsledky",
      "Chyba: TypeError: x is undefined",
      "Požadavek: GET /api/patients/:id/lab 500",
    ].join("\n"),
  );
});

// Answers as IRIS 2026.3 answered the same calls (status, body).
const ANSWERS = new Map([
  [
    "rows",
    {
      status: 200,
      body: '{"status":{"errors":[],"summary":""},"console":[],"result":{"content":[{"ItemId":"1","Score":0.958}]}}',
    },
  ],
  [
    "sqlError",
    {
      status: 200,
      body: `{"status":{"errors":[{"error":"ERROR #5540: SQLCODE: -29 Message:  Field 'NOPE' not found","code":5540,"domain":"%ObjectErrors","id":"SQLCode","params":["-29"]}],"summary":""},"console":[],"result":{}}`,
    },
  ],
  ["login", { status: 401, body: "" }],
]);

await test("irisQuery: rows parsed, an SQL error and a failed login thrown", async () => {
  // The fake answers by the statement it gets.
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      const json = jsonParse(body);
      const { query } = z
        .object({ query: z.string() })
        .parse(json.ok ? json.value : null);
      const answer = ANSWERS.get(query) ?? { status: 500, body: "" };
      response.writeHead(answer.status, { "Content-Type": "application/json" });
      response.end(answer.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = z.object({ port: z.number() }).parse(server.address());
  const iris = {
    enabled: true,
    url: `http://127.0.0.1:${String(port)}`,
    user: "u",
    password: "p",
    timeoutMs: 2000,
  };
  const row = z.object({ ItemId: z.string(), Score: z.number() });
  try {
    assert.deepEqual(await irisQuery(iris, row, "rows"), [
      { ItemId: "1", Score: 0.958 },
    ]);
    await assert.rejects(irisQuery(iris, row, "sqlError"), /SQLCODE: -29/);
    await assert.rejects(irisQuery(iris, row, "login"), /401/);
  } finally {
    server.close();
  }
});

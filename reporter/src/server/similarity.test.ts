import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { z } from "zod/v4";
import { jsonParse } from "../shared/std.ts";
import { irisQuery } from "./iris.ts";
import { reportKeys } from "./similarity.ts";

// rrweb events as the recorder sends them (triage/context.ts).
function consoleError(message: string) {
  return {
    type: 6,
    timestamp: 1,
    data: {
      plugin: "rrweb/console@1",
      payload: { level: "error", payload: [JSON.stringify(message)] },
    },
  };
}

function request(method: string, url: string, status: number) {
  return {
    type: 5,
    timestamp: 2,
    data: { tag: "network", payload: { method, url, status, durationMs: 80 } },
  };
}

const REPORT = {
  message: " Výsledky se nenačtou. ",
  pageUrl: "http://nis.mou.cz/",
  pageTitle: "Laboratorní výsledky",
};

await test("reportKeys: the signature keeps the bug and drops what varies", () => {
  const cases: [
    string,
    ReturnType<typeof consoleError | typeof request>[],
    string,
  ][] = [
    [
      "host, port, hashed bundle, line:column",
      [
        consoleError(
          "TypeError: Cannot read properties of undefined (reading 'dose') at http://nis.mou.cz:8080/assets/index-BX7kq2pL.js:1:23456",
        ),
      ],
      "typeerror: cannot read properties of undefined (reading 'dose') at /assets/#.js",
    ],
    [
      "ids, uuid and query string of a failed request",
      [
        request(
          "GET",
          "http://nis.mou.cz/api/patients/1042/chemo-plans/7f3c9a2e-1b4d-4c8e-9f01-23456789abcd?ts=1732790000",
          500,
        ),
      ],
      "GET /api/patients/#/chemo-plans/# 500",
    ],
    [
      "the latest error and the latest failed request; timestamps, numbers",
      [
        consoleError("Error: old one"),
        request("GET", "http://nis.mou.cz/api/slow", 200),
        request("POST", "http://nis.mou.cz/api/orders/88231", 0),
        consoleError(
          "Error: Request failed at 2026-11-28T10:15:03.120Z, order 88231",
        ),
      ],
      "error: request failed at #, order # | POST /api/orders/# 0",
    ],
    ["no errors: no signature", [], ""],
  ];
  for (const [name, events, signature] of cases) {
    assert.equal(reportKeys({ ...REPORT, events }).signature, signature, name);
  }
});

await test("reportKeys: words and errors apart, the screen", () => {
  assert.deepEqual(
    reportKeys({
      ...REPORT,
      events: [
        consoleError("TypeError: x is undefined"),
        request("GET", "http://nis.mou.cz/api/patients/1042/lab?x=1", 500),
      ],
    }),
    {
      screen: "Laboratorní výsledky",
      signature: "typeerror: x is undefined | GET /api/patients/#/lab 500",
      description: "Výsledky se nenačtou.",
      errors: "typeerror: x is undefined\nGET /api/patients/#/lab 500",
    },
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

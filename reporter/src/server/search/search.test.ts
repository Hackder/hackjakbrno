import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { createClient } from "@libsql/client";
import { z } from "zod/v4";
import { ReportInputSchema } from "../../shared/report.ts";
import { jsonParse } from "../../shared/std.ts";
import { type Embedder, builtinBackend } from "./builtin.ts";
import { irisQuery } from "./iris.ts";
import { type ReportKeys, reportKeys } from "./keys.ts";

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

await test("reportKeys: a 4xx is the same error only with the same refusal", () => {
  // Real recordings: the same 422 on verify, "plan not approved" (S10) and
  // the 14:30 ordering cutoff (S44, S45: other users and times).
  function keys(scenario: string): ReportKeys {
    const file = new URL(
      `../../../seed/baseline/${scenario}.json.gz`,
      import.meta.url,
    );
    const json = jsonParse(gunzipSync(readFileSync(file)).toString());
    assert.ok(json.ok);
    const { report } = z
      .object({ report: ReportInputSchema })
      .parse(json.value);
    return reportKeys(report);
  }
  function signature(scenario: string): string {
    return keys(scenario).signature;
  }
  assert.equal(
    signature("S10"),
    "POST /api/patients/#/chemo-plans/#/verify 422 nepodařilo se provést verifikaci podání! plán není schválen.",
  );
  assert.notEqual(signature("S10"), signature("S44"));
  assert.equal(signature("S44"), signature("S45"));
  // The error texts differ too: no 100 % "podobná chyba" between refusals.
  assert.notEqual(keys("S10").errors, keys("S44").errors);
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

// The built-in backend on a fresh database file.
async function builtin(embedder: Embedder | null) {
  const folder = await mkdtemp(join(tmpdir(), "reporter-search-"));
  const client = createClient({ url: `file:${join(folder, "search.db")}` });
  return {
    client,
    backend: builtinBackend(client, embedder),
    async [Symbol.asyncDispose]() {
      client.close();
      await rm(folder, { recursive: true });
    },
  };
}

function report(fields: Partial<ReportKeys>): ReportKeys {
  return {
    screen: "",
    signature: "",
    description: "",
    errors: "",
    ...fields,
  };
}

/** One dimension per topic (the words of a topic share it), one for none, `pad` zeros. */
function topicEmbedder(
  model: string,
  pad: number,
): Embedder & { calls: number } {
  const topics = [/tisk|předpis|recept/u, /výsled|laborat/u, /ulož/u];
  const embedder = {
    model,
    calls: 0,
    embed(texts: string[]) {
      embedder.calls += 1;
      const vectors = texts.map((text) => {
        const hits = topics.map((topic) =>
          topic.test(text.toLowerCase()) ? 1 : 0,
        );
        return [
          ...hits,
          hits.includes(1) ? 0 : 1,
          ...Array<number>(pad).fill(0),
        ];
      });
      return Promise.resolve(vectors);
    },
  };
  return embedder;
}

await test("built-in: words with Czech diacritics and endings, the same error first, the screen", async () => {
  await using search = await builtin(null);
  const { backend } = search;
  await backend.index(
    "report",
    1,
    report({
      screen: "Laboratorní výsledky",
      description: "Výsledky krve se nenačtou.",
    }),
  );
  await backend.index(
    "report",
    2,
    report({
      screen: "Laboratorní výsledky",
      description: "Laboratorní výsledky krve se nenačítají",
    }),
  );
  await backend.index(
    "report",
    3,
    report({ screen: "Chemoterapie", description: "Tisk receptu nefunguje" }),
  );
  await backend.index(
    "report",
    4,
    report({
      screen: "Chemoterapie",
      signature: "typeerror: x | GET /api/plan/# 500",
      description: "Zamrzlo to",
    }),
  );
  await backend.index(
    "report",
    5,
    report({
      screen: "Objednávání",
      signature: "typeerror: x | GET /api/plan/# 500",
      description: "Nejde uložit objednávku",
    }),
  );

  assert.deepEqual(
    (await backend.search("report", { like: 1 }, { limit: 5 })).map(
      ({ id, reason }) => ({ id, reason }),
    ),
    [{ id: 2, reason: "description" }],
  );
  // Typed without diacritics, still found; a stored item's own text is 1.
  const typed = await backend.search(
    "report",
    { fields: { description: "vysledky krve nenactou" } },
    { limit: 5 },
  );
  assert.deepEqual(
    typed.map(({ id }) => id),
    [1, 2],
  );
  assert.equal(typed[0]?.score, 1);
  assert.deepEqual(
    (await backend.search("report", { like: 4 }, { limit: 5 })).map(
      ({ id, reason, score }) => ({ id, reason, score }),
    ),
    [{ id: 5, reason: "exact", score: 1 }],
  );
  // Replaced, then removed.
  await backend.index(
    "report",
    2,
    report({ description: "Něco úplně jiného" }),
  );
  assert.deepEqual(
    await backend.search("report", { like: 1 }, { limit: 5 }),
    [],
  );
  await backend.remove("report", { id: 1 });
  assert.deepEqual(
    await backend.search("report", { like: 1 }, { limit: 5 }),
    [],
  );
});

await test("built-in: vectors find what words miss, the better of the two counts, a new model re-embeds", async () => {
  const first = topicEmbedder("topics", 0);
  await using search = await builtin(first);
  const { backend, client } = search;
  await backend.index(
    "report",
    1,
    report({ description: "Nejde vytisknout předpis" }),
  );
  await backend.index(
    "report",
    2,
    report({ description: "Tiskárna netiskne recept" }),
  );
  await backend.index(
    "report",
    3,
    report({ description: "Výsledky krve se nenačtou" }),
  );
  await backend.index(
    "report",
    4,
    report({ description: "Výsledky krve se nenačítají" }),
  );

  // Before the vectors are filled: words only.
  assert.deepEqual(
    await backend.search("report", { like: 1 }, { limit: 5 }),
    [],
  );
  await backend.catchUp();
  const byMeaning = await backend.search("report", { like: 1 }, { limit: 5 });
  assert.deepEqual(
    byMeaning.map(({ id, reason }) => ({ id, reason })),
    [{ id: 2, reason: "description" }],
  );
  assert(byMeaning[0] !== undefined && byMeaning[0].score > 0.99);
  // A query's text is embedded on the spot.
  assert.deepEqual(
    (
      await backend.search(
        "report",
        { fields: { description: "tisk" } },
        { limit: 5 },
      )
    )
      .map(({ id }) => id)
      .toSorted((a, b) => a - b),
    [1, 2],
  );
  // By words only: nothing embedded, the meaning's match left out.
  const calls = first.calls;
  assert.deepEqual(
    (
      await backend.search(
        "report",
        { fields: { description: "tisk" } },
        { limit: 5, wordsOnly: true },
      )
    ).map(({ id }) => id),
    [2],
  );
  assert.equal(first.calls, calls);
  // Words and vectors agree on 3 and 4.
  assert.deepEqual(
    (await backend.search("report", { like: 3 }, { limit: 5 })).map(
      ({ id }) => id,
    ),
    [4],
  );

  // Another model with another dimension: the old vectors go, new ones come.
  const second = topicEmbedder("topics-padded", 2);
  const next = builtinBackend(client, second);
  assert.deepEqual(
    await next.search("report", { like: 1 }, { limit: 5 }),
    [],
    "the old model's vectors are not used",
  );
  await next.catchUp();
  assert.equal(second.calls, 1, "every text again, in one batch");
  assert.deepEqual(
    (await next.search("report", { like: 1 }, { limit: 5 })).map(
      ({ id }) => id,
    ),
    [2],
  );
  await next.catchUp();
  assert.equal(second.calls, 1, "nothing left to embed");
  // A report indexed after the fill has no vector yet: searching from it, and
  // through it as a candidate, still works.
  await next.index(
    "report",
    5,
    report({ description: "Nejde vytisknout předpis znovu" }),
  );
  assert.deepEqual(
    (await next.search("report", { like: 5 }, { limit: 5 })).map(
      ({ id }) => id,
    ),
    [1],
  );
  assert((await next.search("report", { like: 1 }, { limit: 5 })).length > 0);
});

await test("built-in: manual chunks by typed words, removed by manual", async () => {
  await using search = await builtin(null);
  const { backend } = search;
  const long =
    "Objednání pacienta na vyšetření: v modulu Objednávání zvolte pracoviště, termín a typ výkonu, pak potvrďte tlačítkem Uložit. Pacient dostane zprávu.";
  await backend.index("document_chunk", 10, { text: long, document: "1" });
  await backend.index("document_chunk", 11, {
    text: "Tisk propouštěcí zprávy z modulu Dokumentace.",
    document: "1",
  });
  await backend.index("document_chunk", 20, {
    text: "Plán chemoterapie založíte v modulu Chemoterapie.",
    document: "2",
  });
  // Two typed words in a long text: all of them found, so a full score.
  const found = await backend.search(
    "document_chunk",
    { fields: { text: "objednani vysetreni" } },
    { limit: 5 },
  );
  assert.deepEqual(
    found.map(({ id, score }) => ({ id, score })),
    [{ id: 10, score: 1 }],
  );
  // Half the words: still a hit; a third: not.
  assert.deepEqual(
    (
      await backend.search(
        "document_chunk",
        { fields: { text: "plán ozařování" } },
        { limit: 5 },
      )
    ).map(({ id }) => id),
    [20],
  );
  assert.deepEqual(
    await backend.search(
      "document_chunk",
      { fields: { text: "plán ozařování mozku" } },
      { limit: 5 },
    ),
    [],
  );
  await backend.remove("document_chunk", { group: "1" });
  assert.deepEqual(
    await backend
      .search("document_chunk", { fields: { text: "modulu" } }, { limit: 5 })
      .then((hits) => hits.map(({ id }) => id)),
    [20],
  );
});

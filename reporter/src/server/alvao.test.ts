import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod/v4";
import { createTicket } from "./alvao.tsx";
import { settingsFrom } from "./settings.ts";

// ALVAO as far as createTicket calls it: a requester search knowing three
// people, fuzzy (a part of the name or login), refusing the login "?" with
// a 400, ticket creation recording
// the request (failing after it when `timeOutNext`, like a timeout after
// ALVAO took it), and the ticket search by description text.
const PEOPLE = [
  { id: 1, name: "Petr Křápek", login: "U5092" },
  { id: 4, name: "Eva Svobodová", login: "" },
  { id: 7, name: "Jan U50", login: "U5099" },
];
const CreatedSchema = z.object({
  requester: z.object({ id: z.number() }),
  descriptionHtml: z.string(),
});
let created: z.infer<typeof CreatedSchema>[] = [];
let timeOutNext = false;
globalThis.fetch = (input, init) => {
  // alvao.tsx fetches by URL string and posts JSON text.
  const url = new URL(z.string().parse(input));
  const query = /suggestRequesters\(query='(.*)'\)$/u.exec(
    decodeURIComponent(url.pathname),
  )?.[1];
  if (query === "?") {
    return Promise.resolve(new Response("Bad query", { status: 400 }));
  }
  if (query !== undefined) {
    const found = PEOPLE.filter(
      (person) =>
        person.name.includes(query) ||
        query.includes(person.name) ||
        person.login.toLowerCase().includes(query.toLowerCase()),
    );
    return Promise.resolve(Response.json(found));
  }
  const contains = /^contains\(descriptionHtml,'(.*)'\)$/u.exec(
    url.searchParams.get("$filter") ?? "",
  )?.[1];
  if (contains !== undefined) {
    const value = created.flatMap((ticket, at) =>
      ticket.descriptionHtml.includes(contains)
        ? [{ id: at + 1, priority: "Medium" }]
        : [],
    );
    return Promise.resolve(Response.json({ value }));
  }
  created.push(CreatedSchema.parse(JSON.parse(z.string().parse(init?.body))));
  if (timeOutNext) {
    timeOutNext = false;
    return Promise.reject(new DOMException("timed out", "TimeoutError"));
  }
  return Promise.resolve(
    Response.json({ id: created.length, priority: "Medium" }),
  );
};

const settings = settingsFrom(
  new Map([["alvao.requester", '"Eva Svobodová"']]),
);
const report = {
  message: "Nejde uložit",
  pageUrl: "http://localhost:5173/",
  pageTitle: "Čekárna",
  userAgent: "test",
  events: [],
  createdAt: Temporal.Instant.from("2026-11-28T09:15:00Z"),
  title: null,
  suggestedPriority: null,
  reference: "9b2f6c1e-0000-4000-8000-000000000001",
};

await test("createTicket files as the NIS user, else the default requester", async () => {
  created = [];
  await createTicket(settings, 1, { ...report, nisUser: "U5092" });
  await createTicket(settings, 2, { ...report, nisUser: "U9999" });
  await createTicket(settings, 3, { ...report, nisUser: "" });
  await createTicket(settings, 4, report);
  // A fuzzy hit (Jan U50) is not the login U50.
  await createTicket(settings, 5, { ...report, nisUser: "U50" });
  await createTicket(settings, 6, { ...report, nisUser: "u5092" });
  // A search ALVAO refuses is an unknown login.
  await createTicket(settings, 7, { ...report, nisUser: "?" });
  assert.deepEqual(
    created.map((ticket) => ticket.requester.id),
    [1, 4, 4, 4, 4, 1, 4],
  );
  assert.match(created[0]?.descriptionHtml ?? "", /U5092/u);
  assert.match(created[1]?.descriptionHtml ?? "", /U9999/u);
  // The default requester files the ticket but did not report it.
  assert.doesNotMatch(created[1]?.descriptionHtml ?? "", /Svobodová/u);
  assert.match(created[2]?.descriptionHtml ?? "", /neznámý uživatel NIS/u);
});

await test("createTicket's description carries the report's facts", async () => {
  created = [];
  await createTicket(settings, 7, {
    ...report,
    patientName: "Hukill Jesus",
    patientBirthNumber: "5609210882",
    patientId: "61",
    nisUser: "U5092",
    nisDepartment: "A-CHT",
    suggestedPriority: "Vysoká",
    attachmentCount: 2,
    similar: [
      {
        id: 3,
        ticketId: 41,
        title: "Nejde uložit lék",
        message: "",
        pageTitle: "",
        sameError: true,
      },
    ],
  });
  const html = created[0]?.descriptionHtml ?? "";
  for (const fact of [
    // The report's time in Prague, not the filing time.
    "28. 11. 2026 10:15:00",
    "Hukill Jesus, RČ 5609210882, ID 61",
    // The reporter is the NIS user, named by ALVAO.
    "<th>Nahlásil(a)</th><td>Petr Křápek (uživatel NIS U5092), oddělení A-CHT</td>",
    "Vysoká",
    "<th>Přílohy</th><td>2</td>",
    "T41SD",
    "/reports/3",
    "stejná chyba",
  ]) {
    assert.ok(html.includes(fact), `${fact} in ${html}`);
  }
});

await test("createTicket fails, to be retried, when ALVAO knows no requester at all", async () => {
  const unknown = settingsFrom(new Map([["alvao.requester", '"Nikdo"']]));
  await assert.rejects(
    createTicket(unknown, 5, { ...report, nisUser: "U9999" }),
    /no requester "Nikdo"/u,
  );
});

await test("createTicket files one ticket when a call times out after ALVAO took it", async () => {
  created = [];
  timeOutNext = true;
  await assert.rejects(createTicket(settings, 8, report), /timed out/u);
  // The retry finds the ticket by the report's reference, creates none.
  assert.equal(await createTicket(settings, 8, { ...report, retry: true }), 1);
  assert.equal(created.length, 1);
  // Another report's retry, with no ticket of its own yet, creates it.
  const other = { ...report, reference: "other", retry: true };
  assert.equal(await createTicket(settings, 9, other), 2);
});

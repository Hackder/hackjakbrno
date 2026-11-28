import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod/v4";
import { createTicket } from "./alvao.tsx";
import { settingsFrom } from "./settings.ts";

// ALVAO as far as createTicket calls it: a requester search knowing three
// people, fuzzy (a part of the name or login), and ticket creation recording
// the request.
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
globalThis.fetch = (input, init) => {
  // alvao.tsx fetches by URL string and posts JSON text.
  const url = new URL(z.string().parse(input));
  const query = /suggestRequesters\(query='(.*)'\)$/u.exec(
    decodeURIComponent(url.pathname),
  )?.[1];
  if (query !== undefined) {
    const found = PEOPLE.filter(
      (person) =>
        person.name.includes(query) ||
        query.includes(person.name) ||
        person.login.toLowerCase().includes(query.toLowerCase()),
    );
    return Promise.resolve(Response.json(found));
  }
  created.push(CreatedSchema.parse(JSON.parse(z.string().parse(init?.body))));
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
  assert.deepEqual(
    created.map((ticket) => ticket.requester.id),
    [1, 4, 4, 4, 4, 1],
  );
  assert.match(created[0]?.descriptionHtml ?? "", /U5092/u);
  assert.match(created[1]?.descriptionHtml ?? "", /U9999/u);
  assert.match(created[2]?.descriptionHtml ?? "", /neznámý/u);
});

await test("createTicket's description carries the report's facts", async () => {
  created = [];
  await createTicket(settings, 7, {
    ...report,
    patientName: "Hukill Jesus",
    patientBirthNumber: "5609210882",
    patientId: "61",
    reporterRole: "Lékař",
    nisVersion: "1.2.3",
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
    "Lékař",
    "1.2.3",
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

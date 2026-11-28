import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { z } from "zod/v4";
import { ReportInputSchema } from "../../shared/report.ts";
import { jsonParse } from "../../shared/std.ts";
import { digest, digestText } from "./digest.ts";

// Real recordings from seed/baseline: what the digest must say about each.
const CASES = {
  // A 500 in Čekárna: the click, its request and the dialog it opened.
  S30: [
    "klik „ošetření“",
    "PUT /api/waiting-room/:id/state HTTP 500 → dialog „Varování“",
    "Dialog „Varování“: Chyba serveru při zpracování požadavku. Kontaktujte ONIS. [OK]",
  ],
  // A validation dialog over the verification dialog.
  S10: [
    "klik řádek „Abraxane á 3 týdny“ [Seznam chemoterapií]",
    "HTTP 422 → dialog „Varování“",
    "Pod ním dialog „Verifikace podání út 31.03.2026“",
  ],
  // A save that hangs: the typed fields and the button left disabled.
  S56: [
    "pole „Hlavní DG ?“ = „C509“",
    "klik „Uložit“ [Akce události] → zablokováno „Uložit“",
    "stále zablokováno",
  ],
  // The app crashed to a white screen.
  S40: [
    "Stránka je prázdná",
    "Konzole: Uncaught TypeError: Cannot read properties of null (reading 'map')",
  ],
  // A typo in the patient search: an empty table in the open dialog.
  S71: [
    "pole „Příjmení, jméno nebo rodné číslo“ = „Hukkil“",
    "Prázdná tabulka „Pacienti“",
  ],
};

await test("digestText: names steps, effects and the state at report time on real recordings", () => {
  for (const [scenario, expected] of Object.entries(CASES)) {
    const file = new URL(
      `../../../seed/baseline/${scenario}.json.gz`,
      import.meta.url,
    );
    const json = jsonParse(gunzipSync(readFileSync(file)).toString());
    assert.ok(json.ok);
    const { report } = z
      .object({ report: ReportInputSchema })
      .parse(json.value);
    const text = digestText(digest(report));
    for (const part of expected) {
      assert.ok(text.includes(part), `${scenario} says "${part}":\n${text}`);
    }
    assert.ok(text.length <= 1200, `${scenario} fits the budget`);
  }
});

await test("digest: a recording without a snapshot or with broken events is still a digest", () => {
  const text = digestText(
    digest({
      pageTitle: "Čekárna",
      pageUrl: "http://nis.local/",
      events: [
        { type: 3, timestamp: 1, data: { source: 2, type: 2, id: 42 } },
        { type: 3, timestamp: 2, data: { source: 0, adds: "broken" } },
        {
          type: 5,
          timestamp: 3,
          data: {
            tag: "network",
            payload: {
              atMs: 3,
              name: "GET /api/x",
              status: 500,
              durationMs: 2,
            },
          },
        },
        {
          type: 5,
          timestamp: 12_004,
          data: {
            tag: "network",
            payload: {
              atMs: 12_004,
              name: "PUT /api/y",
              status: 0,
              durationMs: 12_000,
              pending: true,
            },
          },
        },
      ],
    }),
  );
  assert.ok(text.includes("PUT /api/y bez odpovědi po 12 s (1×)"));
  assert.ok(text.startsWith("OBRAZOVKA: Čekárna"));
  assert.ok(text.includes("žádné zaznamenané kroky"));
  assert.ok(text.includes("Požadavky: GET /api/x HTTP 500 (1×)"));
});

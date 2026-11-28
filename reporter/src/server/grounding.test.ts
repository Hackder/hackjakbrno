import assert from "node:assert/strict";
import { test } from "node:test";
import { grounded } from "./grounding.ts";

const DIGEST = `KROKY (čas před otevřením hlášení):
 -9 s  klik „Schválit“ [Aplikovaná podání] → zablokováno „Schválit“
 -5 s  klik „OK“ [dialog „Verifikace podání út 01.12.2026“] → dialog „Varování“: Nepodařilo se provést verifikaci podání! Plán není schválen.`;

await test("grounded: keeps a step whose names the user saw, without any passage", () => {
  assert.ok(grounded("Klikněte znovu na „schválit“ v okně.", DIGEST));
  assert.ok(
    grounded(
      'Zavřete dialog "Varování"  a zkuste „Verifikace  podání út 01.12.2026“.',
      DIGEST,
    ),
  );
  assert.ok(grounded("Hlášení odešlete, opraví to IT.", DIGEST));
});

await test("grounded: drops a step with a made-up button or menu path", () => {
  assert.ok(
    !grounded("Otevřete „Nastavení plánu“ a klikněte na „Schválit“.", DIGEST),
  );
  assert.ok(!grounded("Klikněte na „OK (uložit)“.", DIGEST));
  assert.ok(
    grounded(
      "Klikněte na „OK (uložit)“.",
      `${DIGEST}\n6. Uložte tlačítkem „OK (uložit)“.`,
    ),
  );
});

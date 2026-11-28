import assert from "node:assert/strict";
import { test } from "node:test";
import { type Manual, manualsForScreen } from "./manuals.ts";

function manual(id: number, fields: Partial<Manual>): Manual {
  return {
    id,
    title: "",
    section: "SONIS",
    audience: "Obecné",
    screens: "",
    format: null,
    pages: null,
    ...fields,
  };
}

await test("manualsForScreen ranks screens, then title, then section", () => {
  const manuals = [
    manual(1, { section: "Žádanky, poukazy", title: "Poukaz na přepravu" }),
    manual(2, { title: "Žádanka na laboratoř" }),
    manual(3, { title: "Obecný návod", screens: "Žádanky" }),
    manual(4, { title: "Objednávání" }),
    manual(5, { title: "Ambulantní karta" }),
  ];
  function ids(screen: string): number[] {
    return manualsForScreen(manuals, screen).map((found) => found.id);
  }
  assert.deepEqual(ids("Žádanky"), [3, 2, 1]);
  // A synonym: Čekárna is the outpatient clinic's.
  assert.deepEqual(ids("Čekárna"), [5]);
  assert.deepEqual(ids("Laboratorní výsledky"), [2]);
});

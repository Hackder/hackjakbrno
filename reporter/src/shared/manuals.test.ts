import assert from "node:assert/strict";
import { test } from "node:test";
import { byAudience, type Manual, manualsForScreen } from "./manuals.ts";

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

await test("byAudience puts the role's audiences first, in their order, the rest after", () => {
  const manuals = [
    manual(1, { audience: "Sestra" }),
    manual(2, { audience: "Obecné" }),
    manual(3, { audience: "Lékař" }),
    manual(4, { audience: "Patologie" }),
    manual(5, { audience: "Lékař" }),
    manual(6, { audience: "Sestra" }),
  ];
  function ids(audiences: string[]): number[] {
    return byAudience(manuals, audiences).map((found) => found.id);
  }
  assert.deepEqual(ids(["Lékař", "Obecné"]), [3, 5, 2, 1, 4, 6]);
  assert.deepEqual(ids(["Sestra", "Obecné"]), [1, 6, 2, 3, 4, 5]);
  assert.deepEqual(ids([]), [1, 2, 3, 4, 5, 6], "no role: as given");
  // Within a screen's ranks too (manualsForScreen keeps the order it gets).
  const forScreen = [
    manual(7, { title: "Chemoterapie", audience: "Obecné" }),
    manual(8, { title: "Chemoterapie lékař", audience: "Lékař" }),
    manual(9, { title: "Chemoterapie sestra", audience: "Sestra" }),
  ];
  assert.deepEqual(
    manualsForScreen(
      byAudience(forScreen, ["Sestra", "Obecné"]),
      "Chemoterapie",
    ).map((found) => found.id),
    [9, 7, 8],
  );
});

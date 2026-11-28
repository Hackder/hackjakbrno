import assert from "node:assert/strict";
import { test } from "node:test";
import { nisFacts, userAudiences } from "./nis.ts";

// Chameleon's page as far as nis.ts reads it: each selector's text.
function page(texts: Record<string, string>) {
  Object.assign(globalThis, {
    document: {
      querySelector: (selector: string) => {
        const text = texts[selector];
        return text === undefined ? null : { textContent: text };
      },
    },
  });
}
const STATUS = ".header__status > span:nth-child(2)";
const VERSION = ".header__version > span";
const WINDOW = '.window-list__item[aria-current="true"] .window-list__name';

await test("nisFacts: Chameleon with a patient open", () => {
  page({
    [STATUS]: "\n  U5093(Lékař) | A-CHT | Exit ",
    [VERSION]: " verze programu 25-11-26 2026112500000376 ",
    ".header__name": " MUDr. Hukill Jesus ",
    ".header__rc": "5609210882 | B",
    [WINDOW]: "Karta Hukill Jesus 61",
  });
  assert.deepEqual(nisFacts(), {
    nisUser: "U5093",
    nisRole: "Lékař",
    nisDepartment: "A-CHT",
    nisVersion: "25-11-26 2026112500000376",
    patientName: "MUDr. Hukill Jesus",
    patientBirthNumber: "5609210882",
    patientId: "61",
  });
  assert.deepEqual(userAudiences(), ["Lékař", "Obecné"]);
});

await test("nisFacts: no patient, no session, nothing on the page", () => {
  const none = {
    nisUser: "",
    nisRole: "",
    nisDepartment: "",
    nisVersion: "",
    patientName: "",
    patientBirthNumber: "",
    patientId: "",
  };
  page({
    [STATUS]: "U5097(sestra) | A-ONK2 | Exit",
    [VERSION]: "",
    ".header__name": "Bez pacienta",
    ".header__rc": "ID | Číslo",
    [WINDOW]: "Čekárna",
  });
  assert.deepEqual(nisFacts(), {
    ...none,
    nisUser: "U5097",
    nisRole: "sestra",
    nisDepartment: "A-ONK2",
  });
  assert.deepEqual(
    userAudiences(),
    ["Sestra", "Obecné"],
    "case and diacritics aside",
  );

  page({ [STATUS]: "Exit", [VERSION]: "Chameleon" });
  assert.deepEqual(nisFacts(), none, "the session not loaded yet");
  assert.deepEqual(userAudiences(), [], "no role, no preference");

  page({});
  assert.deepEqual(nisFacts(), none, "a blank page");
});

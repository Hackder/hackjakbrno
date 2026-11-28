import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsFrom } from "../../server/settings.ts";
import { roleAudiencesFrom } from "../../shared/config.ts";
import {
  isNisPage,
  nisPatient,
  nisSession,
  pageValue,
  userAudiences,
} from "./config.ts";

await test("isNisPage: the NIS, not the portal or the mock's admin page", () => {
  function on(url: string) {
    Object.assign(globalThis, { location: new URL(url) });
    return isNisPage();
  }
  assert.equal(on("http://localhost:5173/"), true);
  assert.equal(on("http://127.0.0.1:5173/pacient/61"), true);
  assert.equal(on("http://127.0.0.1:5190/"), false, "the portal");
  assert.equal(on("http://localhost:5173/admin"), false);
  assert.equal(on("http://localhost:5173/admin.html"), false);
});

await test("nisSession: Chameleon's header with the default settings, and what fails", () => {
  // The page as far as nisUser reads it: Chameleon's header status.
  const header = "U5092(Superadmin) | A-ONK2 | Exit";
  Object.assign(globalThis, {
    document: {
      querySelector: (selector: string) => {
        if (selector === "[") {
          throw new SyntaxError("not a valid selector");
        }
        return selector === ".header__status > span:nth-child(2)"
          ? { textContent: `\n  ${header} ` }
          : null;
      },
    },
  });
  const { nisUserSelector: selector, nisUserPattern: pattern } = settingsFrom(
    new Map(),
  ).reports;
  function user(where: Parameters<typeof nisSession>[0]) {
    return nisSession(where).nisUser;
  }
  assert.deepEqual(nisSession({ selector, pattern }), {
    nisUser: "U5092",
    nisRole: "Superadmin",
    nisDepartment: "A-ONK2",
  });
  assert.equal(user({ selector, pattern: "" }), header, "the whole text");
  assert.equal(user({ selector, pattern: "A-\\w+" }), "A-ONK2", "no group");
  assert.equal(user({ selector, pattern: "^(\\w+)" }), "U5092", "first group");
  assert.equal(user({ selector, pattern: "(" }), "", "invalid pattern");
  assert.equal(user({ selector, pattern: "X(\\d)" }), "", "no match");
  assert.equal(user({ selector: ".missing", pattern }), "");
  assert.equal(user({ selector: "[", pattern }), "", "invalid selector");
  assert.equal(user({ selector: "", pattern }), "");
  assert.equal(user(undefined), "", "an older server");
});

await test("nisPatient: Chameleon with and without an open patient, default settings", () => {
  const { reports } = settingsFrom(new Map());
  const where = {
    name: {
      selector: reports.patientNameSelector,
      pattern: reports.patientNamePattern,
    },
    birthNumber: {
      selector: reports.patientBirthNumberSelector,
      pattern: reports.patientBirthNumberPattern,
    },
    id: {
      selector: reports.patientIdSelector,
      pattern: reports.patientIdPattern,
    },
  };
  function page(texts: Record<string, string>) {
    Object.assign(globalThis, {
      document: {
        querySelector: (selector: string) => {
          const text = texts[selector];
          return text === undefined ? null : { textContent: text };
        },
      },
    });
    return nisPatient(where);
  }
  assert.deepEqual(
    page({
      ".header__name": " MUDr. Hukill Jesus ",
      ".header__rc": "5609210882 | B",
      '.window-list__item[aria-current="true"] .window-list__name':
        "Karta Hukill Jesus 61",
    }),
    {
      patientName: "MUDr. Hukill Jesus",
      patientBirthNumber: "5609210882",
      patientId: "61",
    },
  );
  const none = { patientName: "", patientBirthNumber: "", patientId: "" };
  assert.deepEqual(
    page({
      ".header__name": "Bez pacienta",
      ".header__rc": "ID | Číslo",
      '.window-list__item[aria-current="true"] .window-list__name': "Čekárna",
    }),
    none,
    "no patient open",
  );
  assert.deepEqual(page({}), none, "nothing on the page");
  assert.deepEqual(nisPatient(undefined), none, "an older server");
});

await test("version, role and the role's manuals: Chameleon's header with the default settings", () => {
  const { reports } = settingsFrom(new Map());
  function page(user: string, version: string) {
    Object.assign(globalThis, {
      document: {
        querySelector: (selector: string) => {
          const text = new Map([
            [reports.nisUserSelector, user],
            [reports.nisVersionSelector, version],
          ]).get(selector);
          return text === undefined ? null : { textContent: text };
        },
      },
    });
  }
  const config = {
    dictation: { whisper: false, google: true },
    attachments: true,
    hint: "off" as const,
    nisUser: {
      selector: reports.nisUserSelector,
      pattern: reports.nisUserPattern,
    },
    nisVersion: {
      selector: reports.nisVersionSelector,
      pattern: reports.nisVersionPattern,
    },
    roleAudiences: roleAudiencesFrom(reports.roleAudiences),
  };

  page(
    "U5093(Lékař) | A-CHT | Exit",
    " verze programu 25-11-26 2026112500000376 ",
  );
  assert.equal(pageValue(config.nisVersion), "25-11-26 2026112500000376");
  assert.equal(nisSession(config.nisUser).nisRole, "Lékař");
  assert.deepEqual(userAudiences(config), ["Lékař", "Obecné"]);

  page("U5097(sestra) | A-ONK2 | Exit", "");
  assert.equal(pageValue(config.nisVersion), "", "no version shown");
  assert.deepEqual(
    userAudiences(config),
    ["Sestra", "Obecné"],
    "case and diacritics aside",
  );

  page("U5092 | A-ONK2 | Exit", "Chameleon");
  assert.equal(nisSession(config.nisUser).nisRole, "", "no role shown");
  assert.equal(pageValue(config.nisVersion), "", "no match");
  assert.deepEqual(userAudiences(config), [], "no role, no preference");
  assert.deepEqual(userAudiences(undefined), [], "no config");
  assert.deepEqual(
    roleAudiencesFrom(
      " Nutriční terapeut =Nutriční terapeut,, Obecné\nbez rovnítka\n",
    ),
    { "nutricni terapeut": ["Nutriční terapeut", "Obecné"] },
  );
});

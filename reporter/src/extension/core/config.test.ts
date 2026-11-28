import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsFrom } from "../../server/settings.ts";
import { nisSession } from "./config.ts";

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

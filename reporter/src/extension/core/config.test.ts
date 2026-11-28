import assert from "node:assert/strict";
import { test } from "node:test";
import { isNisPage } from "./config.ts";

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

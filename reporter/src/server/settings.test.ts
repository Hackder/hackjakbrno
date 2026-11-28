import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsFrom, systemFormSchema } from "./settings.ts";

await test("the storage choice: default, stored, old toggle, unknown", () => {
  function backend(stored: Record<string, string>): string {
    return settingsFrom(new Map(Object.entries(stored))).storage.backend;
  }
  assert.equal(backend({}), "folder");
  assert.equal(backend({ "storage.backend": '"s3"' }), "s3");
  // Saved before the choice existed.
  assert.equal(backend({ "storage.s3": "true" }), "s3");
  assert.equal(backend({ "storage.s3": "false" }), "folder");
  assert.equal(
    backend({ "storage.s3": "true", "storage.backend": '"folder"' }),
    "folder",
  );
  assert.equal(backend({ "storage.backend": '"ftp"' }), "folder");
});

await test("the storage form keeps the option not chosen", () => {
  const form = {
    backend: "folder",
    folder: "/srv/objects",
    endpoint: "https://s3.example.org",
    region: "eu-central-1",
    bucket: "reports",
    prefix: "",
    accessKeyId: "AKID",
    secretAccessKey: "",
    timeoutMs: "30",
  };
  const parsed = systemFormSchema("storage").parse(form);
  assert.equal(parsed.backend, "folder");
  assert.equal(parsed.bucket, "reports");
  assert.equal("secretAccessKey" in parsed, false, "empty keeps the secret");
  assert.equal(
    systemFormSchema("storage").safeParse({ ...form, backend: "ftp" }).success,
    false,
  );
});

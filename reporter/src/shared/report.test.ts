import assert from "node:assert/strict";
import { test } from "node:test";
import { ReportInputSchema } from "./report.ts";

const report = {
  message: "",
  pageUrl: "http://localhost:5173/",
  pageTitle: "Čekárna",
  userAgent: "Chrome",
  events: [],
  attachments: [],
};

await test("ReportInputSchema cuts page text to its limits instead of rejecting", () => {
  const parsed = ReportInputSchema.parse({
    ...report,
    pageUrl: `http://localhost:5173/?q=${"a".repeat(5_000)}`,
    pageTitle: "t".repeat(2_000),
    nisUser: "u".repeat(500),
    patientBirthNumber: "1".repeat(80),
    attachments: [
      { name: "n".repeat(300), type: "image/png", dataBase64: "AAAA" },
    ],
  });
  assert.equal(parsed.pageUrl.length, 4_000);
  assert.equal(parsed.pageTitle.length, 1_000);
  assert.equal(parsed.nisUser?.length, 200);
  assert.equal(parsed.patientBirthNumber?.length, 50);
  assert.equal(parsed.attachments[0]?.name.length, 255);
});

await test("ReportInputSchema takes only http(s) page URLs", () => {
  assert.equal(
    ReportInputSchema.safeParse({ ...report, pageUrl: "https://nis/a" })
      .success,
    true,
  );
  assert.equal(
    ReportInputSchema.safeParse({ ...report, pageUrl: "javascript:alert(1)" })
      .success,
    false,
  );
});

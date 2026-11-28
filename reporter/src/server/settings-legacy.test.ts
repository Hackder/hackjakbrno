import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { settingsFrom } from "./settings.ts";

// The model card before the two models and their tasks, as a database
// saved it (only values that differ from the defaults), with both keys.
const OLD = {
  "model.baseUrl": '"https://llm.example/v1"',
  "model.model": '"gpt-x"',
  "model.apiKey": '"sk-llm-secret-cca5"',
  "model.timeoutMs": "90000",
  "model.priorityModel": '"jev"',
  "model.jevUrl": '"https://decision.example/v1"',
  "model.jevModel": '"jev-1.14.0"',
  "model.jevKey": '"ts-decision-secret-7b57"',
  "model.jevTimeoutMs": "20000",
  "model.prompt": '"Priorita?"',
  "model.titlePrompt": '"Název?"',
  "model.hintPrompt": '"Rada?"',
  "model.graceMs": "7000",
  "reports.hint": '"sent"',
  "reports.attachments": "false",
};

// Every old value under its new key.
const MIGRATED = {
  llmProtocol: "openai",
  llmUrl: "https://llm.example/v1",
  llmModel: "gpt-x",
  llmKey: "sk-llm-secret-cca5",
  llmTimeoutMs: 90_000,
  decisionProtocol: "systemone",
  decisionUrl: "https://decision.example/v1",
  decisionModel: "jev-1.14.0",
  decisionKey: "ts-decision-secret-7b57",
  decisionTimeoutMs: 20_000,
  priority: "decision",
  priorityPrompt: "Priorita?",
  graceMs: 7000,
  title: "llm",
  titlePrompt: "Název?",
  hint: "sent",
  hintPrompt: "Rada?",
};

await test("the old model keys are read under the new ones", () => {
  const read = settingsFrom(new Map(Object.entries(OLD)));
  assert.deepEqual(read.model, MIGRATED);
  assert.equal(read.reports.attachments, false);
  // The main model chosen (stored only if its default ever changed).
  const main = settingsFrom(new Map([["model.priorityModel", '"main"']]));
  assert.equal(main.model.priority, "llm");
  assert.equal(main.model.decisionProtocol, "none");
  // A new key already stored wins over its old one.
  const both = settingsFrom(
    new Map([
      ...Object.entries(OLD),
      ["model.llmKey", '"new-key"'],
      ["model.priority", '"off"'],
    ]),
  );
  assert.equal(both.model.llmKey, "new-key");
  assert.equal(both.model.priority, "off");
  assert.equal(both.model.decisionKey, "ts-decision-secret-7b57");
});

await test("a save moves the old keys to the new ones once, keeping every value", async () => {
  const folder = await mkdtemp(join(tmpdir(), "settings-legacy-"));
  // oxlint-disable-next-line no-restricted-properties -- the test's own database, before env.ts reads it
  process.env.DATABASE_URL = `file:${join(folder, "test.db")}`;
  const { db, closeDb } = await import("./db.ts");
  const { settings, saveSettings } = await import("./state.ts");
  const { settings: table } = await import("./schema.ts");
  try {
    await db.run(
      "CREATE TABLE settings (key text PRIMARY KEY NOT NULL, value text NOT NULL)",
    );
    await db
      .insert(table)
      .values(Object.entries(OLD).map(([key, value]) => ({ key, value })));
    async function rows(): Promise<Record<string, string>> {
      const all = await db.select().from(table);
      return Object.fromEntries(all.map(({ key, value }) => [key, value]));
    }
    assert.deepEqual((await settings()).model, MIGRATED);

    // Another system's save keeps the old keys it does not own.
    await saveSettings("reports", {});
    assert.equal((await rows())["reports.hint"], '"sent"');
    assert.deepEqual((await settings()).model, MIGRATED);

    // The model's save stores the new keys and drops the old ones.
    await saveSettings("model", {});
    const saved = await rows();
    assert.deepEqual(saved, {
      "model.llmUrl": '"https://llm.example/v1"',
      "model.llmModel": '"gpt-x"',
      "model.llmKey": '"sk-llm-secret-cca5"',
      "model.llmTimeoutMs": "90000",
      "model.decisionProtocol": '"systemone"',
      "model.decisionUrl": '"https://decision.example/v1"',
      "model.decisionModel": '"jev-1.14.0"',
      "model.decisionKey": '"ts-decision-secret-7b57"',
      "model.decisionTimeoutMs": "20000",
      "model.priority": '"decision"',
      "model.priorityPrompt": '"Priorita?"',
      "model.graceMs": "7000",
      "model.titlePrompt": '"Název?"',
      "model.hint": '"sent"',
      "model.hintPrompt": '"Rada?"',
      "reports.attachments": "false",
    });
    assert.deepEqual((await settings()).model, MIGRATED);

    // Again: nothing changes.
    await saveSettings("model", {});
    await saveSettings("reports", {});
    assert.deepEqual(await rows(), saved);
  } finally {
    closeDb();
    await rm(folder, { recursive: true, force: true });
  }
});

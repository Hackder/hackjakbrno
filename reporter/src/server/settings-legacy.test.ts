import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { like } from "drizzle-orm";
import { PRIORITY_DECISION_PROMPT } from "./prompts.ts";
import { type SystemId, settingsFrom } from "./settings.ts";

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
  model: {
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
  },
  tasks: {
    priority: "decision",
    priorityPrompt: "Priorita?",
    decisionPrompt: PRIORITY_DECISION_PROMPT,
    graceMs: 7000,
    title: "llm",
    titlePrompt: "Název?",
    hint: "sent",
    hintPrompt: "Rada?",
  },
};

// What a save of the models (or of their tasks) stores for OLD: both
// cards, as `model.priorityModel` is read as a key of each.
const SAVED = {
  "model.llmUrl": '"https://llm.example/v1"',
  "model.llmModel": '"gpt-x"',
  "model.llmKey": '"sk-llm-secret-cca5"',
  "model.llmTimeoutMs": "90000",
  "model.decisionProtocol": '"systemone"',
  "model.decisionUrl": '"https://decision.example/v1"',
  "model.decisionModel": '"jev-1.14.0"',
  "model.decisionKey": '"ts-decision-secret-7b57"',
  "model.decisionTimeoutMs": "20000",
  "tasks.priority": '"decision"',
  "tasks.priorityPrompt": '"Priorita?"',
  "tasks.graceMs": "7000",
  "tasks.titlePrompt": '"Název?"',
  "tasks.hint": '"sent"',
  "tasks.hintPrompt": '"Rada?"',
  "reports.attachments": "false",
};

// The IRIS connection under Vyhledávání before its own section.
const IRIS_OLD = {
  "search.backend": '"iris"',
  "search.irisUrl": '"http://iris.example:52773"',
  "search.irisUser": '"reporter"',
  "search.irisPassword": '"iris-secret-41"',
  "search.irisTimeoutMs": "15000",
};

const IRIS_MIGRATED = {
  url: "http://iris.example:52773",
  user: "reporter",
  password: "iris-secret-41",
  timeoutMs: 15_000,
};

const IRIS_SAVED = {
  "search.backend": '"iris"',
  "iris.url": '"http://iris.example:52773"',
  "iris.user": '"reporter"',
  "iris.password": '"iris-secret-41"',
  "iris.timeoutMs": "15000",
};

await test("the old IRIS connection is read as the IRIS section's", () => {
  const read = settingsFrom(new Map(Object.entries(IRIS_OLD)));
  assert.equal(read.search.backend, "iris");
  assert.deepEqual(read.iris, IRIS_MIGRATED);
});

await test("the old model keys are read under the new ones", () => {
  const read = settingsFrom(new Map(Object.entries(OLD)));
  assert.deepEqual({ model: read.model, tasks: read.tasks }, MIGRATED);
  assert.equal(read.reports.attachments, false);
  // The main model chosen (stored only if its default ever changed).
  const main = settingsFrom(new Map([["model.priorityModel", '"main"']]));
  assert.equal(main.tasks.priority, "llm");
  assert.equal(main.model.decisionProtocol, "none");
  // A new key already stored wins over its old one.
  const both = settingsFrom(
    new Map([
      ...Object.entries(OLD),
      ["model.llmKey", '"new-key"'],
      ["tasks.priority", '"off"'],
    ]),
  );
  assert.equal(both.model.llmKey, "new-key");
  assert.equal(both.tasks.priority, "off");
  assert.equal(both.model.decisionKey, "ts-decision-secret-7b57");
});

await test("the tasks saved on the models' card are read as the tasks'", () => {
  const read = settingsFrom(
    new Map([
      // An older key for the same field loses to the card's.
      ["model.priorityModel", '"main"'],
      ["model.priority", '"decision"'],
      ["model.priorityPrompt", '"P"'],
      ["model.graceMs", "9000"],
      ["model.title", '"off"'],
      ["model.titlePrompt", '"T"'],
      ["model.hint", '"sent"'],
      ["model.hintPrompt", '"H"'],
    ]),
  );
  assert.deepEqual(read.tasks, {
    priority: "decision",
    priorityPrompt: "P",
    decisionPrompt: PRIORITY_DECISION_PROMPT,
    graceMs: 9000,
    title: "off",
    titlePrompt: "T",
    hint: "sent",
    hintPrompt: "H",
  });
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
    async function reset(stored: Record<string, string> = OLD): Promise<void> {
      await db.delete(table).where(like(table.key, "%"));
      await db
        .insert(table)
        .values(Object.entries(stored).map(([key, value]) => ({ key, value })));
    }
    async function rows(): Promise<Record<string, string>> {
      const all = await db.select().from(table);
      return Object.fromEntries(all.map(({ key, value }) => [key, value]));
    }
    async function read(): Promise<Pick<typeof MIGRATED, "model" | "tasks">> {
      const { model, tasks } = await settings();
      return { model, tasks };
    }
    await reset();
    assert.deepEqual(await read(), MIGRATED);

    // Another system's save keeps the old keys it does not own.
    await saveSettings("reports", {});
    assert.equal((await rows())["reports.hint"], '"sent"');
    assert.deepEqual(await read(), MIGRATED);

    // Either card's save stores the new keys and drops the old ones.
    for (const system of ["model", "tasks"] satisfies SystemId[]) {
      await reset();
      await saveSettings(system, {});
      assert.deepEqual(await rows(), SAVED, system);
      assert.deepEqual(await read(), MIGRATED);
    }

    // Again: nothing changes.
    await saveSettings("model", {});
    await saveSettings("tasks", {});
    await saveSettings("reports", {});
    assert.deepEqual(await rows(), SAVED);

    // The IRIS connection: whichever of the search and IRIS is saved
    // first, the other's save after it loses nothing.
    for (const [first, second] of [
      ["search", "iris"],
      ["iris", "search"],
    ] satisfies [SystemId, SystemId][]) {
      await reset(IRIS_OLD);
      await saveSettings(first, {});
      assert.deepEqual((await settings()).iris, IRIS_MIGRATED, first);
      await saveSettings(second, {});
      assert.deepEqual(await rows(), IRIS_SAVED, first);
      assert.deepEqual((await settings()).iris, IRIS_MIGRATED, first);
    }
  } finally {
    closeDb();
    await rm(folder, { recursive: true, force: true });
  }
});

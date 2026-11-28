import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod/v4";
import { jsonParse } from "../shared/std.ts";

await test("suggestHint: with no manual passage, the model still answers from the recording and the text", async () => {
  // A fake model answering one hint, keeping what it was sent.
  const sent: unknown[] = [];
  const answer = {
    kind: "uzivatel",
    text: "Záznam se neuložil, zkuste ho uložit znovu.",
    steps: [],
    sources: [],
  };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      const json = jsonParse(body);
      sent.push(json.ok ? json.value : null);
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(answer) } }],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = z.object({ port: z.number() }).parse(server.address());

  // An empty database with the schema (no manuals, so no passages).
  const folder = await mkdtemp(join(tmpdir(), "hint-"));
  const url = `file:${join(folder, "test.db")}`;
  const push = spawnSync(
    process.execPath,
    ["node_modules/drizzle-kit/bin.cjs", "push"],
    {
      // oxlint-disable-next-line no-restricted-properties -- drizzle-kit's environment, with the test's own database
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
    },
  );
  assert.match(push.stdout, /Changes applied/u, push.stderr);
  // oxlint-disable-next-line no-restricted-properties -- the test's own database, before env.ts reads it
  process.env.DATABASE_URL = url;
  const { closeDb } = await import("./db.ts");
  const { saveSettings } = await import("./state.ts");
  const { suggestHint } = await import("./hint.ts");
  try {
    await saveSettings("model", {
      llmUrl: `http://127.0.0.1:${String(port)}/v1`,
    });
    const message = "vyplnil jsem vyšetření a ono se tady nezobrazilo";
    const hint = await suggestHint(
      {
        events: [],
        pageUrl: "http://nis.local/dokumentace",
        pageTitle: "Kompletní dokumentace",
        message,
        audiences: [],
      },
      new AbortController().signal,
    );
    assert.deepEqual(hint, {
      status: "hint",
      kind: "uzivatel",
      text: answer.text,
      steps: [],
      manuals: [],
    });
    const [request] = z
      .object({ messages: z.array(z.object({ content: z.string() })) })
      .array()
      .parse(sent);
    const user = request?.messages.at(-1)?.content ?? "";
    assert.ok(user.includes(message));
    assert.match(user, /# ÚRYVKY Z NÁVODŮ\nŽádné/u);
  } finally {
    closeDb();
    server.close();
    await rm(folder, { recursive: true, force: true });
  }
});

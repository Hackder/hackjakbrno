import assert from "node:assert/strict";
import { test } from "node:test";
import type { MetricEvent } from "../../shared/metrics.ts";
import { startHttpSource } from "./http-source.ts";

await test("startHttpSource: a request is pending until it ends, then emitted once", async () => {
  // The page's globals, as far as the source touches them.
  const answer = Promise.withResolvers<Response>();
  Object.assign(globalThis, {
    window: globalThis,
    location: { href: "http://nis.local/app" },
    XMLHttpRequest: EventTarget,
    fetch: () => answer.promise,
  });
  const emitted: MetricEvent[] = [];
  const pending = startHttpSource((event) => emitted.push(event));

  const response = fetch("/api/patients/42?x=1", { method: "put" });
  const [hanging] = pending();
  assert.equal(pending().length, 1);
  assert.equal(hanging?.name, "PUT /api/patients/:id");
  assert.equal(hanging.url, "http://nis.local/api/patients/42?x=1");
  assert.equal(hanging.pending, true);
  assert.equal(hanging.ok, false);
  assert.equal(hanging.status, 0);
  assert.equal(emitted.length, 0);

  answer.resolve(new Response("{}", { status: 200 }));
  await response;
  assert.deepEqual(pending(), []);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0]?.ok, true);
  assert.equal(emitted[0].pending, undefined);
});

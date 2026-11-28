import { hc } from "hono/client";
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { z } from "zod/v4";

import type { Api } from "../../server/api.ts";
import type { MetricEvent } from "../../shared/metrics.ts";
import type { ReportInput } from "../../shared/report.ts";
import { jsonParse } from "../../shared/std.ts";
import { SERVER_URL } from "../core/config.ts";
import { RuntimeMessageSchema, type SubmitResult } from "../core/messages.ts";

const client = hc<Api>(SERVER_URL);
// The route's types cover only success; 400/413/500 answer `{ error, message }`.
const ResponseSchema = z.union([
  z.object({ id: z.number() }),
  z.object({ message: z.string() }),
]);

async function submitReport(input: ReportInput): Promise<SubmitResult> {
  let response;
  try {
    response = await client.api.report.$post({ json: input });
  } catch {
    return {
      ok: false,
      message: "Server pro hlášení není dostupný. Zkuste to za chvíli znovu.",
    };
  }
  // Anything else than our JSON (e.g. a proxy's HTML 502) reports its status.
  const json = jsonParse(await response.text().catch(() => ""));
  const body = ResponseSchema.safeParse(json.ok ? json.value : undefined);
  if (!body.success) {
    return {
      ok: false,
      message: `Server odpověděl chybou ${String(response.status)}.`,
    };
  }
  return "id" in body.data
    ? { ok: true, id: body.data.id }
    : { ok: false, message: body.data.message };
}

// A random id per browser profile, made once and kept: how the server
// counts distinct users. One promise per worker, so concurrent first
// batches agree.
let clientIdPromise: Promise<string> | undefined;
async function loadClientId(): Promise<string> {
  const stored = z
    .string()
    .safeParse((await browser.storage.local.get("clientId")).clientId);
  if (stored.success) {
    return stored.data;
  }
  const id = crypto.randomUUID();
  await browser.storage.local.set({ clientId: id });
  return id;
}

// Fire-and-forget: a batch the server does not take is dropped.
async function sendMetrics(events: MetricEvent[]): Promise<void> {
  clientIdPromise ??= loadClientId();
  try {
    await client.api.metrics.$post({
      json: {
        clientId: await clientIdPromise,
        extensionVersion: browser.runtime.getManifest().version,
        userAgent: navigator.userAgent,
        events,
      },
    });
  } catch {
    // Dropped.
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
    const message = RuntimeMessageSchema.safeParse(raw);
    if (!message.success) {
      sendResponse({
        ok: false,
        message: "Zpráva rozšíření má neplatný formát.",
      } satisfies SubmitResult);
      return false;
    }
    // Each case answers asynchronously: `true` keeps the channel open.
    switch (message.data.kind) {
      case "report":
        void submitReport(message.data.report).then(sendResponse);
        return true;
      case "manuals":
        void client.api.manuals
          .$get()
          .then((response) => response.json())
          .then(sendResponse, () => sendResponse(null));
        return true;
      case "search":
        void client.api.manuals.search
          .$get({ query: { q: message.data.query } })
          .then((response) => response.json())
          .then(sendResponse, () => sendResponse(null));
        return true;
      case "metrics":
        void sendMetrics(message.data.events);
        return false;
    }
  });
});

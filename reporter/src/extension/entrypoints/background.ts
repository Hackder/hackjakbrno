import { hc } from "hono/client";
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { z } from "zod/v4";

import type { Api } from "../../server/api.ts";
import { type ClientConfig, ClientConfigSchema } from "../../shared/config.ts";
import type { MetricEvent } from "../../shared/metrics.ts";
import { jsonParse } from "../../shared/std.ts";
import { SERVER_URL } from "../core/config.ts";
import { RuntimeMessageSchema, type SubmitResult } from "../core/messages.ts";

const client = hc<Api>(SERVER_URL);
// The routes' types cover only success; errors answer `{ error, message }`.
const ErrorAnswerSchema = z.object({ message: z.string() });

/**
 * Calls a POST route: its answer (`answer`) as `{ ok: true, ... }`, else
 * `{ ok: false, message }` with the server's message, `unreachable` when the
 * call fails, or the status for anything else (e.g. a proxy's HTML 502).
 */
async function post<T extends object>(
  request: () => Promise<Pick<Response, "status" | "text">>,
  answer: z.ZodType<T>,
  unreachable: string,
): Promise<({ ok: true } & T) | { ok: false; message: string }> {
  let response;
  try {
    response = await request();
  } catch {
    return { ok: false, message: unreachable };
  }
  const json = jsonParse(await response.text().catch(() => ""));
  const value = json.ok ? json.value : undefined;
  const success = answer.safeParse(value);
  if (success.success) {
    return { ok: true, ...success.data };
  }
  const failure = ErrorAnswerSchema.safeParse(value);
  return {
    ok: false,
    message: failure.success
      ? failure.data.message
      : `Server odpověděl chybou ${String(response.status)}.`,
  };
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

// The server's config, kept in extension storage: when the server does not
// answer (within 2 s, not to hold up the report form), the last one it gave.
async function loadConfig(): Promise<ClientConfig | null> {
  try {
    const response = await client.api.config.$get(undefined, {
      init: { signal: AbortSignal.timeout(2000) },
    });
    const config = ClientConfigSchema.parse(await response.json());
    await browser.storage.local.set({ config });
    return config;
  } catch {
    const stored = (await browser.storage.local.get("config")).config;
    return ClientConfigSchema.safeParse(stored).data ?? null;
  }
}

// Each tab's hint request in flight, by tab id.
const hints = new Map<number, AbortController>();

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((raw, sender, sendResponse) => {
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
      case "report": {
        const { report } = message.data;
        // A few MB over the hospital network; this only bounds a hung server.
        void post(
          () =>
            client.api.report.$post(
              { json: report },
              { init: { signal: AbortSignal.timeout(60_000) } },
            ),
          z.object({ id: z.number() }),
          "Server pro hlášení není dostupný. Zkuste to za chvíli znovu.",
        ).then(sendResponse);
        return true;
      }
      case "ticket":
        // The server answers within its own wait; this only bounds a hung call.
        void client.api.report[":id"].ticket
          .$get(
            { param: { id: String(message.data.id) } },
            { init: { signal: AbortSignal.timeout(65_000) } },
          )
          .then((response) => response.json())
          .then(sendResponse, () => sendResponse(null));
        return true;
      case "transcribe": {
        const { audio, mimeType } = message.data;
        const file = new File([Uint8Array.fromBase64(audio)], "diktat.webm", {
          type: mimeType,
        });
        // One part of speech; this only bounds a hung server or Whisper.
        void post(
          () =>
            client.api.transcribe.$post(
              { form: { audio: file } },
              { init: { signal: AbortSignal.timeout(60_000) } },
            ),
          z.object({ text: z.string() }),
          "Přepis řeči není dostupný. Napište text ručně.",
        ).then(sendResponse);
        return true;
      }
      case "config":
        void loadConfig().then(sendResponse);
        return true;
      case "hint": {
        const tab = sender.tab?.id ?? -1;
        hints.get(tab)?.abort();
        const controller = new AbortController();
        hints.set(tab, controller);
        void client.api.hint
          .$post(
            { json: message.data.request },
            { init: { signal: controller.signal } },
          )
          .then((response) => response.json())
          .then(sendResponse, () => sendResponse(null))
          .finally(() => {
            if (hints.get(tab) === controller) {
              hints.delete(tab);
            }
          });
        return true;
      }
      case "hintAbort":
        hints.get(sender.tab?.id ?? -1)?.abort();
        return false;
      case "manuals":
        void client.api.manuals
          .$get()
          .then((response) => response.json())
          .then(sendResponse, () => sendResponse(null));
        return true;
      case "search":
        void client.api.manuals.search
          .$get({
            query: {
              q: message.data.query,
              screen: message.data.screen,
              audiences: message.data.audiences.join(","),
              meaning: message.data.meaning ? "1" : undefined,
            },
          })
          .then((response) => response.json())
          .then(sendResponse, () => sendResponse(null));
        return true;
      case "manual":
        void client.api.manuals[":id"].html
          .$get({ param: { id: String(message.data.id) } })
          .then((response) => response.json())
          .then(sendResponse, () => sendResponse(null));
        return true;
      case "metrics":
        void sendMetrics(message.data.events);
        return false;
    }
  });
});

import { hc } from "hono/client";
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { z } from "zod/v4";

import type { Api } from "../../server/api.ts";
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
    switch (message.data.kind) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- one kind today; each new kind is a case here
      case "report":
        void submitReport(message.data.report).then(sendResponse);
        // Keeps the channel open for the async answer.
        return true;
    }
  });
});

import { hc } from "hono/client";
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { z } from "zod/v4";

import type { Api } from "../../server/api.ts";
import { type ReportInput, ReportInputSchema } from "../../shared/report.ts";
import { SERVER_URL } from "../core/config.ts";
import type { SubmitResult } from "../core/messages.ts";

const client = hc<Api>(SERVER_URL);
// The route's types cover only success; 400/413/500 answer `{ error, message }`.
const ResponseSchema = z.union([
  z.object({ id: z.number() }),
  z.object({ message: z.string() }),
]);

async function submit(input: ReportInput): Promise<SubmitResult> {
  try {
    const response = await client.api.report.$post({ json: input });
    const body = ResponseSchema.safeParse(await response.json());
    if (!body.success) {
      return {
        ok: false,
        message: `Server odpověděl chybou ${String(response.status)}.`,
      };
    }
    return "id" in body.data
      ? { ok: true, id: body.data.id }
      : { ok: false, message: body.data.message };
  } catch {
    return {
      ok: false,
      message: "Server pro hlášení není dostupný. Zkuste to za chvíli znovu.",
    };
  }
}

export default defineBackground(() => {
  // The only message is a report from the content script; send it on.
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const input = ReportInputSchema.safeParse(message);
    if (!input.success) {
      sendResponse({
        ok: false,
        message: "Hlášení má neplatný formát.",
      } satisfies SubmitResult);
      return false;
    }
    void submit(input.data).then(sendResponse);
    // Keeps the channel open for the async answer.
    return true;
  });
});

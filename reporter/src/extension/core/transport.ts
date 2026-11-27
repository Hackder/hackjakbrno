import { browser } from "wxt/browser";

import type { ReportInput } from "../../shared/report.ts";
import {
  CollectResponseSchema,
  collectRequest,
  type SubmitResult,
  SubmitResultSchema,
} from "./messages.ts";

// Asks the page-world recorder for its buffer. Undefined when it does not
// answer (the recorder is missing on this page).
export function collectEvents(): Promise<ReportInput["events"] | undefined> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    function onMessage(event: MessageEvent) {
      const parsed = CollectResponseSchema.safeParse(event.data);
      if (
        event.source !== window ||
        !parsed.success ||
        parsed.data.requestId !== requestId
      ) {
        return;
      }
      finish(parsed.data.events);
    }
    function finish(events: ReportInput["events"] | undefined) {
      window.removeEventListener("message", onMessage);
      clearTimeout(timeout);
      resolve(events);
    }
    const timeout = setTimeout(finish, 3000);
    window.addEventListener("message", onMessage);
    window.postMessage(collectRequest(requestId));
  });
}

// Hands the report to the background worker, which calls the server.
export async function sendReport(input: ReportInput): Promise<SubmitResult> {
  try {
    const parsed = SubmitResultSchema.safeParse(
      await browser.runtime.sendMessage(input),
    );
    return parsed.success
      ? parsed.data
      : { ok: false, message: "Rozšíření vrátilo neplatnou odpověď." };
  } catch {
    return {
      ok: false,
      message: "Rozšíření neodpovídá. Obnovte stránku a zkuste to znovu.",
    };
  }
}

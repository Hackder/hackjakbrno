import { getRecordConsolePlugin } from "@rrweb/rrweb-plugin-console-record";
import { EventType, type eventWithTime, record } from "rrweb";
import { defineContentScript } from "wxt/utils/define-content-script";

import { HOST_MATCHES, isNisPage, UI_TAG } from "../core/config.ts";
import { CollectRequestSchema, collectResponse } from "../core/messages.ts";

// Bounds of the rolling buffer. Measured on the chameleon mock: a full
// snapshot is 180-225 KB of JSON (22-27 KB gzipped), use adds 1-5 KB/s
// (0.1-0.5 KB/s gzipped). A report (30-60 s, two snapshots) is so typically
// 430-540 KB raw / 50-65 KB gzipped; the size cap bounds it near 1 MB raw.
const SEGMENT_MS = 30_000;
const SEGMENT_INCREMENTAL_CHARS = 300_000;

// Runs in the page's own world so rrweb, the console plugin and the network
// hooks see the page's real globals.
export default defineContentScript({
  matches: HOST_MATCHES,
  world: "MAIN",
  runAt: "document_start",
  main() {
    if (!isNisPage()) {
      return;
    }
    // Rolling buffer of two segments, each starting with a full snapshot (so
    // the older one always replays). A new segment starts every SEGMENT_MS,
    // or sooner once the current one has SEGMENT_INCREMENTAL_CHARS of JSON
    // after its snapshot. A report so holds 30-60 s, at most two snapshots
    // plus twice that many incremental chars.
    interface Segment {
      events: eventWithTime[];
      incrementalChars: number;
    }
    let segments: Segment[] = [{ events: [], incrementalChars: 0 }];
    let checkoutPending = false;
    record({
      emit(event, isCheckout) {
        // rrweb flags both the Meta and the FullSnapshot of a checkout.
        if (isCheckout === true && event.type === EventType.Meta) {
          segments = [
            ...segments.slice(-1),
            { events: [], incrementalChars: 0 },
          ];
          checkoutPending = false;
        }
        const current = segments.at(-1);
        current?.events.push(event);
        if (
          current === undefined ||
          event.type === EventType.Meta ||
          event.type === EventType.FullSnapshot
        ) {
          return;
        }
        current.incrementalChars += JSON.stringify(event).length;
        if (
          current.incrementalChars > SEGMENT_INCREMENTAL_CHARS &&
          !checkoutPending
        ) {
          // Not from inside rrweb's emit: snapshot once it has returned.
          checkoutPending = true;
          setTimeout(() => record.takeFullSnapshot(true));
        }
      },
      blockSelector: UI_TAG,
      plugins: [getRecordConsolePlugin()],
    });
    setInterval(() => record.takeFullSnapshot(true), SEGMENT_MS);

    // Network: every fetch/XHR becomes a custom event in the same stream.
    interface NetworkEntry {
      method: string;
      url: string;
      status: number;
      durationMs: number;
      error?: string;
    }
    function logRequest(entry: NetworkEntry) {
      record.addCustomEvent("network", entry);
    }

    const originalFetch = window.fetch;
    window.fetch = async function fetch(input, init) {
      const request = {
        method: (
          init?.method ?? (input instanceof Request ? input.method : "GET")
        ).toUpperCase(),
        url:
          input instanceof Request
            ? input.url
            : new URL(input, location.href).href,
      };
      const start = performance.now();
      try {
        const response = await originalFetch(input, init);
        logRequest({
          ...request,
          status: response.status,
          durationMs: Math.round(performance.now() - start),
        });
        return response;
      } catch (error) {
        logRequest({
          ...request,
          status: 0,
          durationMs: Math.round(performance.now() - start),
          error: String(error),
        });
        throw error;
      }
    };

    class RecordedXMLHttpRequest extends XMLHttpRequest {
      #method = "GET";
      #url = "";
      override open(
        method: string,
        url: string | URL,
        async = true,
        ...credentials: [username?: string | null, password?: string | null]
      ) {
        this.#method = method.toUpperCase();
        this.#url = new URL(url, location.href).href;
        super.open(method, url, async, ...credentials);
      }
      override send(body?: Document | XMLHttpRequestBodyInit | null) {
        const start = performance.now();
        this.addEventListener("loadend", () => {
          logRequest({
            method: this.#method,
            url: this.#url,
            status: this.status,
            durationMs: Math.round(performance.now() - start),
          });
        });
        super.send(body);
      }
    }
    window.XMLHttpRequest = RecordedXMLHttpRequest;

    // Hand the buffer to the content script when the user submits a report.
    window.addEventListener("message", (event) => {
      const parsed = CollectRequestSchema.safeParse(event.data);
      if (event.source !== window || !parsed.success) {
        return;
      }
      window.postMessage(
        collectResponse(
          parsed.data.requestId,
          segments.flatMap((segment) => segment.events),
        ),
      );
    });
  },
});

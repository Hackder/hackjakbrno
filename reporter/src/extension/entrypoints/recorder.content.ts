import { getRecordConsolePlugin } from "@rrweb/rrweb-plugin-console-record";
import { EventType, type eventWithTime, record } from "rrweb";
import { defineContentScript } from "wxt/utils/define-content-script";

import {
  HOST_MATCHES,
  isNisPage,
  SEGMENT_INCREMENTAL_CHARS,
  SEGMENT_MS,
  UI_TAG,
} from "../core/config.ts";
import { CollectRequestSchema, collectResponse } from "../core/messages.ts";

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
    // the older one always replays). rrweb starts a new one SEGMENT_MS after
    // the last full snapshot (`checkoutEveryNms`, checked on each incremental
    // event); we start one sooner once the current one has
    // SEGMENT_INCREMENTAL_CHARS of JSON after its snapshot.
    interface Segment {
      events: eventWithTime[];
      incrementalChars: number;
    }
    let segments: Segment[] = [{ events: [], incrementalChars: 0 }];
    // rrweb refuses custom events and snapshots until its first full
    // snapshot (at `load`); set by the first one.
    let recording = false;
    let checkoutPending = false;
    record({
      emit(event, isCheckout) {
        // rrweb flags both the Meta and the FullSnapshot of a checkout.
        if (isCheckout === true && event.type === EventType.Meta) {
          segments = [
            ...segments.slice(-1),
            { events: [], incrementalChars: 0 },
          ];
        }
        if (event.type === EventType.FullSnapshot) {
          recording = true;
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
          // Cleared first, so a throwing snapshot cannot block later ones.
          checkoutPending = true;
          setTimeout(() => {
            checkoutPending = false;
            record.takeFullSnapshot(true);
          });
        }
      },
      checkoutEveryNms: SEGMENT_MS,
      blockSelector: UI_TAG,
      plugins: [getRecordConsolePlugin()],
    });

    // Network: every fetch/XHR becomes a custom event in the same stream.
    // Logging runs beside the host's request and never changes its outcome.
    interface NetworkEntry {
      method: string;
      url: string;
      status: number;
      durationMs: number;
      error?: string;
    }
    function logRequest(entry: NetworkEntry) {
      if (recording) {
        record.addCustomEvent("network", entry);
      }
    }
    function absoluteUrl(url: string | URL): string {
      return URL.parse(url, location.href)?.href ?? String(url);
    }

    const originalFetch = window.fetch;
    window.fetch = function fetch(input, init) {
      const start = performance.now();
      const response = originalFetch(input, init);
      const method = (
        init?.method ?? (input instanceof Request ? input.method : "GET")
      ).toUpperCase();
      const url = input instanceof Request ? input.url : absoluteUrl(input);
      void response.then(
        (value) => {
          logRequest({
            method,
            url,
            status: value.status,
            durationMs: Math.round(performance.now() - start),
          });
        },
        (error) => {
          logRequest({
            method,
            url,
            status: 0,
            durationMs: Math.round(performance.now() - start),
            error: String(error),
          });
        },
      );
      return response;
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
        this.#url = absoluteUrl(url);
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

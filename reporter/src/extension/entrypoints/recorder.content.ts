import { getRecordConsolePlugin } from "@rrweb/rrweb-plugin-console-record";
import { EventType, type eventWithTime, record } from "rrweb";
import { defineContentScript } from "wxt/utils/define-content-script";

import {
  HELD_MAX_MS,
  HELD_SEGMENT_MS,
  HOST_MATCHES,
  isNisPage,
  METRICS_FLUSH_EVENTS,
  METRICS_FLUSH_MS,
  SEGMENT_INCREMENTAL_CHARS,
  SEGMENT_MS,
  UI_TAG,
} from "../core/config.ts";
import { METRIC_TEXT_MAX, type MetricEvent } from "../../shared/metrics.ts";
import { startHttpSource } from "../core/http-source.ts";
import { screenTitle } from "../core/nis.ts";
import {
  collectResponse,
  METRICS_EVENT,
  metricsMessage,
  RecorderRequestSchema,
} from "../core/messages.ts";

// Runs in the page's own world so rrweb, the console plugin and the metric
// sources see the page's real globals.
export default defineContentScript({
  matches: HOST_MATCHES,
  world: "MAIN",
  runAt: "document_start",
  main() {
    if (!isNisPage()) {
      return;
    }
    // Rolling buffer of two segments, each starting with a full snapshot (so
    // the older one always replays). A new one starts once the current one
    // is SEGMENT_MS old or has SEGMENT_INCREMENTAL_CHARS of JSON after its
    // snapshot (checked on each incremental event). While a report is open
    // the buffer is held (config.ts): the first `pinned` segments are its
    // pre-roll, newer ones last HELD_SEGMENT_MS and are kept for HELD_MAX_MS.
    interface Segment {
      events: eventWithTime[];
      incrementalChars: number;
    }
    let segments: Segment[] = [{ events: [], incrementalChars: 0 }];
    let pinned: number | undefined;
    // rrweb refuses custom events and snapshots until its first full
    // snapshot (at `load`); set by the first one.
    let recording = false;
    let checkoutPending = false;
    record({
      emit(event, isCheckout) {
        // Typing, clicks and scrolls in our own (blocked) UI arrive with
        // node id -1: nothing a replay can show, and most of the events
        // while the user writes a report. (The report moment is the
        // `report-open` event below.)
        if (
          event.type === EventType.IncrementalSnapshot &&
          "id" in event.data &&
          event.data.id === -1
        ) {
          return;
        }
        // rrweb flags both the Meta and the FullSnapshot of a checkout.
        if (isCheckout === true && event.type === EventType.Meta) {
          const fresh: Segment = { events: [], incrementalChars: 0 };
          if (pinned === undefined) {
            segments = [...segments.slice(-1), fresh];
          } else {
            // Held: drop the oldest segment after the pre-roll while the
            // next one already starts HELD_MAX_MS ago.
            segments.push(fresh);
            const cutoff = event.timestamp - HELD_MAX_MS;
            while (
              (segments[pinned + 1]?.events[0]?.timestamp ?? Infinity) <= cutoff
            ) {
              segments.splice(pinned, 1);
            }
          }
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
        const age = event.timestamp - (current.events[0]?.timestamp ?? 0);
        const full =
          current.incrementalChars > SEGMENT_INCREMENTAL_CHARS ||
          age > (pinned === undefined ? SEGMENT_MS : HELD_SEGMENT_MS);
        if (full && !checkoutPending) {
          // Not from inside rrweb's emit: snapshot once it has returned.
          // Cleared first, so a throwing snapshot cannot block later ones.
          checkoutPending = true;
          setTimeout(() => {
            checkoutPending = false;
            record.takeFullSnapshot(true);
          });
        }
      },
      blockSelector: UI_TAG,
      plugins: [getRecordConsolePlugin()],
    });

    // Every metric event goes into the replay (the `network` custom event,
    // read by transport.ts and the portal's replay viewer) and, with the
    // page it happened on, into the metrics buffer. The buffer goes to the
    // content script (transport.ts forwards it to our server) every
    // METRICS_FLUSH_MS, once it holds METRICS_FLUSH_EVENTS, and when the
    // page goes away (reload, navigation, closed tab).
    let metrics: MetricEvent[] = [];
    function flushMetrics() {
      if (metrics.length > 0) {
        const detail = JSON.stringify(metricsMessage(metrics));
        window.dispatchEvent(new CustomEvent(METRICS_EVENT, { detail }));
        metrics = [];
      }
    }
    setInterval(flushMetrics, METRICS_FLUSH_MS);
    window.addEventListener("pagehide", flushMetrics);
    const pendingRequests = startHttpSource((event) => {
      if (recording) {
        record.addCustomEvent("network", event);
      }
      metrics.push({
        ...event,
        instance: location.origin,
        pageUrl: location.href.slice(0, METRIC_TEXT_MAX),
        pageTitle: screenTitle().slice(0, METRIC_TEXT_MAX),
      });
      if (metrics.length >= METRICS_FLUSH_EVENTS) {
        flushMetrics();
      }
    });

    // The content script holds the buffer while a report is open and
    // collects it for the form and on submit. Released, it is a rolling
    // buffer again from its newest segment. A collection ends with the
    // requests still in flight (a hang the user reports while it lasts),
    // as `network` events marked pending: added to the copy only, so a
    // later collection lists them again or their real outcome, and kept
    // out of the metrics, where they are no outcome yet. Asked to settle,
    // it first waits (checking every 50 ms) for them to end, up to
    // `settleMs`: a request answering right now is then in with its
    // outcome, not as a hang.
    window.addEventListener("message", (event) => {
      const parsed = RecorderRequestSchema.safeParse(event.data);
      if (event.source !== window || !parsed.success) {
        return;
      }
      const request = parsed.data;
      switch (request.kind) {
        case "collect": {
          const { requestId, settleMs = 0 } = request;
          const until = performance.now() + settleMs;
          function answer() {
            const pending = recording ? pendingRequests() : [];
            if (pending.length > 0 && performance.now() < until) {
              setTimeout(answer, 50);
              return;
            }
            window.postMessage(
              collectResponse(requestId, [
                ...segments.flatMap((segment) => segment.events),
                ...pending.map((payload) => ({
                  type: EventType.Custom,
                  timestamp: payload.atMs,
                  data: { tag: "network", payload },
                })),
              ]),
            );
          }
          answer();
          return;
        }
        case "hold":
          if (request.on) {
            if (pinned === undefined && recording) {
              // The report moment, for the digest (triage/digest.ts).
              record.addCustomEvent("report-open", {});
            }
            pinned ??= segments.length;
          } else if (pinned !== undefined) {
            pinned = undefined;
            segments = segments.slice(-1);
          }
          return;
      }
    });
  },
});

import { getRecordConsolePlugin } from "@rrweb/rrweb-plugin-console-record";
import { EventType, type eventWithTime, record } from "rrweb";
import { defineContentScript } from "wxt/utils/define-content-script";

import {
  HOST_MATCHES,
  isNisPage,
  METRICS_FLUSH_EVENTS,
  METRICS_FLUSH_MS,
  screenTitle,
  SEGMENT_INCREMENTAL_CHARS,
  SEGMENT_MS,
  UI_TAG,
} from "../core/config.ts";
import { METRIC_TEXT_MAX, type MetricEvent } from "../../shared/metrics.ts";
import { startHttpSource } from "../core/http-source.ts";
import {
  CollectRequestSchema,
  collectResponse,
  METRICS_EVENT,
  metricsMessage,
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
    startHttpSource((event) => {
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

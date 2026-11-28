import { METRIC_TEXT_MAX, type MetricEvent } from "../../shared/metrics.ts";

// A metric source: hooks into the page and emits one event per outcome.
// This one wraps the page's fetch and XMLHttpRequest (page world only) and
// emits every request when it ends, beside the host's request, never
// changing its outcome. Chameleon's rule of success: status 0 (no answer,
// or an opaque no-cors fetch) or >= 400 is a failure. The function it
// returns lists the requests still without an answer, as events marked
// `pending` (status 0, the time so far as durationMs): a hang the user
// reports while it lasts.

// Path segments that are ids: numbers and UUIDs.
const ID_SEGMENT =
  /^(\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i;

export function startHttpSource(
  emit: (event: MetricEvent) => void,
): () => MetricEvent[] {
  function absoluteUrl(url: string | URL): string {
    return URL.parse(url, location.href)?.href ?? String(url);
  }
  interface Call {
    method: string;
    url: string;
    start: number;
  }
  interface Outcome {
    status: number;
    error?: string;
    pending?: true;
  }
  const inFlight = new Set<Call>();
  function metricEvent({ method, url, start }: Call, outcome: Outcome) {
    // "GET /api/patients/:id": the path without its query, ids replaced.
    const path = (URL.parse(url)?.pathname ?? url)
      .split("/")
      .map((segment) => (ID_SEGMENT.test(segment) ? ":id" : segment))
      .join("/");
    return {
      atMs: Temporal.Now.instant().epochMilliseconds,
      source: "http",
      name: `${method} ${path}`.slice(0, METRIC_TEXT_MAX),
      ok: outcome.status !== 0 && outcome.status < 400,
      durationMs: Math.round(performance.now() - start),
      status: outcome.status,
      method,
      url: url.slice(0, METRIC_TEXT_MAX),
      error: outcome.error?.slice(0, METRIC_TEXT_MAX),
      pending: outcome.pending,
    } satisfies MetricEvent;
  }
  /** Tracks a request from now on; call the result with its outcome. */
  function started(method: string, url: string): (outcome: Outcome) => void {
    const call = { method, url, start: performance.now() };
    inFlight.add(call);
    return (outcome) => {
      inFlight.delete(call);
      emit(metricEvent(call, outcome));
    };
  }

  const originalFetch = window.fetch;
  window.fetch = function fetch(input, init) {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const url = input instanceof Request ? input.url : absoluteUrl(input);
    const ended = started(method, url);
    const response = originalFetch(input, init);
    void response.then(
      (value) => {
        ended({ status: value.status });
      },
      (error) => {
        ended({ status: 0, error: String(error) });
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
      const ended = started(this.#method, this.#url);
      this.addEventListener("loadend", () => {
        ended({ status: this.status });
      });
      super.send(body);
    }
  }
  window.XMLHttpRequest = RecordedXMLHttpRequest;

  return () =>
    [...inFlight].map((call) =>
      metricEvent(call, { status: 0, pending: true }),
    );
}

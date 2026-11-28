import { METRIC_TEXT_MAX, type MetricEvent } from "../../shared/metrics.ts";

// A metric source: hooks into the page and emits one event per outcome.
// This one wraps the page's fetch and XMLHttpRequest (page world only) and
// emits every request when it ends, beside the host's request, never
// changing its outcome. Chameleon's rule of success: status 0 (no answer,
// or an opaque no-cors fetch) or >= 400 is a failure.

// Path segments that are ids: numbers and UUIDs.
const ID_SEGMENT =
  /^(\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i;

export function startHttpSource(emit: (event: MetricEvent) => void): void {
  function absoluteUrl(url: string | URL): string {
    return URL.parse(url, location.href)?.href ?? String(url);
  }
  interface Ended {
    method: string;
    url: string;
    start: number;
    status: number;
    error?: string;
  }
  function ended({ method, url, start, status, error }: Ended) {
    // "GET /api/patients/:id": the path without its query, ids replaced.
    const path = (URL.parse(url)?.pathname ?? url)
      .split("/")
      .map((segment) => (ID_SEGMENT.test(segment) ? ":id" : segment))
      .join("/");
    emit({
      atMs: Temporal.Now.instant().epochMilliseconds,
      source: "http",
      name: `${method} ${path}`.slice(0, METRIC_TEXT_MAX),
      ok: status !== 0 && status < 400,
      durationMs: Math.round(performance.now() - start),
      status,
      method,
      url: url.slice(0, METRIC_TEXT_MAX),
      error: error?.slice(0, METRIC_TEXT_MAX),
    });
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
        ended({ method, url, start, status: value.status });
      },
      (error) => {
        ended({ method, url, start, status: 0, error: String(error) });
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
        ended({
          method: this.#method,
          url: this.#url,
          start,
          status: this.status,
        });
      });
      super.send(body);
    }
  }
  window.XMLHttpRequest = RecordedXMLHttpRequest;
}

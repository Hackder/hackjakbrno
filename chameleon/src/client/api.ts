import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { type ClientResponse, hc } from "hono/client";
import { type SuccessStatusCode } from "hono/utils/http-status";
import { useSyncExternalStore } from "react";

import { ApiErrorBodySchema } from "../shared/api/common.ts";
import { SCREEN_HEADER } from "../shared/faults.ts";
import { jsonParse } from "../shared/std.ts";
import type { ApiRoutes } from "../server/routes/api.ts";
import type { AdminRoutes } from "../server/routes/admin.ts";

/**
 * The one way the browser talks to the server: typed Hono RPC clients
 * (`api.patients[":id"].$get(...)`) wrapped in `call(...)`, which returns
 * the success body or throws ApiError with the server's Czech message.
 * Every call is a real HTTP request to its own route, so faults and the
 * network log see them individually.
 */

let activeScreen = "";

/** The shell sets this; it travels as a header so faults can target a screen. */
export function setActiveScreenHeader(screenId: string): void {
  activeScreen = screenId;
}

export const api = hc<ApiRoutes>(`${location.origin}/api`, {
  headers: () => ({ [SCREEN_HEADER]: activeScreen }),
});
export const adminApi = hc<AdminRoutes>(`${location.origin}/admin-api`);

class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

type SuccessBody<R> =
  R extends ClientResponse<infer Body, infer Status, "json">
    ? Status extends SuccessStatusCode
      ? Body
      : never
    : never;

export async function call<R extends ClientResponse<unknown, number, "json">>(
  request: Promise<R>,
): Promise<SuccessBody<R>> {
  let response: R;
  try {
    response = await request;
  } catch {
    throw new ApiError(
      0,
      "Server je nedostupný. Zkontrolujte připojení k síti.",
    );
  }
  const text = await response.text();
  const parsed = jsonParse(text);
  if (!response.ok) {
    const body = parsed.ok ? ApiErrorBodySchema.safeParse(parsed.value) : null;
    throw new ApiError(
      response.status,
      body?.success === true
        ? body.data.message
        : `Chyba serveru (${String(response.status)}).`,
    );
  }
  if (!parsed.ok) {
    throw new ApiError(response.status, "Server vrátil neplatnou odpověď.");
  }
  // SAFETY: a 2xx response of this route carries its JSON success body,
  // whose type Hono RPC derives from the server handler.
  return parsed.value as SuccessBody<R>;
}

// Failed calls show the app's error dialog (ErrorDialog in shell/Shell.tsx).
let errors: readonly string[] = [];
const errorListeners = new Set<() => void>();

function reportError(cause: Error): void {
  errors = [...errors, cause.message];
  for (const listener of errorListeners) {
    listener();
  }
}

/** Messages of failed API calls not yet dismissed; `dismiss` clears them. */
export function useApiErrors() {
  const current = useSyncExternalStore(
    (listener) => {
      errorListeners.add(listener);
      return () => errorListeners.delete(listener);
    },
    () => errors,
  );
  return { errors: current, dismiss: dismissErrors };
}

function dismissErrors(): void {
  errors = [];
  for (const listener of errorListeners) {
    listener();
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: reportError }),
  mutationCache: new MutationCache({ onError: reportError }),
  defaultOptions: {
    // Faults must show up as they happen: no silent retries or refetch storms.
    // Only an unreachable server (e.g. the dev server restarting while Vite
    // reloads the page) is retried for a few seconds before the dialog shows.
    queries: {
      retry: (failures, error) =>
        error instanceof ApiError && error.status === 0 && failures < 6,
      retryDelay: 500,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
    mutations: { retry: false },
  },
});

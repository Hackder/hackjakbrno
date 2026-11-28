import { z } from "zod/v4";

/**
 * Fault injection model, shared by the server (HTTP faults), the app (client
 * faults, received over SSE) and the admin page.
 *
 * Server-side kinds match requests by `method` + `routePattern` and, when set,
 * by `screenId` (the app sends its active screen in `x-chameleon-screen`).
 * Client-side kinds match by `screenId` + `actionId` (null = any).
 * `order_cutoff` is checked by the chemo verify route itself (no target).
 */
/** Header the app sends with every API call: its active screen id. */
export const SCREEN_HEADER = "x-chameleon-screen";

export const FaultKindSchema = z.enum([
  // server-side (HTTP middleware)
  "http_error",
  "latency",
  "hang",
  "silent_save_loss",
  "validation_error",
  "wrong_data",
  // client-side (screens)
  "js_exception",
  "unhandled_rejection",
  "render_crash",
  "render_crash_message",
  "ui_freeze",
  // business rule the server checks itself
  "order_cutoff",
]);
export type FaultKind = z.infer<typeof FaultKindSchema>;

const serverFaultKinds = new Set<FaultKind>([
  "http_error",
  "latency",
  "hang",
  "silent_save_loss",
  "validation_error",
  "wrong_data",
]);

export function isServerFault(kind: FaultKind): boolean {
  return serverFaultKinds.has(kind);
}

export const faultKindLabels = {
  http_error: "HTTP chyba (status + český text)",
  latency: "Zpomalení odpovědi",
  hang: "Zaseknutý požadavek (timeout)",
  silent_save_loss: "Tichá ztráta uložení",
  validation_error: "Falešná validační chyba (422)",
  wrong_data: "Špatná data",
  js_exception: "JS výjimka při akci",
  unhandled_rejection: "Neošetřený promise rejection při akci",
  render_crash: "Pád vykreslení obrazovky (bílá stránka)",
  render_crash_message: "Pád vykreslení s chybovou hláškou aplikace",
  ui_freeze: "Zamrznutí UI při akci",
  order_cutoff: "Chemo: uzávěrka objednávek vynucena (Verifikovat)",
} satisfies Record<FaultKind, string>;

export const FaultModeSchema = z.enum(["always", "once", "probability"]);

/** For wrong_data: swap in another patient's records, or garble values. */
export const WrongDataVariantSchema = z.enum(["other_patient", "garble"]);

export const HttpMethodSchema = z.enum([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);

export const FaultInputSchema = z.object({
  kind: FaultKindSchema,
  /** Free description shown in the admin list. */
  label: z.string().max(200),
  enabled: z.boolean(),
  mode: FaultModeSchema,
  /** 0..1, used when mode is "probability". */
  probability: z.number().min(0).max(1),
  /** null = any method (server kinds). */
  method: HttpMethodSchema.nullable(),
  /** Path glob, `*` matches anything: "/api/waiting-room/*". null = any. */
  routePattern: z.string().max(200).nullable(),
  /** Screen id from the client screen registry. null = any. */
  screenId: z.string().max(100).nullable(),
  /** Action id (button id) within the screen. null = any. */
  actionId: z.string().max(100).nullable(),
  /** HTTP status for http_error / validation_error (default 500 / 422). */
  status: z.number().int().min(400).max(599).nullable(),
  /** Czech error text for error kinds / exception message. */
  message: z.string().max(500).nullable(),
  /** Latency, hang duration or freeze duration in ms. */
  delayMs: z.number().int().min(0).max(600_000).nullable(),
  variant: WrongDataVariantSchema.nullable(),
});
export type FaultInput = z.infer<typeof FaultInputSchema>;

export const FaultSchema = FaultInputSchema.extend({
  id: z.number().int(),
  /** How many times the fault fired. */
  hits: z.number().int(),
});
export type Fault = z.infer<typeof FaultSchema>;

/** Body of PATCH /admin-api/faults/:id */
export const FaultPatchSchema = FaultInputSchema.partial();
export type FaultPatch = z.infer<typeof FaultPatchSchema>;

/** "Trigger now" actions broadcast to every open app tab. */
const TriggerKindSchema = z.enum([
  "uncaught_error",
  "unhandled_rejection",
  "console_error",
  "ui_freeze",
]);
export type TriggerKind = z.infer<typeof TriggerKindSchema>;

export const TriggerBodySchema = z.object({
  kind: TriggerKindSchema,
  message: z.string().max(500).nullable(),
  delayMs: z.number().int().min(0).max(60_000).nullable(),
});

/** Events on the SSE stream GET /admin-api/fault-stream. */
export const FaultStreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("faults"), faults: z.array(FaultSchema) }),
  z.object({ type: z.literal("trigger"), trigger: TriggerBodySchema }),
  z.object({ type: z.literal("db_reset") }),
  z.object({ type: z.literal("user_changed") }),
]);
export type FaultStreamEvent = z.infer<typeof FaultStreamEventSchema>;

/** Matches a path against a glob where `*` means "any characters". */
export function matchesGlob(pattern: string, path: string): boolean {
  const escaped = pattern
    .split("*")
    .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/gu, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`, "u").test(path);
}

/** Decides whether a fault fires on this occasion (enabled, and the dice say so). */
export function rollFault(fault: Fault): boolean {
  if (!fault.enabled) {
    return false;
  }
  return fault.mode !== "probability" || Math.random() < fault.probability;
}

/** Defaults for a new fault of the given kind. */
export function defaultFaultInput(kind: FaultKind): FaultInput {
  const base: FaultInput = {
    kind,
    label: faultKindLabels[kind],
    enabled: true,
    mode: "always",
    probability: 0.5,
    method: null,
    routePattern: null,
    screenId: null,
    actionId: null,
    status: null,
    message: null,
    delayMs: null,
    variant: null,
  };
  switch (kind) {
    case "http_error": {
      return {
        ...base,
        routePattern: "/api/*",
        status: 500,
        message: "Chyba serveru při zpracování požadavku. Kontaktujte ONIS.",
      };
    }
    case "latency": {
      return { ...base, routePattern: "/api/*", delayMs: 4000 };
    }
    case "hang": {
      return { ...base, routePattern: "/api/*", delayMs: 120_000 };
    }
    case "silent_save_loss": {
      return { ...base, routePattern: "/api/*" };
    }
    case "validation_error": {
      return {
        ...base,
        routePattern: "/api/*",
        message: "Neplatná hodnota: datum příchodu nesmí být v budoucnosti.",
      };
    }
    case "wrong_data": {
      return { ...base, routePattern: "/api/*", variant: "other_patient" };
    }
    case "js_exception": {
      return {
        ...base,
        message: "Cannot read properties of undefined (reading 'idPacient')",
      };
    }
    case "unhandled_rejection": {
      return { ...base, message: "Nepodařilo se načíst číselník stavů" };
    }
    case "render_crash": {
      return {
        ...base,
        message: "Cannot read properties of null (reading 'map')",
      };
    }
    case "render_crash_message": {
      return {
        ...base,
        message: "Chyba při zobrazení modulu. Zkuste modul otevřít znovu.",
      };
    }
    case "ui_freeze": {
      return { ...base, delayMs: 8000 };
    }
    case "order_cutoff": {
      return base;
    }
  }
}

import { z } from "zod/v4";

import { HintResponseSchema } from "./hint.ts";

// The contract between the extension and the server: what one problem
// report carries. The server validates it on `POST /api/report`
// (src/server/api.ts); the extension builds it. Every field but `events`
// and `attachments` (a table of their own) is a column of the same name in
// src/server/schema.ts.

/**
 * One rrweb event. Only the fields every event has are checked; the rest
 * (its `data`) is kept as sent, for the replay player.
 */
export const RrwebEventSchema = z.looseObject({
  type: z.number(),
  timestamp: z.number(),
});
export type RrwebEvent = z.infer<typeof RrwebEventSchema>;

// rrweb event types: 5 is a custom event (the recorder's network log: an HTTP metric
// event, see http-source.ts), 6 a
// plugin event (the console plugin). Status 0 is a request without an
// answer; an opaque (no-cors) fetch also logs 0 and counts as failed.
export const FailedRequestSchema = z.object({
  type: z.literal(5),
  data: z.object({
    tag: z.literal("network"),
    payload: z.object({
      method: z.string(),
      url: z.string(),
      status: z.number().refine((status) => status === 0 || status >= 400),
    }),
  }),
});
export const ConsoleErrorSchema = z.object({
  type: z.literal(6),
  data: z.object({
    plugin: z.literal("rrweb/console@1"),
    payload: z.object({
      level: z.literal("error"),
      /** The logged values, each serialized by the plugin. */
      payload: z.array(z.string()),
    }),
  }),
});

// Images the user attached (a printer dialog, a PDF viewer, another
// program: what the replay cannot see). Base64 in the JSON body: runtime
// messages to the background worker carry JSON only.
export const ATTACHMENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export const AttachmentTypeSchema = z.enum(ATTACHMENT_TYPES);

// Text read off the page or the browser, cut to `max` characters: a
// too-broad selector in Nastavení must not cost the user the whole report.
function clipped(max: number) {
  return z.string().transform((text) => text.slice(0, max));
}

export const AttachmentInputSchema = z.object({
  name: clipped(255),
  type: AttachmentTypeSchema,
  dataBase64: z.base64().max(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4),
});
export type AttachmentInput = z.infer<typeof AttachmentInputSchema>;

export const ReportInputSchema = z.object({
  /** What the user wrote; may be empty. */
  message: z.string().max(10_000),
  pageUrl: z
    .url({ protocol: /^https?$/ })
    .transform((url) => url.slice(0, 4_000)),
  pageTitle: clipped(1_000),
  userAgent: clipped(1_000),
  /** The recorded session replay, oldest first; empty if the recorder failed. */
  events: z.array(RrwebEventSchema),
  attachments: z.array(AttachmentInputSchema).max(MAX_ATTACHMENTS),
  /**
   * The logged-in NIS user as the page shows it (where: ./config.ts), e.g.
   * "U5092"; "" or left out when it was not found. The ALVAO ticket's
   * requester.
   */
  nisUser: clipped(200).optional(),
  /** The NIS department the page showed with the user, e.g. "A-ONK2"; "" or left out: unknown. */
  nisDepartment: clipped(200).optional(),
  /** The user's role the page showed with the user, e.g. "Lékař"; "" or left out: unknown. */
  nisRole: clipped(200).optional(),
  /** The NIS's version as the page shows it, e.g. "25-11-26 2026112500000376"; "" or left out: unknown. */
  nisVersion: clipped(200).optional(),
  // The patient open in the NIS when the report window opened (where:
  // ./config.ts); "" or left out: none open, or not found.
  /** The patient's name as the page shows it, e.g. "Hukill Jesus". */
  patientName: clipped(200).optional(),
  /** The patient's birth number (rodné číslo), e.g. "5609210882". */
  patientBirthNumber: clipped(50).optional(),
  /** The patient's number in the NIS, e.g. the card number "61". */
  patientId: clipped(50).optional(),
  /** The help suggestion the user saw in the report window (./hint.ts), if any. */
  hint: HintResponseSchema.optional(),
});
export type ReportInput = z.infer<typeof ReportInputSchema>;

/**
 * What a help suggestion (`POST /api/hint`, ./hint.ts) is made from: the
 * report so far; `message` may be empty.
 */
export const HintRequestSchema = ReportInputSchema.pick({
  events: true,
  pageUrl: true,
  pageTitle: true,
  message: true,
}).extend({
  /** The manuals' audiences the user's role prefers (./config.ts); their passages rank higher. */
  audiences: z.array(z.string().max(200)).max(20).default([]),
});
export type HintRequest = z.infer<typeof HintRequestSchema>;

/** "Hukill Jesus, RČ 5609210882, ID 61": the patient facts there are; "" for none. */
export function patientLabel({
  patientName = "",
  patientBirthNumber = "",
  patientId = "",
}: Pick<
  ReportInput,
  "patientName" | "patientBirthNumber" | "patientId"
>): string {
  return [
    patientName,
    patientBirthNumber === "" ? "" : `RČ ${patientBirthNumber}`,
    patientId === "" ? "" : `ID ${patientId}`,
  ]
    .filter((part) => part !== "")
    .join(", ");
}

/**
 * Who reported it, "uživatel NIS U5093, role Lékař, oddělení A-CHT": the
 * NIS user the page showed. `name` is the person's name where known (ALVAO's requester):
 * "Petr Křápek (uživatel NIS U5093), …".
 */
export function reporterLabel(
  {
    nisUser = "",
    nisDepartment = "",
    nisRole = "",
  }: Pick<ReportInput, "nisUser" | "nisDepartment" | "nisRole">,
  name = "",
): string {
  const user =
    nisUser === "" ? "neznámý uživatel NIS" : `uživatel NIS ${nisUser}`;
  return [
    name === "" ? user : `${name} (${user})`,
    nisRole === "" ? "" : `role ${nisRole}`,
    nisDepartment === "" ? "" : `oddělení ${nisDepartment}`,
  ]
    .filter((part) => part !== "")
    .join(", ");
}

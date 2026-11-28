import { z } from "zod/v4";

// What the extension learns from the server's settings (GET /api/config):
// the dictation engines the hospital's admin allows (Nastavení → Diktování)
// whether reports take images, and when the report window asks for a help
// suggestion (shared/hint.ts): as it opens and while the user writes
// ("open"), after the report is sent ("sent"), or never ("off", also from a
// server that does not send it). What it reads off the NIS page is code
// (extension/core/nis.ts), not a setting.

export const ClientConfigSchema = z.object({
  dictation: z.object({ whisper: z.boolean(), google: z.boolean() }),
  attachments: z.boolean(),
  hint: z.enum(["open", "sent", "off"]).default("off"),
});
export type ClientConfig = z.infer<typeof ClientConfigSchema>;

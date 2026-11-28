import { z } from "zod/v4";

// What the extension learns from the server's settings (GET /api/config):
// the dictation engines the hospital's admin allows (Nastavení → Diktování)
// whether reports take images, and when the report window asks for a help
// suggestion (Nastavení → Hlášení, shared/hint.ts): as it opens and while
// the user writes ("open"), after the report is sent ("sent"), or never
// ("off", also from a server that does not send it), and where the page
// shows the logged-in NIS user (Nastavení → Hlášení → Uživatel NIS: a CSS
// selector and a regular expression; none from a server that does not send
// it, and the report then goes without a user), and where it shows the
// open patient (Nastavení → Hlášení → Pacient: the same pair per fact).

const PageTextSchema = z.object({ selector: z.string(), pattern: z.string() });

export const ClientConfigSchema = z.object({
  dictation: z.object({ whisper: z.boolean(), google: z.boolean() }),
  attachments: z.boolean(),
  hint: z.enum(["open", "sent", "off"]).default("off"),
  nisUser: PageTextSchema.optional(),
  patient: z
    .object({
      name: PageTextSchema,
      birthNumber: PageTextSchema,
      id: PageTextSchema,
    })
    .optional(),
});
export type ClientConfig = z.infer<typeof ClientConfigSchema>;

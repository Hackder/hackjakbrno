import { z } from "zod/v4";
import { fold } from "./manuals.ts";

// What the extension learns from the server's settings (GET /api/config):
// the dictation engines the hospital's admin allows (Nastavení → Diktování)
// whether reports take images, and when the report window asks for a help
// suggestion (Nastavení → Hlášení, shared/hint.ts): as it opens and while
// the user writes ("open"), after the report is sent ("sent"), or never
// ("off", also from a server that does not send it), and where the page
// shows the logged-in NIS user (Nastavení → Hlášení → Uživatel NIS: a CSS
// selector and a regular expression; none from a server that does not send
// it, and the report then goes without a user), and where it shows the
// open patient (Nastavení → Hlášení → Pacient: the same pair per fact)
// and the NIS's version (Nastavení → Hlášení → Verze NIS), and which
// manuals' audiences ("Určeno pro") each user role prefers, best first
// (Nastavení → Hlášení → Uživatel NIS; keys folded, shared/manuals.ts).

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
  nisVersion: PageTextSchema.optional(),
  roleAudiences: z.record(z.string(), z.array(z.string())).default({}),
});
export type ClientConfig = z.infer<typeof ClientConfigSchema>;

/**
 * The setting "Návody podle role", "Lékař = Lékař, Obecné" per line, as
 * `roleAudiences`: each role folded, its audiences trimmed; a line without
 * "=" is skipped.
 */
export function roleAudiencesFrom(text: string): ClientConfig["roleAudiences"] {
  return Object.fromEntries(
    text.split("\n").flatMap((line) => {
      const at = line.indexOf("=");
      const audiences = line
        .slice(at + 1)
        .split(",")
        .map((audience) => audience.trim())
        .filter((audience) => audience !== "");
      return at === -1 ? [] : [[fold(line.slice(0, at).trim()), audiences]];
    }),
  );
}

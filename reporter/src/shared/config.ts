import { z } from "zod/v4";

// What the extension learns from the server's settings (GET /api/config):
// the dictation engines the hospital's admin allows (Nastavení → Diktování)
// and whether reports take images (Nastavení → Hlášení).

export const ClientConfigSchema = z.object({
  dictation: z.object({ whisper: z.boolean(), google: z.boolean() }),
  attachments: z.boolean(),
});
export type ClientConfig = z.infer<typeof ClientConfigSchema>;

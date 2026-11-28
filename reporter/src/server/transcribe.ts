import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";
import { jsonParse } from "../shared/std.ts";

// Dictation's Whisper engine: whisper.cpp's whisper-server turns the
// recording into Czech text. The audio is only forwarded, never stored.

const WhisperAnswerSchema = z.object({ text: z.string() });

/** The recognised text; "" for silence. `whisperUrl` is a setting. */
export async function transcribe(
  audio: File,
  whisperUrl: string,
): Promise<string> {
  const body = new FormData();
  body.set("file", audio);
  body.set("language", "cs");
  body.set("response_format", "json");
  let response;
  try {
    response = await fetch(whisperUrl, { method: "POST", body });
  } catch {
    throw new HTTPException(503, {
      message: "Přepis řeči není dostupný. Napište text ručně.",
    });
  }
  const json = jsonParse(await response.text().catch(() => ""));
  const answer = WhisperAnswerSchema.safeParse(
    json.ok ? json.value : undefined,
  );
  if (!response.ok || !answer.success) {
    throw new HTTPException(502, {
      message: "Přepis řeči selhal. Napište text ručně.",
    });
  }
  // Silence is "": whisper-server's voice detection (--vad) skips it, which
  // keeps Whisper from making up text such as subtitle credits.
  return answer.data.text.trim();
}

import { err, ok, type Result } from "../../shared/std.ts";
import type { Engine, Take } from "./dictation.ts";

// Chrome's Web Speech API: Chrome streams the audio to Google's servers and
// gets the words back while the user speaks. Needs internet.

/** The members used of Chrome's SpeechRecognition (TypeScript's lib.dom lacks it). */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onaudiostart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
declare global {
  interface Window {
    /** Chrome's prefixed SpeechRecognition constructor. */
    webkitSpeechRecognition?: new () => Recognition;
  }
}
/** One segment: final, or still changing; its best alternative first. */
interface RecognitionResult extends ArrayLike<{ transcript: string }> {
  isFinal: boolean;
}

const BLOCKED =
  "Mikrofon je na této stránce zakázaný. Povolte ho ikonou vedle adresy stránky.";
/** Czech messages for the recognition's error codes. */
const ERRORS = new Map([
  ["not-allowed", BLOCKED],
  ["service-not-allowed", BLOCKED],
  ["audio-capture", "Mikrofon nebyl nalezen. Připojte ho a zkuste to znovu."],
  [
    "network",
    "Rozpoznávání Google není dostupné. Zkuste Whisper nebo napište text ručně.",
  ],
]);

/** The segments' best alternatives, joined by spaces. */
function words(results: RecognitionResult[]): string {
  return results
    .map((result) => result[0]?.transcript.trim() ?? "")
    .filter((text) => text !== "")
    .join(" ");
}

export const google = {
  label: "Google",
  async start(
    onPartial: (text: string) => void,
  ): Promise<Result<Take, string>> {
    const { webkitSpeechRecognition } = window;
    if (webkitSpeechRecognition === undefined) {
      return err("Tento prohlížeč neumí rozpoznávání řeči Google.");
    }
    const recognition = new webkitSpeechRecognition();
    recognition.lang = "cs-CZ";
    recognition.continuous = true;
    recognition.interimResults = true;

    // The final text so far, and the error that ended the session; silence
    // ("no-speech") just ends it. Chrome may end a session by itself.
    let text = "";
    let error: string | undefined;
    const ended = new Promise<void>((resolve) => {
      recognition.onend = () => resolve();
    });
    recognition.onresult = (event) => {
      const results = Array.from(event.results);
      text = words(results.filter((result) => result.isFinal));
      onPartial(words(results));
    };

    // Started once the microphone is open (after Chrome's prompt), or failed.
    await new Promise<void>((resolve) => {
      recognition.onaudiostart = () => resolve();
      recognition.onerror = (event) => {
        if (event.error !== "no-speech") {
          error ??= ERRORS.get(event.error) ?? "Rozpoznávání řeči selhalo.";
        }
        resolve();
      };
      void ended.then(resolve);
      recognition.start();
    });
    if (error !== undefined) {
      return err(error);
    }

    return ok({
      async stop() {
        // Chrome delivers the pending final segments before "end".
        recognition.stop();
        await ended;
        return error === undefined ? ok(text) : err(error);
      },
      cancel() {
        recognition.abort();
      },
    });
  },
} satisfies Engine;

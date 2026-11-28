import { err, ok, type Result } from "../../shared/std.ts";
import type { Engine, Listener, Take } from "./dictation.ts";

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

/** A segment's best alternative. */
function transcript(result: RecognitionResult): string {
  return result[0]?.transcript.trim() ?? "";
}

export const google = {
  label: "Google",
  async start(listener: Listener): Promise<Result<Take, string>> {
    const { webkitSpeechRecognition } = window;
    if (webkitSpeechRecognition === undefined) {
      return err("Tento prohlížeč neumí rozpoznávání řeči Google.");
    }
    const recognition = new webkitSpeechRecognition();
    recognition.lang = "cs-CZ";
    recognition.continuous = true;
    recognition.interimResults = true;

    // Chrome ends a session by itself (after silence, or after a while); it
    // is started again, until stop(), cancel() or an error ends the take.
    // Each session lists its segments from 0; the final ones go out once.
    let finals = 0;
    let ending = false;
    const ended = Promise.withResolvers<undefined>();
    recognition.onresult = (event) => {
      const results = Array.from(event.results).slice(finals);
      for (const result of results) {
        if (!result.isFinal) {
          break;
        }
        finals += 1;
        if (transcript(result) !== "") {
          listener.text(transcript(result));
        }
      }
      listener.partial(
        results
          .filter((result) => !result.isFinal)
          .map(transcript)
          .filter((text) => text !== "")
          .join(" "),
      );
    };
    recognition.onend = () => {
      if (ending) {
        ended.resolve(undefined);
        return;
      }
      finals = 0;
      recognition.start();
    };

    const take = {
      async stop() {
        // Chrome delivers the pending final segments before "end".
        ending = true;
        recognition.stop();
        await ended.promise;
      },
      cancel() {
        ending = true;
        recognition.abort();
      },
    };

    // Started once the microphone is open (after Chrome's prompt); an error
    // before that fails the start, one after it the take. Silence
    // ("no-speech") only ends the session.
    const started = Promise.withResolvers<Result<Take, string>>();
    let listening = false;
    recognition.onaudiostart = () => {
      listening = true;
      started.resolve(ok(take));
    };
    recognition.onerror = (event) => {
      if (event.error === "no-speech" || ending) {
        return;
      }
      ending = true;
      const error = ERRORS.get(event.error) ?? "Rozpoznávání řeči selhalo.";
      if (listening) {
        listener.failed(error);
      } else {
        started.resolve(err(error));
      }
    };
    recognition.start();
    return started.promise;
  },
} satisfies Engine;

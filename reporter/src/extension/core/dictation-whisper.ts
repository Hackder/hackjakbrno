import { err, ok, type Result } from "../../shared/std.ts";
import type { Engine, Take } from "./dictation.ts";
import { transcribe } from "./transport.ts";

// Records in the page; our server has whisper.cpp write it down on "Hotovo".

const BLOCKED =
  "Mikrofon je na této stránce zakázaný. Povolte ho ikonou vedle adresy stránky.";
/** Czech messages for getUserMedia's errors, by DOMException name. */
const MICROPHONE_ERRORS = new Map([
  ["NotAllowedError", BLOCKED],
  ["SecurityError", BLOCKED],
  ["NotFoundError", "Mikrofon nebyl nalezen. Připojte ho a zkuste to znovu."],
  ["NotReadableError", "Mikrofon používá jiná aplikace."],
]);

export const whisper = {
  label: "Whisper",
  async start(): Promise<Result<Take, string>> {
    // Open the microphone; pages without a secure context have none.
    if (!window.isSecureContext) {
      return err(BLOCKED);
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      return err(
        MICROPHONE_ERRORS.get(name) ?? "Nahrávání se nepodařilo spustit.",
      );
    }

    // Record until stop() or cancel().
    const recorder = new MediaRecorder(stream, {
      mimeType: "audio/webm;codecs=opus",
    });
    const chunks: Blob[] = [];
    recorder.addEventListener("dataavailable", (event) =>
      chunks.push(event.data),
    );
    const stopped = new Promise((resolve) => {
      recorder.addEventListener("stop", resolve);
    });
    function release() {
      recorder.stop();
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
    recorder.start();

    return ok({
      async stop() {
        release();
        await stopped;
        const result = await transcribe(
          new Blob(chunks, { type: recorder.mimeType }),
        );
        return result.ok ? ok(result.text) : err(result.message);
      },
      cancel: release,
    });
  },
} satisfies Engine;

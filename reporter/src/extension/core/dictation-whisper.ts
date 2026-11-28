import { err, ok, type Result } from "../../shared/std.ts";
import type { Engine, Listener, Take } from "./dictation.ts";
import { transcribe } from "./transport.ts";

// Records in the page and has our server's whisper.cpp write it down in
// parts while the user keeps talking: a part ends at a pause in speech, so
// no word is split, or at a length limit. Each part is its own recording
// (a webm decodes only from its start); the next one starts before the
// previous stops, so no speech falls between them.

const BLOCKED =
  "Mikrofon je na této stránce zakázaný. Povolte ho ikonou vedle adresy stránky.";
/** Czech messages for getUserMedia's errors, by DOMException name. */
const MICROPHONE_ERRORS = new Map([
  ["NotAllowedError", BLOCKED],
  ["SecurityError", BLOCKED],
  ["NotFoundError", "Mikrofon nebyl nalezen. Připojte ho a zkuste to znovu."],
  ["NotReadableError", "Mikrofon používá jiná aplikace."],
]);

/** Microphone level (RMS of the samples) above which it counts as speech. */
const SPEECH_LEVEL = 0.01;
/** A part ends at this much quiet after speech, once it is long enough. */
const PAUSE_MS = 600;
const MIN_PART_MS = 3000;
/** Without a pause, a part ends here (whisper.cpp reads 30 s windows). */
const MAX_PART_MS = 20_000;

interface Part {
  recorder: MediaRecorder;
  /** The part's audio, once its recorder stopped. */
  audio: Promise<Blob>;
}

export const whisper = {
  label: "Whisper",
  async start(listener: Listener): Promise<Result<Take, string>> {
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

    // Parts are transcribed one after another, so their text keeps its order.
    let queue = Promise.resolve();
    /** After cancel() or a failure: no more text. */
    let dropped = false;
    function record(): Part {
      const recorder = new MediaRecorder(stream, {
        mimeType: "audio/webm;codecs=opus",
      });
      const chunks: Blob[] = [];
      recorder.addEventListener("dataavailable", (event) =>
        chunks.push(event.data),
      );
      const audio = new Promise<Blob>((resolve) => {
        recorder.addEventListener("stop", () =>
          resolve(new Blob(chunks, { type: recorder.mimeType })),
        );
      });
      recorder.start();
      return { recorder, audio };
    }
    function send(part: Part) {
      queue = queue.then(async () => {
        const result = await transcribe(await part.audio);
        if (dropped) {
          return;
        }
        if (!result.ok) {
          dropped = true;
          close();
          listener.failed(result.message);
        } else if (result.text !== "") {
          listener.text(result.text);
        }
      });
    }

    // Watch the level for pauses; cut a part at one, or at the limit.
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let part = record();
    let partStart = performance.now();
    let quietSince = partStart;
    let heard = false;
    const meter = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const level = Math.sqrt(
        samples.reduce((sum, sample) => sum + sample * sample, 0) /
          samples.length,
      );
      const now = performance.now();
      if (level > SPEECH_LEVEL) {
        heard = true;
        quietSince = now;
      }
      const length = now - partStart;
      const paused =
        heard && now - quietSince >= PAUSE_MS && length >= MIN_PART_MS;
      if (paused || length >= MAX_PART_MS) {
        const previous = part;
        part = record();
        previous.recorder.stop();
        send(previous);
        partStart = now;
        quietSince = now;
        heard = false;
      }
    }, 100);

    // Stops recording and frees the microphone.
    let closed = false;
    function close() {
      if (closed) {
        return;
      }
      closed = true;
      clearInterval(meter);
      part.recorder.stop();
      for (const track of stream.getTracks()) {
        track.stop();
      }
      void context.close();
    }

    return ok({
      async stop() {
        // The last part goes out like the others, then the queue drains.
        const last = part;
        close();
        send(last);
        await queue;
      },
      cancel() {
        dropped = true;
        close();
      },
    });
  },
} satisfies Engine;

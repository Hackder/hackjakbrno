import { z } from "zod/v4";

import type { Result } from "../../shared/std.ts";
import { google } from "./dictation-google.ts";
import { whisper } from "./dictation-whisper.ts";

// The speech-to-text engines behind the report form's switch. To drop one,
// delete its file and its name here.

/** What a dictation tells the form while it runs. */
export interface Listener {
  /** Recognised text, in order, as soon as it is final. */
  text(text: string): void;
  /** The words not final yet ("" for none); only Google has them. */
  partial(text: string): void;
  /** It broke off with a Czech error; the microphone is already released. */
  failed(error: string): void;
}

/** One dictation in progress; it runs until stop() or cancel(). */
export interface Take {
  /** Ends it; resolves once the last text went to the listener. */
  stop(): Promise<void>;
  /** Ends it and drops what is not recognised yet. */
  cancel(): void;
}

export interface Engine {
  /** The switch's label. */
  label: string;
  /** Opens the microphone (Chrome's prompt) and starts recognising. */
  start(listener: Listener): Promise<Result<Take, string>>;
}

export const EngineNameSchema = z.enum(["whisper", "google"]);
export type EngineName = z.infer<typeof EngineNameSchema>;

export const ENGINES = { whisper, google } satisfies Record<EngineName, Engine>;

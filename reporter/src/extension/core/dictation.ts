import { z } from "zod/v4";

import type { Result } from "../../shared/std.ts";
import { google } from "./dictation-google.ts";
import { whisper } from "./dictation-whisper.ts";

// The speech-to-text engines behind the report form's switch. To drop one,
// delete its file and its name here.

/** One dictation in progress. */
export interface Take {
  /** Ends it; the recognised text ("" for silence) or a Czech error. */
  stop(): Promise<Result<string, string>>;
  /** Ends it and drops the result. */
  cancel(): void;
}

export interface Engine {
  /** The switch's label. */
  label: string;
  /** Opens the microphone; `onPartial` gets the live text so far (only Google calls it). */
  start(onPartial: (text: string) => void): Promise<Result<Take, string>>;
}

export const EngineNameSchema = z.enum(["whisper", "google"]);
export type EngineName = z.infer<typeof EngineNameSchema>;

export const ENGINES = { whisper, google } satisfies Record<EngineName, Engine>;

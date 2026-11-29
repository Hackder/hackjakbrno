import { readFileSync } from "node:fs";

// The model prompts' defaults: one file each in reporter/prompts/, read once
// at start (a missing file stops the server). Settings store a prompt only
// when it differs from the file (./settings.ts).

function load(name: string): string {
  return readFileSync(
    new URL(`../../prompts/${name}.md`, import.meta.url),
    "utf8",
  ).trim();
}

export const PRIORITY_PROMPT = load("priority");
export const PRIORITY_DECISION_PROMPT = load("priority-decision");
export const TITLE_PROMPT = load("title");
export const HINT_PROMPT = load("hint");

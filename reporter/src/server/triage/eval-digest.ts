import { readFile, readdir } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { z } from "zod/v4";
import { ReportInputSchema } from "../../shared/report.ts";
import { jsonParse } from "../../shared/std.ts";
import { digest, digestText } from "./digest.ts";

// The digest's check without a model:
//
//   pnpm eval:digest            every baseline report: misses and a summary
//   pnpm eval:digest <scenario> that scenario's digest text
//
// For each recorded scenario (seed/baseline), the strings quoted in its
// problem's `expect` (seed/scenarios.json) must appear in the digest text,
// and the text must fit the budget. A problem without steps, or a
// recording without any (the user reports without reproducing), is listed
// apart: there is nothing to see.

const BUDGET = 1200;
const SEED = new URL("../../../seed/", import.meta.url);

const ScenariosSchema = z.object({
  problems: z.record(
    z.string(),
    z.object({ steps: z.array(z.string()), expect: z.string() }),
  ),
  scenarios: z.array(z.object({ id: z.string(), problem: z.string() })),
});
const BaselineSchema = z.object({ report: ReportInputSchema });

function parse<T>(text: string, schema: z.ZodType<T>): T {
  const json = jsonParse(text);
  if (!json.ok) {
    throw json.error;
  }
  return schema.parse(json.value);
}

const { problems, scenarios } = parse(
  await readFile(new URL("scenarios.json", SEED), "utf8"),
  ScenariosSchema,
);
const only = process.argv[2];
const files = (await readdir(new URL("baseline/", SEED))).filter((f) =>
  f.endsWith(".json.gz"),
);
let passed = 0;
let checked = 0;
const unreproduced: string[] = [];
const sizes: number[] = [];
for (const file of files.toSorted()) {
  const id = file.replace(".json.gz", "");
  if (only !== undefined && id !== only) {
    continue;
  }
  const gz = await readFile(new URL(`baseline/${file}`, SEED));
  const { report } = parse(
    (await promisify(gunzip)(gz)).toString(),
    BaselineSchema,
  );
  const result = digest(report);
  const text = digestText(result);
  const problemId = scenarios.find((s) => s.id === id)?.problem ?? "";
  const problem = problems[problemId];
  if (only !== undefined) {
    console.log(`${id} (${problemId}), ${String(text.length)} znaků\n`);
    console.log(text);
    continue;
  }
  sizes.push(text.length);
  if (problem === undefined || problem.steps.length === 0) {
    unreproduced.push(`${id} (${problemId}, bez kroků v zadání)`);
    continue;
  }
  if (result.steps.length === 0) {
    unreproduced.push(`${id} (${problemId}, záznam bez kroků)`);
    continue;
  }
  // "ORA-00060 …": the quote's ellipsis stands for text that varies.
  const quoted = [...problem.expect.matchAll(/"([^"]+)"/g)].map((m) =>
    (m[1] ?? "").replace(/\s*…$/, ""),
  );
  const missing = quoted.filter((q) => !text.includes(q));
  const tooLong = text.length > BUDGET;
  checked++;
  if (missing.length === 0 && !tooLong) {
    passed++;
    continue;
  }
  const reasons = [
    ...missing.map((q) => `chybí „${q}“`),
    ...(tooLong ? [`${String(text.length)} znaků`] : []),
  ];
  console.log(`MISS ${id} (${problemId}): ${reasons.join(", ")}`);
}
if (only === undefined) {
  const sorted = sizes.toSorted((a, b) => a - b);
  console.log(
    `\n${String(passed)}/${String(checked)} scénářů prošlo\nBez reprodukce (${String(unreproduced.length)}): ${unreproduced.join(", ")}`,
  );
  console.log(
    `Velikost: medián ${String(sorted[Math.floor(sorted.length / 2)] ?? 0)}, max ${String(sorted.at(-1) ?? 0)} znaků`,
  );
}

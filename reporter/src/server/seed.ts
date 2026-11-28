import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { z } from "zod/v4";
import {
  type ReportInput,
  ReportInputSchema,
  RrwebEventSchema,
} from "../shared/report.ts";
import { jsonParse } from "../shared/std.ts";
import { closeDb } from "./db.ts";
import {
  type Report,
  listAttachments,
  listReports,
  readAttachment,
  readReportEventsGzip,
  saveReport,
  whenIdle,
} from "./state.ts";

// Demo data. The browser runs of seed/scenarios.json (seed/RUNNER.md) send
// real reports; `pnpm seed:export` saves each one, matched to its scenario
// by its text, as the extension sent it (seed/baseline/<scenario>.json.gz);
// `pnpm seed` feeds them into an empty database through `saveReport`, as
// the scenario's person and spread over the past weeks by its daysAgo and
// time, so triage, ALVAO and IRIS process them like any report.

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const SCENARIOS = new URL("../../seed/scenarios.json", import.meta.url);
const BASELINE = new URL("../../seed/baseline/", import.meta.url);
const TIME_ZONE = "Europe/Prague";

const ScenariosSchema = z.object({
  nisVersion: z.string(),
  personas: z.record(
    z.string(),
    z.object({
      name: z.string(),
      login: z.string(),
      role: z.string(),
      department: z.string(),
      workstation: z.string(),
      /** The persona's account in the NIS (the ALVAO requester). */
      nisUser: z.string(),
      nisDepartment: z.string(),
    }),
  ),
  scenarios: z.array(
    z.object({
      id: z.string(),
      persona: z.string(),
      daysAgo: z.number().int().min(0),
      time: z.string().regex(/^\d\d:\d\d$/),
      text: z.string(),
    }),
  ),
});

/** One exported report: what the extension sent, and when the server got it. */
const BaselineSchema = z.object({
  scenario: z.string(),
  recordedAtMs: z.number(),
  report: ReportInputSchema,
});
type Baseline = z.infer<typeof BaselineSchema>;

function readJson<T>(bytes: Buffer, schema: z.ZodType<T>, what: string): T {
  const json = jsonParse(bytes.toString());
  assert(json.ok, `${what} is JSON: ${json.ok ? "" : json.error.message}`);
  return schema.parse(json.value);
}

/** The text a scenario and its report share: the runner may vary spaces. */
function normalised(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * A stored report in the contract's shape, the replay and the images read
 * only through state.ts's readers, wherever those keep the bytes.
 */
async function reportInput(report: Report): Promise<ReportInput> {
  const eventsGzip = await readReportEventsGzip(report.id);
  assert(eventsGzip !== null, "a listed report has its events");
  const events = readJson(
    await gunzipAsync(eventsGzip),
    z.array(RrwebEventSchema),
    `Report ${String(report.id)}'s events`,
  );
  const attachments = await Promise.all(
    (await listAttachments(report.id)).map(async ({ id, name, type }) => {
      const attachment = await readAttachment(report.id, id);
      assert(attachment !== null, "a listed attachment has its data");
      return { name, type, dataBase64: attachment.data.toString("base64") };
    }),
  );
  const { message, pageUrl, pageTitle, userAgent } = report;
  return { message, pageUrl, pageTitle, userAgent, events, attachments };
}

/** Writes a baseline file per scenario that has a report; a later run wins. */
async function exportBaseline(): Promise<void> {
  const { scenarios } = readJson(
    await readFile(SCENARIOS),
    ScenariosSchema,
    "scenarios.json",
  );
  const scenarioOf = new Map(scenarios.map((s) => [normalised(s.text), s.id]));
  const { reports } = await listReports({
    since: null,
    onlyErrors: false,
    offset: 0,
    limit: Number.MAX_SAFE_INTEGER,
  });
  await mkdir(BASELINE, { recursive: true });
  const sizes = new Map<string, number>();
  for (const report of reports.toReversed()) {
    const scenario = scenarioOf.get(normalised(report.message));
    if (scenario === undefined) {
      console.log(`Report ${String(report.id)}: no scenario has its text`);
      continue;
    }
    const baseline = {
      scenario,
      recordedAtMs: report.createdAt.epochMilliseconds,
      report: await reportInput(report),
    } satisfies Baseline;
    const file = await gzipAsync(JSON.stringify(baseline));
    await writeFile(new URL(`${scenario}.json.gz`, BASELINE), file);
    sizes.set(scenario, file.length);
  }
  const total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  const missing = scenarios.filter((s) => !sizes.has(s.id)).map((s) => s.id);
  console.log(
    `Wrote ${String(sizes.size)} baseline files, ${(total / 1024).toFixed(0)} KB`,
  );
  console.log(
    `Scenarios without a report: ${missing.length === 0 ? "none" : missing.join(" ")}`,
  );
}

/** Saves every baseline report into an empty database, oldest first. */
async function seed(): Promise<void> {
  const existing = await listReports({
    since: null,
    onlyErrors: false,
    offset: 0,
    limit: 1,
  });
  if (existing.total > 0) {
    throw new Error(
      `The database has ${String(existing.total)} reports; seed an empty one.`,
    );
  }
  const { nisVersion, personas, scenarios } = readJson(
    await readFile(SCENARIOS),
    ScenariosSchema,
    "scenarios.json",
  );
  const files = (await readdir(BASELINE)).filter((f) => f.endsWith(".json.gz"));
  const baselines = await Promise.all(
    files.map(async (file) =>
      readJson(
        await gunzipAsync(await readFile(new URL(file, BASELINE))),
        BaselineSchema,
        file,
      ),
    ),
  );

  // When each was sent: its scenario's day and time, counted back from today.
  const today = Temporal.Now.plainDateISO(TIME_ZONE);
  const planned = baselines.map((baseline) => {
    const scenario = scenarios.find((s) => s.id === baseline.scenario);
    const persona = personas[scenario?.persona ?? ""];
    if (scenario === undefined || persona === undefined) {
      throw new Error(
        `${baseline.scenario}: no such scenario or persona in scenarios.json`,
      );
    }
    const sentAtMs = today
      .subtract({ days: scenario.daysAgo })
      .toZonedDateTime({
        timeZone: TIME_ZONE,
        plainTime: Temporal.PlainTime.from(scenario.time),
      }).epochMilliseconds;
    const { nisUser, nisDepartment, ...person } = persona;
    return {
      baseline,
      report: { ...baseline.report, nisUser, nisDepartment },
      identity: { ...person, nisVersion },
      sentAtMs,
    };
  });

  // Oldest first, so ids grow with time as in real use; the replay moves
  // with its report.
  for (const { baseline, report, identity, sentAtMs } of planned.toSorted(
    (a, b) => a.sentAtMs - b.sentAtMs,
  )) {
    const shift = sentAtMs - baseline.recordedAtMs;
    const events = report.events.map((event) => ({
      ...event,
      timestamp: event.timestamp + shift,
    }));
    await saveReport({ ...report, events }, identity, sentAtMs);
  }
  console.log(
    `Seeded ${String(planned.length)} reports; waiting for triage, ALVAO and IRIS`,
  );
  await whenIdle();
}

// The package scripts pass the command: `seed:export` and `seed`.
switch (z.enum(["export", "import"]).parse(process.argv[2])) {
  case "export": {
    await exportBaseline();
    break;
  }
  case "import": {
    await seed();
    break;
  }
}
closeDb();

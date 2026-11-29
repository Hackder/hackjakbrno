import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { config } from "./config.ts";
import { summarize } from "./status.ts";

// The morning report: <first run dir>/summary.md and report.html (a
// plain local page) with the run's numbers and its findings by signature.
//
//   node src/report.ts <run-dir>...

/** What this stack cannot show, whatever the numbers say. */
const LIMITS = [
  "No InterSystems IRIS on this stack: nothing here says how good the hint is with IRIS search, or anything about „podobná hlášení“.",
  ...(config.jev.key === ""
    ? [
        "Priority comes from the LLM (3 variants), not the decision model (System One / Jev).",
      ]
    : []),
  "Scene 2 is text only (no patient, no attachment) by Juraj's decision.",
];

export function writeReport(runDirs: string[]): string {
  const s = summarize(runDirs);
  const tables: { title: string; head: string[]; rows: string[][] }[] = [
    {
      title: "Episodes",
      head: ["", ""],
      rows: [
        ["Uptime", s.uptime],
        ...Object.entries(s.kinds).map(([kind, list]) => [
          `Kind ${kind}`,
          String(list.length),
        ]),
        ["With Nastavení", String(s.settingsEpisodes)],
        ["Odd clicks", String(s.oddClicks)],
        ["DeepSeek calls used", String(s.deepseekCalls)],
        [
          `Chemo hint ms (stage limit ${String(config.stage.hintMs)})`,
          s.hintSpeed,
        ],
        [
          `Odeslat to ALVAO number ms (stage limit ${String(config.stage.ticketMs)})`,
          s.ticketSpeed,
        ],
        ["Recording bytes", s.recordingBytes],
      ],
    },
    {
      title: "Per model",
      head: [
        "Model",
        "Episodes",
        "Scene 1 hint names OK (uložit)",
        "Scene 2 no false fix",
        "ALVAO number",
        "Hint ms",
        "Send ms",
      ],
      rows: s.perModel.map((m) => [
        m.model,
        String(m.episodes),
        m.hint1,
        m.noFalseFix,
        m.alvaoNumber,
        m.hintMs,
        m.sendMs,
      ]),
    },
    {
      title: "Probe: delay before opening the window",
      head: ["Delay", "Hint names OK (uložit)", "Recording has the 422"],
      rows: s.probes.map((p) => [p.bucket, p.hint, p.has422]),
    },
    {
      title: "Checks",
      head: ["Check", "Passed"],
      rows: s.checks.map((check) => [check.name, check.rate]),
    },
    {
      title: "Findings by signature",
      head: [
        "Count",
        "Signature",
        "First seed",
        "Screenshot / trace",
        "Replay",
      ],
      rows: s.signatures.map(({ signature, count, first }) => [
        String(count),
        signature,
        `${String(first.seed)} (${first.model}, episode ${String(first.episode)})`,
        `${first.screenshot}\n${first.trace}`,
        `node nightly/src/run.ts --replay ${String(first.seed)} --model ${first.model} --headed`,
      ]),
    },
  ];

  function cell(text: string) {
    return text.replaceAll("|", "\\|").replaceAll("\n", "<br>");
  }
  const markdown = [
    `# Nightly demo rehearsal: ${runDirs.join(", ")}`,
    "",
    ...tables.flatMap(({ title, head, rows }) => [
      `## ${title}`,
      "",
      `| ${head.join(" | ")} |`,
      `| ${head.map(() => "---").join(" | ")} |`,
      ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
      "",
    ]),
    "## What this run cannot show",
    "",
    ...LIMITS.map((limit) => `- ${limit}`),
    "",
  ].join("\n");

  function escape(text: string) {
    return text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\n", "<br>");
  }
  const html = `<!doctype html>
<html lang="cs"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nightly rehearsal</title>
<style>
:root { color-scheme: light dark; --fg: #1d1d1f; --bg: #fff; --line: #d0d0d5; --dim: #f3f3f5; }
@media (prefers-color-scheme: dark) { :root { --fg: #e8e8ea; --bg: #18181b; --line: #3a3a40; --dim: #222227; } }
body { font: 14px/1.45 system-ui, sans-serif; color: var(--fg); background: var(--bg); margin: 0 auto; padding: 16px; max-width: 1200px; }
table { border-collapse: collapse; width: 100%; margin-bottom: 24px; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--line); padding: 4px 8px; text-align: left; vertical-align: top; }
th { background: var(--dim); }
td { word-break: break-word; }
</style></head><body>
<h1>Nightly demo rehearsal</h1>
<p>${escape(runDirs.join(", "))}</p>
${tables
  .map(
    ({ title, head, rows }) =>
      `<h2>${escape(title)}</h2><table><tr>${head.map((h) => `<th>${escape(h)}</th>`).join("")}</tr>${rows
        .map(
          (row) =>
            `<tr>${row.map((value) => `<td>${escape(value)}</td>`).join("")}</tr>`,
        )
        .join("")}</table>`,
  )
  .join("\n")}
<h2>What this run cannot show</h2>
<ul>${LIMITS.map((limit) => `<li>${escape(limit)}</li>`).join("")}</ul>
</body></html>
`;
  const [first] = runDirs;
  if (first === undefined) {
    throw new Error("usage: node src/report.ts <run-dir>...");
  }
  writeFileSync(join(first, "summary.md"), markdown);
  writeFileSync(join(first, "report.html"), html);
  return join(first, "summary.md");
}

if (import.meta.main) {
  console.log(writeReport(process.argv.slice(2).map((dir) => resolve(dir))));
}

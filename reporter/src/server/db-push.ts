import { spawnSync } from "node:child_process";

// `pnpm db:push`: drizzle-kit push without --force and without a terminal,
// so it applies safe changes and never deletes data. When a change would
// lose data (drop or empty a table, drop a column) or needs an answer (a
// rename), drizzle-kit asks, fails for lack of a terminal and still exits
// 0; so success is only its own success line. See AGENTS.md (Database).

const push = spawnSync(
  process.execPath,
  ["--env-file-if-exists=.env", "node_modules/drizzle-kit/bin.cjs", "push"],
  { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
);
process.stdout.write(push.stdout);
process.stderr.write(push.stderr);
if (
  push.status !== 0 ||
  !/Changes applied|No changes detected/.test(push.stdout)
) {
  console.error(
    "\ndb:push failed: the schema was not pushed (a change that would lose " +
      "data or needs an answer, or the error above). See reporter/AGENTS.md " +
      "(Database).",
  );
  process.exit(1);
}

// Turns logs/<participant>.jsonl files into one CSV row per task phase, with
// the study measures (paper, Section 4.6): checks passed, time used, when each
// seeded bug was fixed and whether that was within the time limit (the app
// shows the limit but does not stop the participant), detector fires (shown, silent, or skipped because the student had already asked), hints,
// guardrail rewrites, and the NASA-TLX scores for the block.
//
//   npm run summary                 -> every log in logs/
//   npm run summary -- P01 P02      -> only these participants (log file names)
//
// Output: logs/summary.csv (and a short table on screen).
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BUGS = ["KeyError", "IndexError", "TypeError"];
const dir = join(process.cwd(), "logs");
const wanted = process.argv.slice(2);
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".jsonl"))
  .filter((f) => wanted.length === 0 || wanted.includes(f.replace(/\.jsonl$/, "")));

/** Seconds from the phase start until a bug's check passed and stayed passing; "" if it never did. */
function fixedAt(observations, bug, phaseStart) {
  let since = null;
  for (const o of observations) {
    const c = o.checks.find((x) => x.bug === bug);
    if (!c) continue;
    if (!c.passed) since = null;
    else if (since === null) since = o.t;
  }
  return since === null ? "" : Math.round((since - phaseStart) / 1000);
}

const rows = [];
for (const file of files) {
  const all = [];
  let skipped = 0;
  for (const line of readFileSync(join(dir, file), "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      all.push(JSON.parse(line));
    } catch {
      skipped += 1; // e.g. a line cut off by a crash mid-write
    }
  }
  if (skipped) console.warn(`${file}: skipped ${skipped} damaged line(s)`);
  // The last session_start begins the session being analysed; earlier ones are restarts under the same ID.
  const starts = all.filter((e) => e.type === "session_start").length;
  const lastStart = all.map((e) => e.type).lastIndexOf("session_start");
  if (lastStart < 0) {
    console.warn(`${file}: no session_start, skipped`);
    continue;
  }
  if (starts > 1) console.warn(`${file}: ${starts} sessions under this ID; summarizing the last one`);
  const evs = all.slice(lastStart);
  const start = evs[0];
  const taskIds = [...new Set(evs.filter((e) => e.type === "phase_start").map((e) => e.taskId))];
  for (const taskId of taskIds) {
    const ph = evs.filter((e) => e.taskId === taskId);
    const ps = ph.find((e) => e.type === "phase_start"); // the first one; a resumed task keeps its original start
    const pe = ph.findLast((e) => e.type === "phase_end");
    const runs = ph.filter((e) => e.type === "run");
    // Every check result in order: each run, then the final check run when Finish was pressed,
    // timed at the moment Finish was pressed (time_used_s), not when that last run ended.
    const finishedAt = typeof pe?.timeUsedSec === "number" ? ps.t + pe.timeUsedSec * 1000 : pe?.t;
    const observations = [
      ...runs.filter((r) => Array.isArray(r.checks)).map((r) => ({ t: r.t, checks: r.checks })),
      ...(pe && Array.isArray(pe.finalChecks) ? [{ t: finishedAt, checks: pe.finalChecks }] : []),
    ];
    const fixed = Object.fromEntries(BUGS.map((b) => [b, fixedAt(observations, b, ps.t)]));
    const inTime = (b) => (fixed[b] === "" ? "no" : fixed[b] <= ps.timeLimitSec ? "yes" : "no");
    const tlx = evs.find((e) => e.type === "nasa_tlx" && e.taskId === taskId.replace("-transfer", ""))?.scores ?? {};
    const hints = ph.filter((e) => e.type === "hint_shown");
    const isTask = ps.phase === "task";
    const shownFires = ph.filter((e) => e.type === "detector_fired" && !e.silent && !e.skipped);
    // Each cancellation names the key of the deferred fire it cancels.
    const cancelled = ph.filter((e) => e.type === "proactive_cancelled").length;
    rows.push({
      participant: start.pid,
      sequence: start.sequence,
      block: ps.block,
      condition: ps.condition,
      task: taskId,
      phase: ps.phase,
      completed: pe ? "yes" : "no",
      checks_passed: pe?.finalChecksPassed ?? "",
      checks_total: pe?.checksTotal ?? "",
      time_used_s: pe?.timeUsedSec ?? "",
      time_limit_s: ps.timeLimitSec,
      runs: runs.length,
      ...Object.fromEntries(BUGS.map((b) => [`${b.toLowerCase()}_fixed_s`, fixed[b]])),
      ...Object.fromEntries(BUGS.map((b) => [`${b.toLowerCase()}_fixed_in_time`, inTime(b)])),
      bugs_fixed_in_time: BUGS.filter((b) => inTime(b) === "yes").length,
      final_error: pe?.finalError ?? "",
      detector_fires_shown: shownFires.length - cancelled,
      // Deferred behind another proactive note, then cancelled (error fixed, condition switched, student asked, or Finish).
      detector_fires_cancelled: cancelled,
      detector_fires_silent: ph.filter((e) => e.type === "detector_fired" && e.silent).length,
      // Proactive condition only: the student had already asked the tutor about that error.
      detector_fires_skipped: ph.filter((e) => e.type === "detector_fired" && !e.silent && e.skipped).length,
      hints_proactive: hints.filter((e) => e.trigger === "proactive").length,
      hints_help: hints.filter((e) => e.trigger === "help").length,
      hints_reply: hints.filter((e) => e.trigger === "reply").length,
      hints_offline_fallback: hints.filter((e) => e.source === "offline").length,
      hint_errors: ph.filter((e) => e.type === "hint_error").length,
      guardrail_rewrites: hints.reduce((n, e) => n + (e.guardrailRejections ?? 0), 0),
      fix_check_rejections: hints.reduce((n, e) => n + (e.judgeRejections ?? 0), 0),
      dismissals: ph.filter((e) => e.type === "hint_dismissed").length,
      condition_overridden: ph.some((e) => e.type === "condition_override") ? "yes" : "no",
      resumed: ph.some((e) => e.type === "phase_start" && e.resumed) ? "yes" : "no",
      tlx_mental: isTask ? tlx.mental ?? "" : "",
      tlx_physical: isTask ? tlx.physical ?? "" : "",
      tlx_temporal: isTask ? tlx.temporal ?? "" : "",
      tlx_performance: isTask ? tlx.performance ?? "" : "",
      tlx_effort: isTask ? tlx.effort ?? "" : "",
      tlx_frustration: isTask ? tlx.frustration ?? "" : "",
    });
  }
}

if (rows.length === 0) {
  console.log("No sessions found in logs/.");
  process.exit(0);
}

// Standard CSV: numbers as they are; text quoted when needed, with quotes doubled.
// A leading = + - @ is prefixed with ' so spreadsheets don't treat an ID as a formula.
function cell(v) {
  if (typeof v === "number") return String(v);
  let s = String(v ?? "");
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const cols = Object.keys(rows[0]);
const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
writeFileSync(join(dir, "summary.csv"), csv);
console.table(
  rows.map((r) => ({
    participant: r.participant,
    task: r.task,
    condition: r.condition,
    checks: `${r.checks_passed}/${r.checks_total}`,
    time_s: r.time_used_s,
    fixed_s: BUGS.map((b) => r[`${b.toLowerCase()}_fixed_s`] || "-").join(" / "),
    in_time: `${r.bugs_fixed_in_time}/3`,
    hints: r.hints_proactive + r.hints_help + r.hints_reply,
  })),
);
console.log(`Wrote ${rows.length} rows to logs/summary.csv (fixed_s order: ${BUGS.join(", ")})`);

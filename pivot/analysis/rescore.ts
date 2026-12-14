// Re-runs the code of every logged run in data/class-pilot/ against the task's
// checks, outside the app, and compares the result with the score that was
// logged during the session (paper, Section 4.7: "we re-ran the code of every
// logged run (334 runs) against the checks outside the app").
//
// It uses the same Python harness (src/lib/harness.py) and task checks
// (shared/tasks.ts) as the app, under Pyodide in Node.
//
// Run from the pivot/ folder:   npm run rescore
import { readFileSync, readdirSync } from "node:fs";
import { loadPyodide } from "pyodide";
import { TASKS } from "../shared/tasks.ts";

const dataDir = new URL("../data/class-pilot/", import.meta.url);
const harness = readFileSync(new URL("../src/lib/harness.py", import.meta.url), "utf8");

const py = await loadPyodide();
py.setStdout({ batched: () => {} });
py.setStderr({ batched: () => {} });
py.runPython(harness);
const pivotRun = py.globals.get("pivot_run");

let total = 0;
let matched = 0;
for (const file of readdirSync(dataDir).filter((f) => f.endsWith(".jsonl")).sort()) {
  const pid = file.replace(/\.jsonl$/, "");
  const runs = readFileSync(new URL(file, dataDir), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
    .filter((e) => e.type === "run");
  let ok = 0;
  for (const run of runs) {
    const task = TASKS[run.taskId];
    const result = JSON.parse(pivotRun(run.code, JSON.stringify(task.checks)));
    const passed = result.checks.filter((c: { passed: boolean }) => c.passed).length;
    if (passed === run.checksPassed) ok++;
    else console.log(`  ${pid} run ${run.runId} (${run.taskId}): logged ${run.checksPassed}, re-run ${passed}`);
  }
  console.log(`${pid}: ${ok} of ${runs.length} runs re-scored the same`);
  total += runs.length;
  matched += ok;
}
console.log(`\nAll participants: ${matched} of ${total} runs re-scored the same as logged.`);
process.exit(matched === total ? 0 : 1);

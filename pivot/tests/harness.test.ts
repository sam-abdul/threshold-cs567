// Runs the real Python harness under Pyodide in Node against every task.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadPyodide } from "pyodide";
import { TASKS } from "../shared/tasks.ts";

const harness = readFileSync(new URL("../src/lib/harness.py", import.meta.url), "utf8");
const pyP = loadPyodide().then((py) => { py.setStdout({ batched: () => {} }); py.runPython(harness); return py; });
async function run(code: string, checks: unknown[]) {
  const py = await pyP;
  return JSON.parse(py.globals.get("pivot_run")(code, JSON.stringify(checks)));
}

// Expected first error in each starter program and the fixed versions.
const FIRST: Record<string, [string, number]> = {
  A: ["KeyError", 8], B: ["KeyError", 8], "A-transfer": ["IndexError", 7], "B-transfer": ["IndexError", 7],
};

for (const [id, t] of Object.entries(TASKS)) {
  test(`${id}: starter code fails with the seeded first error, all checks fail`, async () => {
    const r = await run(t.starterCode, t.checks);
    assert.equal(r.error.type, FIRST[id][0]);
    assert.equal(r.error.line, FIRST[id][1]);
    assert.equal(r.checks.filter((c: any) => c.passed).length, 0);
  });
}

test("A: bugs surface in order (KeyError -> IndexError -> TypeError), fixed code passes", async () => {
  let code = TASKS.A.starterCode;
  code = code.replace("counts[item] = counts[item] + 1", "counts[item] = counts.get(item, 0) + 1");
  let r = await run(code, TASKS.A.checks);
  assert.equal(r.error.type, "IndexError"); assert.equal(r.error.line, 16);
  code = code.replace("range(len(order) + 1)", "range(len(order))");
  r = await run(code, TASKS.A.checks);
  assert.equal(r.error.type, "TypeError"); assert.equal(r.error.line, 22);
  code = code.replace('" owes $" + total', '" owes $" + str(total)');
  r = await run(code, TASKS.A.checks);
  assert.equal(r.error, null);
  assert.ok(r.checks.every((c: any) => c.passed));
});

test("B and transfers: fixed versions pass every check", async () => {
  const fixes: Record<string, [string, string][]> = {
    B: [["counts[kind] = counts[kind] + 1", "counts[kind] = counts.get(kind, 0) + 1"], ["range(len(loans) + 1)", "range(len(loans))"], ['" owes $" + fee', '" owes $" + str(fee)']],
    "A-transfer": [["range(1, len(days) + 1)", "range(len(days))"], ["day.upper()", "day"], ['" walked " + steps', '" walked " + str(steps)']],
    "B-transfer": [["range(1, len(heights) + 1)", "range(len(heights))"], ["plant.upper()", "plant"], ['" needs " + ml', '" needs " + str(ml)']],
  };
  for (const [id, fx] of Object.entries(fixes)) {
    let code = TASKS[id].starterCode;
    for (const [a, b] of fx) { assert.ok(code.includes(a), `${id}: ${a}`); code = code.replace(a, b); }
    const r = await run(code, TASKS[id].checks);
    assert.equal(r.error, null, `${id}: ${JSON.stringify(r.error)}`);
    assert.ok(r.checks.every((c: any) => c.passed), `${id} checks`);
  }
});

test("syntax errors and ast summary", async () => {
  const r = await run("def f(:\n  pass\n", []);
  assert.equal(r.error.type, "SyntaxError");
  const ok = await run(TASKS.A.starterCode, []);
  assert.match(ok.ast, /def total_cost\(order\)/);
  assert.match(ok.ast, /loop at line 15: for i in range\(len\(order\) \+ 1\)/);
});

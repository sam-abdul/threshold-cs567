import { test } from "node:test";
import assert from "node:assert/strict";
import { StruggleDetector } from "../shared/detector.ts";
import { containsCode } from "../shared/guardrail.ts";
import { offlineHint } from "../shared/offlineTutor.ts";
import type { HintRequest } from "../shared/types.ts";
import { TASKS } from "../shared/tasks.ts";

const err = (at: number, type = "IndexError", line: number | null = 15) => ({ at, errorType: type, line, message: "" });

test("fires after 3 consecutive runs with the same error at the same line", () => {
  const d = new StruggleDetector();
  assert.equal(d.onRun(err(0)).some((e) => e.kind === "fired"), false);
  assert.equal(d.onRun(err(1000)).some((e) => e.kind === "fired"), false);
  const ev = d.onRun(err(2000));
  const fired = ev.find((e) => e.kind === "fired");
  assert.ok(fired && fired.kind === "fired" && fired.reason === "consecutive");
});

test("does not fire twice for the same episode", () => {
  const d = new StruggleDetector();
  d.onRun(err(0)); d.onRun(err(1)); d.onRun(err(2));
  assert.equal(d.onRun(err(3)).some((e) => e.kind === "fired"), false);
});

test("a different line or type starts a new episode", () => {
  const d = new StruggleDetector();
  d.onRun(err(0)); d.onRun(err(1));
  const ev = d.onRun(err(2, "IndexError", 16));
  assert.ok(ev.some((e) => e.kind === "episode_resolved"));
  assert.equal(ev.some((e) => e.kind === "fired"), false);
});

test("a run without an exception resolves the episode", () => {
  const d = new StruggleDetector();
  d.onRun(err(0)); d.onRun(err(1));
  const ev = d.onRun({ at: 5000, errorType: null, line: null });
  const r = ev.find((e) => e.kind === "episode_resolved");
  assert.ok(r && r.kind === "episode_resolved" && r.resolvedBy === "fixed" && r.durationMs === 5000);
  assert.equal(d.episode, null);
});

test("fires on persistence: >= 180 s across >= 2 runs, via tick", () => {
  const d = new StruggleDetector();
  d.onRun(err(0));
  assert.equal(d.tick(200_000).length, 0, "one run is not enough");
  d.onRun(err(60_000));
  assert.equal(d.tick(170_000).length, 0, "not yet 180 s");
  const ev = d.tick(180_000);
  assert.ok(ev[0]?.kind === "fired" && ev[0].reason === "persistent");
});

test("after a reload, a fire from before it is not repeated (markFired)", () => {
  // Replay of the logged runs rebuilds the episode but not a fire from the 180 s rule.
  const replay = () => {
    const d = new StruggleDetector();
    d.onRun(err(0));
    d.onRun(err(60_000));
    return d;
  };
  assert.ok(replay().tick(240_000).some((e) => e.kind === "fired"), "without markFired it fires again");
  const d = replay();
  d.markFired("persistent");
  assert.equal(d.tick(240_000).length, 0);
  assert.equal(d.episode?.firedReason, "persistent");
  // A new error after the reload is a new episode and can still fire.
  d.onRun(err(250_000, "TypeError", 22)); d.onRun(err(251_000, "TypeError", 22));
  assert.ok(d.onRun(err(252_000, "TypeError", 22)).some((e) => e.kind === "fired"));
});

test("guardrail rejects code and fixes, allows plain questions", () => {
  assert.ok(containsCode("Try this:\n```python\nx = 1\n```"));
  assert.ok(containsCode("counts[item] = counts.get(item, 0) + 1"));
  assert.ok(containsCode("Wrap it with str(total) before joining."));
  assert.ok(containsCode("Use `range(len(order))` instead."));
  assert.ok(containsCode("for i in range(len(order)):"));
  assert.equal(containsCode("On line 15, which position does `order[i]` ask for on the last pass through the loop?"), false);
  assert.equal(containsCode("What type is `total` when it reaches line 21?"), false);
  assert.equal(containsCode("Python can't find the key 'latte'. What is stored for a new drink the first time you see it?"), false);
});

test("guardrail allows every offline question and diagnostic questions", () => {
  assert.equal(containsCode("What type is total when it reaches line 22, and what type is the text it is joined with?"), false);
  assert.equal(containsCode("In your loop, what happens when i reaches len(order); does order[i] still exist?", TASKS.A.starterCode), false);
  assert.equal(containsCode("The first time a new drink shows up, what is already stored for it in counts?"), false);
  const base: Omit<HintRequest, "trigger" | "lastError"> = { taskTitle: "t", taskPrompt: "p", code: "", failingChecks: ["c"], history: [], astSummary: "", conversation: [] };
  for (const type of ["IndexError", "KeyError", "TypeError", "NameError", "SyntaxError", "ZeroDivisionError", "AttributeError", "Timeout", "ValueError"]) {
    for (const trigger of ["proactive", "help"] as const) {
      for (let f = 0; f < 3; f++) {
        const q = offlineHint({ ...base, trigger, lastError: { type, message: "'latte'", line: 8, traceback: "" } }, f);
        assert.equal(containsCode(q), false, `${type} #${f}: ${q}`);
      }
    }
  }
  for (let f = 0; f < 2; f++) assert.equal(containsCode(offlineHint({ ...base, trigger: "help", lastError: null }, f)), false);
});

test("offline fallback says the checks pass only when the last run showed it", () => {
  const base: Omit<HintRequest, "history"> = { trigger: "reply", taskTitle: "t", taskPrompt: "p", code: "", lastError: null, failingChecks: [], astSummary: "", conversation: [] };
  const run = (passed: number) => ({ runId: 1, at: 0, errorType: null, line: null, message: null, checksPassed: passed, checksTotal: 3 });
  assert.match(offlineHint({ ...base, history: [] }, 0), /Press Run/);
  assert.match(offlineHint({ ...base, history: [run(3)] }, 0), /All the checks pass/);
  assert.doesNotMatch(offlineHint({ ...base, history: [run(1)], failingChecks: ["c"] }, 0), /All the checks pass/);
});

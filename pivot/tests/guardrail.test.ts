// The code check (first guardrail stage). Fixes in plain words are the model
// check's job (tests/agent.test.ts); this stage must catch code and must not
// block Socratic questions, including ones that quote the student's own code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { containsCode } from "../shared/guardrail.ts";
import { offlineHint } from "../shared/offlineTutor.ts";
import { TASKS } from "../shared/tasks.ts";
import type { HintRequest } from "../shared/types.ts";

const code = TASKS.A.starterCode;

test("rejects code the student didn't write", () => {
  for (const s of [
    "Add a check: if item not in counts: counts[item] = 0",
    "Use collections.defaultdict(int).",
    "What if you looped over range(len(order)) instead?",
    "Have you tried str(total)?",
    "What if you put the line counts[item] = 0 before adding?",
    "What if you used counts.get(item, 0)?",
    "What would `counts[item] = 0` do here?",
    "counts[item] = counts[item] + 1 if item in counts else 1",
    "Try this:\n```python\nx = 1\n```",
    "for i in range(len(order)):",
    "Would an f\"{total}\" string work?",
    "The + operator joins text with text. Try it: print('Total: ' + 5).",
    "You could also write print('Total: ', 5).",
    "What does print(name + \" owes $\" + total) show?",
  ]) assert.equal(containsCode(s, code), true, s);
});

test("allows Socratic questions, including ones that quote the student's code", () => {
  for (const s of [
    "What does `range(len(order) + 1)` produce on the last pass?",
    "If order has 3 items, what does range(len(order) + 1) give you?",
    "On line 16, what does total = total + MENU[order[i]] do on the last pass?",
    "You wrote total = 0 before the loop. What would happen to total if order were empty?",
    "Can you walk through the loop with order = [\"latte\", \"tea\", \"latte\"] and say what i is at each step?",
    "What is the default value of a missing key in a dictionary?",
    "On line 15, what is the largest value i takes, and does order have an item at that index?",
    "What type is total on line 22, and can Python add it to a string with +?",
    "Your error says: can only concatenate str (not \"int\") to str. Which value on line 22 is the int?",
    "Python lists start counting at 0; what's the last valid index of a 3-item list?",
    "When latte appears for the first time, what is counts[latte] at that moment?",
    "When i == 3, which item does order[i] refer to?",
    "Which check(s) still fail after your change?",
    "Start by reading the error message. What type of error is it?",
    "Use print to look at i. What is it just before the error?",
    "What does type(total) show?",
    "Try printing type() of each value on line 22. Which one is different?",
    "On line 15, which position does `order[i]` ask for on the last pass through the loop?",
    "What would `total = 0` do on the first pass?",
    "Try adding print(i, order[i]) just before line 16. What is printed last?",
    "What does print(type(total)) show?",
    "Add print(counts) before line 8 and run it. What is in counts?",
    "What do print(len(order)) and print(order[i + 1]) show on the last pass?",
    "Try print(counts.keys()) just before line 8.",
    "What does print(order[-1]) show?",
  ]) assert.equal(containsCode(s, code), false, s);
});

test("stays fast on long replies", () => {
  const t = performance.now();
  containsCode("a = ".repeat(150) + "x".repeat(600), code);
  assert.ok(performance.now() - t < 200);
});

test("every offline question passes for every task's starter code", () => {
  const base: Omit<HintRequest, "trigger" | "lastError" | "code"> = { taskTitle: "t", taskPrompt: "p", failingChecks: ["c"], history: [], astSummary: "", conversation: [] };
  for (const task of Object.values(TASKS)) {
    for (const type of ["IndexError", "KeyError", "TypeError", "NameError", "SyntaxError", "ZeroDivisionError", "AttributeError", "Timeout", "ValueError"]) {
      for (const trigger of ["proactive", "help"] as const) {
        for (let f = 0; f < 3; f++) {
          const q = offlineHint({ ...base, code: task.starterCode, trigger, lastError: { type, message: "'latte'", line: 8, traceback: "" } }, f);
          assert.equal(containsCode(q, task.starterCode), false, `${task.id} ${type} #${f}: ${q}`);
        }
      }
    }
  }
});

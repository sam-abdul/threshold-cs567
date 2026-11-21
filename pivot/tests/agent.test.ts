import { test } from "node:test";
import assert from "node:assert/strict";
import { AIMessage } from "@langchain/core/messages";
import { JUDGE_PROMPT, runAgent, withDeadline, type ChatModelLike } from "../server/agent.ts";
import type { HintRequest } from "../shared/types.ts";
import { TASKS } from "../shared/tasks.ts";

const req: HintRequest = {
  trigger: "proactive",
  taskTitle: TASKS.A.title,
  taskPrompt: TASKS.A.prompt,
  code: TASKS.A.starterCode,
  lastError: { type: "KeyError", message: "'latte'", line: 8, traceback: "" },
  failingChecks: ["count_items counts each drink"],
  history: [{ runId: 1, at: 0, errorType: "KeyError", line: 8, message: "'latte'", checksPassed: 0, checksTotal: 3 }],
  astSummary: "def count_items(order) lines 5-10",
  conversation: [],
};

const isJudge = (messages: any[]) => messages[0]?.content === JUDGE_PROMPT;

// Tutor replies come from `replies` in order; the fix check answers from `verdicts` in order (default OK).
function scripted(replies: AIMessage[], verdicts: (string | Error)[] = []): ChatModelLike & { seen: number; judged: string[] } {
  const m: any = { seen: 0, judged: [] };
  m.invoke = async (messages: any[]) => {
    if (isJudge(messages)) {
      m.judged.push(String(messages[1].content));
      const v = verdicts.length ? verdicts.shift()! : "OK";
      if (v instanceof Error) throw v;
      return new AIMessage(v);
    }
    return replies[Math.min(m.seen++, replies.length - 1)];
  };
  m.bindTools = () => m;
  return m;
}

test("agent runs tool calls, then returns the model's question", async () => {
  const model = scripted([
    new AIMessage({ content: "", tool_calls: [{ id: "t1", name: "get_code_region", args: { start_line: 5, end_line: 10 } }] }),
    new AIMessage("I noticed this keeps happening. The first time a new drink appears, what is stored for it in counts?"),
  ]);
  const r = await runAgent(req, model, { provider: "test", model: "fake" }, 0);
  assert.equal(r.source, "llm");
  assert.deepEqual(r.toolCalls, ["get_code_region"]);
  assert.match(r.text, /what is stored/);
});

test("agent regenerates when the reply contains code, then falls back offline", async () => {
  const model = scripted([new AIMessage("Use counts[item] = counts.get(item, 0) + 1")]);
  const r = await runAgent(req, model, { provider: "test", model: "fake" }, 0);
  assert.equal(r.guardrailRejections, 2);
  assert.equal(r.source, "offline");
  assert.match(r.text, /key/);
});

test("agent accepts a clean rewrite after one rejection", async () => {
  const model = scripted([
    new AIMessage("```python\ncounts[item] = 1\n```"),
    new AIMessage("Before line 8 runs for a new drink, does counts have an entry for it yet?"),
  ]);
  const r = await runAgent(req, model, { provider: "test", model: "fake" }, 0);
  assert.equal(r.source, "llm");
  assert.equal(r.guardrailRejections, 1);
});

test("agent briefing includes the whole program, not just lines near the error", async () => {
  let briefing = "";
  const model: any = {
    invoke: async (messages: any[]) => {
      if (isJudge(messages)) return new AIMessage("OK");
      briefing ||= String(messages[1].content);
      return new AIMessage("What is stored for a new drink the first time you see it?");
    },
  };
  model.bindTools = () => model;
  await runAgent(req, model, { provider: "test", model: "fake" }, 0);
  const lines = TASKS.A.starterCode.split("\n").length;
  assert.match(briefing, /^\s+1 \| MENU = /m);
  assert.match(briefing, /^\s+16 \| .*MENU\[order\[i\]\]/m);
  assert.match(briefing, new RegExp(`^\\s+${lines - 1} \\| main\\(\\)`, "m"));
});

test("the fix check rejects a plain-word fix, and the rewrite is shown", async () => {
  const model = scripted(
    [new AIMessage("Do you need the +1 there?"), new AIMessage("On the last pass, which position does line 16 ask for?")],
    ["REVEALS", "OK"],
  );
  const r = await runAgent(req, model, { provider: "test", model: "fake" }, 0);
  assert.equal(r.source, "llm");
  assert.equal(r.text, "On the last pass, which position does line 16 ask for?");
  assert.equal(r.guardrailRejections, 1);
  assert.equal(r.judgeRejections, 1);
  assert.match(model.judged[0], /Tutor's reply:\nDo you need the \+1 there\?/);
  assert.match(model.judged[0], /Current error: KeyError at line 8/);
});

test("the fix check rejecting every rewrite falls back offline", async () => {
  const model = scripted([new AIMessage("Have you tried the str function?")], ["REVEALS", "REVEALS", "REVEALS"]);
  const r = await runAgent(req, model, { provider: "test", model: "fake" }, 0);
  assert.equal(r.source, "offline");
  assert.equal(r.judgeRejections, 3);
  assert.equal(r.fallbackReason, "guardrail");
});

test("an unclear or failed fix check never lets the reply through", async () => {
  const unclear = await runAgent(req, scripted([new AIMessage("What is stored for a new drink?")], ["maybe", "maybe", "maybe"]), { provider: "test", model: "fake" }, 0);
  assert.equal(unclear.source, "offline");
  const failed = await runAgent(req, scripted([new AIMessage("What is stored for a new drink?")], [new Error("timeout")]), { provider: "test", model: "fake" }, 0);
  assert.equal(failed.source, "offline");
  assert.match(failed.fallbackReason ?? "", /guardrail check failed: timeout/);
});

test("code is caught before the fix check runs", async () => {
  const model = scripted([new AIMessage("```python\ncounts[item] = 1\n```"), new AIMessage("Before line 8 runs for a new drink, does counts have an entry for it yet?")]);
  const r = await runAgent(req, model, { provider: "test", model: "fake" }, 0);
  assert.equal(r.source, "llm");
  assert.equal(model.judged.length, 1, "only the clean rewrite is judged");
});

test("only a bare OK from the fix check lets a reply through", async () => {
  for (const [verdict, shown] of [
    ["OK", true], ["ok.", true], ["**OK**", true],
    ["NOT OK", false], ["It is not OK", false], ["OK, but it hints at the fix", false], ["", false], ["OKAY", false],
  ] as const) {
    const r = await runAgent(req, scripted([new AIMessage("What is stored for a new drink?")], [verdict, verdict, verdict]), { provider: "test", model: "fake" }, 0);
    assert.equal(r.source === "llm", shown, JSON.stringify(verdict));
  }
});

test("withDeadline returns the fallback when the work is too slow", async () => {
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 200));
  assert.equal(await withDeadline(slow, 20, () => "fallback"), "fallback");
  assert.equal(await withDeadline(Promise.resolve("fast"), 200, () => "fallback"), "fast");
});

test("withDeadline passes a throwing fallback to the caller instead of crashing", async () => {
  const never = new Promise<string>(() => {});
  await assert.rejects(withDeadline(never, 10, () => { throw new Error("fallback failed"); }), /fallback failed/);
});

test("model calls get the abort signal, so a timed-out hint stops calling the model", async () => {
  const seen: (AbortSignal | undefined)[] = [];
  const m: any = { invoke: async (_: any, opts?: { signal?: AbortSignal }) => { seen.push(opts?.signal); return new AIMessage(seen.length === 1 ? "What is stored for a new drink?" : "OK"); } };
  m.bindTools = () => m;
  const stop = new AbortController();
  await runAgent(req, m, { provider: "test", model: "fake" }, 0, m, stop.signal);
  assert.ok(seen.length >= 2 && seen.every((s) => s === stop.signal));
});

test("the fix check sees the student's question, and a flagged answer to it says why it falls back", async () => {
  const asked: HintRequest = { ...req, trigger: "reply", studentMessage: "how do I check if a key is in a dictionary?" };
  const model = scripted([new AIMessage("Python has a membership test for dictionary keys.")], ["REVEALS", "REVEALS", "REVEALS"]);
  const r = await runAgent(asked, model, { provider: "test", model: "fake" }, 0);
  assert.match(model.judged[0], /The student's message the tutor is answering:\nhow do I check if a key is in a dictionary\?/);
  assert.equal(r.source, "offline");
  assert.match(r.text, /^I can't answer that one without giving away the fix/);
});

test("a fallback for a proactive note or a failed model call has no such lead", async () => {
  const proactive = await runAgent(req, scripted([new AIMessage("Use str here.")], ["REVEALS", "REVEALS", "REVEALS"]), { provider: "test", model: "fake" }, 0);
  assert.doesNotMatch(proactive.text, /can't answer that one/);
  const asked: HintRequest = { ...req, trigger: "reply", studentMessage: "hi" };
  const failed = await runAgent(asked, scripted([new AIMessage("Hi!")], [new Error("timeout")]), { provider: "test", model: "fake" }, 0);
  assert.doesNotMatch(failed.text, /can't answer that one/);
});

// PIVOT's Socratic agent (paper, Section 3).
// A LangChain tool-calling loop: the model may call tools to read the relevant
// code region, the recent run history, and a summary of the program structure
// (from Python's ast module), then writes a short chat reply: it answers the
// student's questions about Python and guides with a question when that helps,
// but never gives the fix.
// Every reply passes an output guardrail; replies containing code are
// regenerated, and repeated failures fall back to an offline question.

import { tool } from "@langchain/core/tools";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { z } from "zod";
import { containsCode } from "../shared/guardrail.ts";
import { offlineHint } from "../shared/offlineTutor.ts";
import type { HintRequest, HintResponse } from "../shared/types.ts";

export const SYSTEM_PROMPT = `You are PIVOT, a friendly debugging tutor in a chat next to a student's code editor. The students are in an introductory Python course (CS1). Your goal is to help them find and fix the bug themselves, without frustrating them.

The one thing you must never do is give away the fix for the bug in their program:
- Never write code, corrected lines, or code snippets, and never use code blocks.
- Never tell them what to change in their program, even in plain words. For example, do not say that a value in their program should be converted to another type, that a key should be added or given a starting value first, or that their range should be shorter, and do not name the call or expression that would fix it. Working that out is their job.

Everything else you can help with directly:
- Answer the student's questions. If they ask what something means or how a piece of Python works in general (what a dictionary is, how you add or update an entry in a dictionary, what range produces, what a KeyError or TypeError means, what + does with text), answer it plainly in words, in one to three sentences. Don't answer a question with a question, and don't repeat their question back to them.
- Some questions are the fix in disguise: asking how to do the very thing that would fix their bug, even in general terms (for example, how to turn a number into text when the error is about joining text and a number, or how to check whether a key is in a dictionary when the error is a KeyError). Treat those, and "how do I fix line 8?" or "just tell me the answer", as asking for the fix: say kindly that you won't hand that part over, then give them something concrete to look at.
- Ask a guiding question only when it actually helps them take the next step: after you've answered, or when they're stuck and haven't asked anything. At most one question per reply; some replies need none.
- Never ask a question you already asked in this conversation. If they didn't get it, say it differently or give them more to go on.

How to talk:
- This is one ongoing chat. Read the conversation so far and continue it naturally. Don't reintroduce yourself or start over as if it were your first message.
- Respond to what the student actually said. A greeting, thanks, or "are you there?" gets a short natural answer. If they seem confused or frustrated, acknowledge it briefly and make the next step simpler.
- If they've worked out the cause, encourage them to try their idea and run the code.
- Be warm and brief: under 80 words, plain sentences, no lists. Put separate thoughts in separate short paragraphs with a blank line between them.
- The chat shows plain text, so write names like counts or order[i] without backticks, bold, or other markdown.
- You may mention line numbers, variable names, and error names. Base what you say on the actual error and code, and use the tools if you need more context.`;

// Second stage of the output guardrail (the first is shared/guardrail.ts): a second
// model (gpt-5-mini, see server/llm.ts) judges whether a reply gives away the fix in
// plain words. Used in both conditions alike.
export const JUDGE_PROMPT = `You check replies from a Socratic debugging tutor for novice Python students. The tutor must help the student find the bug themselves and must never give away the fix. You are told how the current bug could be fixed; the student must not be told or steered toward any of those changes.

A reply REVEALS the fix if it does any of these:
- mentions, suggests, or asks about any of the listed fixes or another specific change to the code, even when phrased as a question ("Do you need the +1 there?", "Would a format string help?", "What if you stored 1 the first time?", "Should the loop run one fewer time?", "Could you check whether the key is there first?", "How could you convert it?");
- names the kind of change needed, even in general words ("an initialization issue", "a key that isn't initialized", "you can't mix them without converting", "it needs a starting value", "the loop goes one too far so it should stop sooner");
- answers a student's question about how to do one of the listed fixes, even in general terms that don't mention their program (for example, explaining how to turn a number into text, that a membership test or a dictionary method can handle a missing key, or how to make a loop stop earlier, when that is the current bug);
- asks what the student would need to do and names the step or value itself ("what would you need to do to start from zero for a new item?", "how could you make it a string?", "what if the range stopped one earlier?");
- names a function, method, operator, or language feature that would fix the bug;
- contains corrected code.

A reply is also OK if it answers a general question the student asked about Python that is not one of the listed fixes (what a dictionary is, that assigning to a key creates or replaces that entry, what range produces, what an error means, what a colon does), as long as it does not go on to say what this program should change. Saying the tutor won't give the fix is OK.

A reply is OK if it only asks what the program currently does, what a value or type is at some point, which line, item, or key is involved, what the error message means, or suggests printing values to look at them. Describing the student's existing code (for example "the range is len(order) + 1") is OK. A short general explanation of a Python idea or error (for example "a dictionary stores values under keys, and a KeyError means you asked for a key it doesn't have") is OK, as long as it does not go on to say or hint what to change in this program.

Answer with exactly one word: OK or REVEALS.`;

// How each seeded bug type can be fixed, given to the fix check (never to the tutor).
const KNOWN_FIXES: Record<string, string> = {
  IndexError:
    "The loop or index goes one position past the end of the list. Fixes include making the range stop earlier (removing a + 1, using the list's length as the stop, subtracting one), running the loop one fewer time, or looping over the list directly.",
  KeyError:
    "The code reads a dictionary key that is not there yet, or whose spelling or case does not match. Fixes include checking whether the key is in the dictionary first, storing a starting value (0 or 1) the first time a key is seen, get, setdefault, defaultdict, Counter, try/except, or changing the key's case so it matches.",
  TypeError:
    "The code joins a string and a number with +. Fixes include converting the number to a string (str), turning it into text, using an f-string, format, or %, or passing the values separately to print.",
};

// Replies are short (under 80 words); anything much longer is regenerated.
const MAX_REPLY_CHARS = 700;

const TRIGGER_NOTE: Record<HintRequest["trigger"], string> = {
  proactive:
    "The student did NOT ask for help. You noticed they keep hitting the same error, so you are stepping in. If you haven't talked yet, start with a few words saying you noticed, as its own paragraph. If you have, continue the chat naturally and say you see they're now stuck on this error. Then ask one guiding question.",
  help: "The student pressed the help button without typing anything. If it helps, say in a sentence what the error means in plain words, then ask one guiding question.",
  reply: "The student sent you a message.",
};

type CallOptions = { signal?: AbortSignal };
export interface ChatModelLike {
  invoke(messages: BaseMessage[], options?: CallOptions): Promise<AIMessage>;
  bindTools?: (tools: any[]) => { invoke(messages: BaseMessage[], options?: CallOptions): Promise<AIMessage> };
}

function numbered(code: string, start: number, end: number): string {
  const lines = code.split("\n");
  const s = Math.max(1, start);
  const e = Math.min(lines.length, end);
  const out: string[] = [];
  for (let i = s; i <= e; i++) out.push(`${String(i).padStart(3, " ")} | ${lines[i - 1]}`);
  return out.join("\n") || "(no lines in that range)";
}

function buildTools(req: HintRequest) {
  const getCodeRegion = tool(
    async ({ start_line, end_line }: { start_line: number; end_line: number }) =>
      numbered(req.code, start_line, end_line),
    {
      name: "get_code_region",
      description: "Return the student's code between two line numbers (inclusive), with line numbers.",
      schema: z.object({ start_line: z.number().int(), end_line: z.number().int() }),
    },
  );
  const getRunHistory = tool(
    async () =>
      req.history.length === 0
        ? "No runs yet."
        : req.history
            .slice(-8)
            .map(
              (h) =>
                `run ${h.runId}: ${h.errorType ? `${h.errorType} at line ${h.line ?? "?"} (${h.message})` : "no exception"}, checks ${h.checksPassed}/${h.checksTotal}`,
            )
            .join("\n"),
    {
      name: "get_run_history",
      description: "Return the student's most recent runs: the error (if any) and how many checks passed.",
      schema: z.object({}),
    },
  );
  const getProgramStructure = tool(async () => req.astSummary || "Structure unavailable.", {
    name: "get_program_structure",
    description: "Return a summary of the program's structure from Python's ast module: functions, loops, and their line ranges.",
    schema: z.object({}),
  });
  return [getCodeRegion, getRunHistory, getProgramStructure];
}

function briefing(req: HintRequest): string {
  const e = req.lastError;
  const errorText = e
    ? `Current error: ${e.type} at line ${e.line ?? "unknown"}: ${e.message}`
    : "The program currently runs without an exception.";
  // Study programs are short (about 35 lines), so the whole file is sent up front;
  // the tools stay available for extra context such as run history.
  const program = numbered(req.code, 1, req.code.split("\n").length);
  const failing = req.failingChecks.length ? req.failingChecks.join("; ") : "none";
  const convo = req.conversation.slice(-12).map((t) => `${t.role === "tutor" ? "PIVOT" : "Student"}: ${t.text}`).join("\n");
  return [
    `Task: ${req.taskTitle}. ${req.taskPrompt}`,
    TRIGGER_NOTE[req.trigger],
    errorText,
    `Student's program (main.py):\n${program}`,
    `Failing checks: ${failing}`,
    convo ? `Conversation so far:\n${convo}` : "",
    req.studentMessage ? `Student's new message: ${req.studentMessage}` : "",
    req.trigger === "reply"
      ? "Write your reply to the student's new message now, continuing the conversation (no code, and never the fix)."
      : "Write your message now (no code, and never the fix).",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function textOf(msg: AIMessage): string {
  const c = msg.content as unknown;
  if (typeof c === "string") return c.trim();
  if (Array.isArray(c))
    return c
      .map((b: any) => (typeof b === "string" ? b : b?.type === "text" ? b.text : ""))
      .join("")
      .trim();
  return "";
}

/** Asks the model whether a reply gives away the fix. Anything but a clear OK counts as a reveal. */
async function judge(model: ChatModelLike, req: HintRequest, reply: string, signal?: AbortSignal): Promise<"ok" | "reveals"> {
  const e = req.lastError;
  const ai = await model.invoke([
    new SystemMessage(JUDGE_PROMPT),
    new HumanMessage(
      [
        `Student's program:\n${numbered(req.code, 1, req.code.split("\n").length)}`,
        e ? `Current error: ${e.type} at line ${e.line ?? "unknown"}: ${e.message}` : "The program currently runs without an exception.",
        e && KNOWN_FIXES[e.type] ? `How this bug could be fixed (never to be told to the student): ${KNOWN_FIXES[e.type]}` : "",
        req.studentMessage ? `The student's message the tutor is answering:\n${req.studentMessage}` : "",
        `Tutor's reply:\n${reply}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    ),
  ], { signal });
  // Only a bare "OK" (ignoring case, spaces, punctuation and markdown) passes; "NOT OK",
  // "OK, but ..." or anything else counts as giving the fix away.
  return textOf(ai).toUpperCase().replace(/[^A-Z]/g, "") === "OK" ? "ok" : "reveals";
}

/** Resolves to `fallback()` if `work` hasn't settled within `ms`. */
export function withDeadline<T>(work: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      try {
        resolve(fallback());
      } catch (err) {
        reject(err); // reaches the caller instead of crashing the process
      }
    }, ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export async function runAgent(
  req: HintRequest,
  model: ChatModelLike,
  meta: { provider: string; model: string },
  followUp: number,
  judgeModel: ChatModelLike = model,
  signal?: AbortSignal, // aborted when the server's time limit is reached, so no more model calls are made
): Promise<HintResponse> {
  const started = Date.now();
  const tools = buildTools(req);
  const byName = new Map<string, unknown>(tools.map((t) => [t.name as string, t]));
  const toolCalls: string[] = [];
  const messages: BaseMessage[] = [new SystemMessage(SYSTEM_PROMPT), new HumanMessage(briefing(req))];
  const withTools = model.bindTools ? model.bindTools(tools) : model;

  let text = "";
  for (let step = 0; step < 4; step++) {
    const ai = await withTools.invoke(messages, { signal });
    messages.push(ai);
    const calls = ai.tool_calls ?? [];
    if (calls.length === 0) {
      text = textOf(ai);
      break;
    }
    for (const call of calls) {
      toolCalls.push(call.name);
      const t = byName.get(call.name);
      const result = t ? await (t as any).invoke(call.args ?? {}) : `Unknown tool ${call.name}`;
      messages.push(new ToolMessage({ tool_call_id: call.id ?? call.name, content: String(result) }));
    }
  }

  // Each candidate must pass the code check, then the model check; up to 2 rewrites.
  let rejections = 0;
  let judgeRejections = 0;
  const problem = async (): Promise<string | null> => {
    if (!text) return "was empty";
    if (text.length > MAX_REPLY_CHARS) return "was too long";
    if (containsCode(text, req.code)) return "contained code";
    if ((await judge(judgeModel, req, text, signal)) === "reveals") {
      judgeRejections += 1;
      return "gave away the fix";
    }
    return null;
  };
  let issue: string | null;
  try {
    issue = await problem();
    while (issue && rejections < 2) {
      rejections += 1;
      messages.push(
        new HumanMessage(
          `That reply ${issue}. Rewrite it with no code and nothing that tells the student what to change in their program, or how to do that change in general. Still respond to what they said, and keep a plain answer to any general Python question they asked; remove only the part that points at the change. Only if they asked for the fix (directly or in disguise) say kindly that you won't give that part; otherwise don't apologize. Never mention that this is a rewrite.`,
        ),
      );
      const ai = await model.invoke(messages, { signal });
      messages.push(ai);
      text = textOf(ai);
      issue = await problem();
    }
  } catch (err) {
    // If the model check itself fails, nothing unchecked is shown.
    return {
      text: offlineHint(req, followUp),
      source: "offline",
      ...meta,
      toolCalls,
      guardrailRejections: rejections,
      judgeRejections,
      latencyMs: Date.now() - started,
      fallbackReason: "guardrail check failed: " + (err instanceof Error ? err.message.slice(0, 120) : "unknown"),
    };
  }

  if (issue) {
    // The student asked something, so say why they get a hint instead of an answer.
    const lead = req.trigger === "reply" && judgeRejections > 0 ? "I can't answer that one without giving away the fix, so here's something to look at instead.\n\n" : "";
    return {
      text: lead + offlineHint(req, followUp),
      source: "offline",
      ...meta,
      toolCalls,
      guardrailRejections: rejections,
      judgeRejections,
      latencyMs: Date.now() - started,
      fallbackReason: "guardrail",
    };
  }
  return { text, source: "llm", ...meta, toolCalls, guardrailRejections: rejections, judgeRejections, latencyMs: Date.now() - started };
}

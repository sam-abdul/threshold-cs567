import { ChatOpenAI } from "@langchain/openai";
import type { ChatModelLike } from "./agent.ts";

export interface LlmConfig {
  provider: "openai" | "offline";
  model: string; // writes the tutor's replies
  judgeModel?: string; // the guardrail's fix check
  reason?: string;
}

export function llmConfig(): LlmConfig {
  const p = (process.env.LLM_PROVIDER || "offline").toLowerCase();
  if (p === "openai") {
    const model = process.env.OPENAI_MODEL || "gpt-5.5";
    const judgeModel = process.env.OPENAI_JUDGE_MODEL || "gpt-5-mini";
    return process.env.OPENAI_API_KEY
      ? { provider: "openai", model, judgeModel }
      : { provider: "offline", model: "offline-templates", reason: "OPENAI_API_KEY is empty" };
  }
  return { provider: "offline", model: "offline-templates" };
}

// "tutor" writes the replies; "judge" is the guardrail's fix check. In calibration
// gpt-5-nano was unreliable as the judge on borderline hints such as "what would you
// need to do to start from zero?" (caught 2-4 of 10 at medium effort), while
// gpt-5-mini at low effort caught 10 of 10 and passed every good question, in about
// 3 s. After the pilot the tutor moved from gpt-5-nano to gpt-5.5: nano restarted the
// conversation on every turn and answered questions with questions, while gpt-5.5
// followed the chat, answered general Python questions, and turned down questions
// that were the fix in disguise on its own (about 7 s per reply, fix check included).
// Both conditions use the same tutor and judge.
export function createModel(cfg: LlmConfig, role: "tutor" | "judge" = "tutor"): ChatModelLike | null {
  if (cfg.provider === "openai") {
    // GPT-5-family models only accept the default temperature, so none is set.
    // Low reasoning effort keeps hints fast; a short chat reply needs little reasoning.
    return new ChatOpenAI({
      model: role === "judge" ? cfg.judgeModel ?? cfg.model : cfg.model,
      apiKey: process.env.OPENAI_API_KEY,
      reasoning: { effort: "low" },
      // Newer models (gpt-5.4 and later) only allow tools with reasoning through the Responses API.
      useResponsesApi: true,
      // The Responses API keeps requests at OpenAI by default; this sends store: false so
      // participants' code and messages are not stored there.
      zdrEnabled: true,
      timeout: 25_000,
      maxRetries: 1,
    }) as unknown as ChatModelLike;
  }
  return null;
}

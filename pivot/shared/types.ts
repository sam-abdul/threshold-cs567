// Shared types used by the browser app, the API server, and the tests.

export type Condition = "proactive" | "on-request";

export interface RunError {
  type: string; // e.g. "IndexError", "Timeout"
  message: string;
  line: number | null; // line in the student's file (main.py), if known
  traceback: string; // traceback trimmed to the student's own code
}

export interface CheckResult {
  name: string;
  passed: boolean;
  detail?: string;
}

export interface RunResult {
  runId: number;
  at: number; // epoch ms
  stdout: string;
  error: RunError | null;
  checks: CheckResult[];
  durationMs: number;
  astSummary: string;
}

export interface RunHistoryItem {
  runId: number;
  at: number;
  errorType: string | null;
  line: number | null;
  message: string | null;
  checksPassed: number;
  checksTotal: number;
}

export type HintTrigger = "proactive" | "help" | "reply";

export interface ChatTurn {
  role: "tutor" | "student";
  text: string;
}

export interface HintRequest {
  trigger: HintTrigger;
  taskTitle: string;
  taskPrompt: string;
  code: string;
  lastError: RunError | null;
  failingChecks: string[];
  history: RunHistoryItem[];
  astSummary: string;
  conversation: ChatTurn[];
  studentMessage?: string;
  /** How many tutor turns the student has already had about the current error. */
  followUpIndex?: number;
}

export interface HintResponse {
  text: string;
  source: "llm" | "offline";
  provider: string;
  model: string;
  toolCalls: string[];
  guardrailRejections: number; // rewrites requested (code, length, or the model check)
  judgeRejections?: number; // of those, how many the model check flagged as giving away the fix
  latencyMs: number;
  fallbackReason?: string;
}

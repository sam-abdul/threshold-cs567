// PIVOT API server: hint generation and event logging.
import "dotenv/config";
import express from "express";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runAgent, withDeadline } from "./agent.ts";
import { createModel, llmConfig } from "./llm.ts";
import { offlineHint } from "../shared/offlineTutor.ts";
import type { HintRequest, HintResponse } from "../shared/types.ts";

const HINT_DEADLINE_MS = 30_000;

const app = express();
app.use(express.json({ limit: "1mb" }));

const cfg = llmConfig();
const model = createModel(cfg);
const judgeModel = createModel(cfg, "judge");
const LOG_DIR = join(process.cwd(), "logs");
mkdirSync(LOG_DIR, { recursive: true });

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, provider: cfg.provider, model: cfg.model, judgeModel: cfg.judgeModel ?? null, note: cfg.reason ?? null });
});

// Count follow-ups per error so offline questions get gradually more specific.
function followUpCount(req: HintRequest): number {
  return req.followUpIndex ?? req.conversation.filter((t) => t.role === "tutor").length;
}

app.post("/api/hint", async (req, res) => {
  const body = req.body as HintRequest;
  // The app always sends these; anything else is not a hint request.
  if (!body || typeof body.code !== "string" || !Array.isArray(body.conversation) || !Array.isArray(body.failingChecks) || !Array.isArray(body.history))
    return res.status(400).json({ error: "malformed hint request" });
  const meta = { provider: cfg.provider, model: cfg.model };
  const started = Date.now();
  const offline = (reason?: string): HintResponse => ({
    text: offlineHint(body, followUpCount(body)),
    source: "offline",
    ...meta,
    toolCalls: [],
    guardrailRejections: 0,
    latencyMs: Date.now() - started,
    fallbackReason: reason,
  });
  if (!model) return res.json(offline(cfg.reason ?? "offline mode"));
  try {
    // A participant never waits more than this for a hint; a slow model gets an offline question instead.
    const stop = new AbortController();
    const work = runAgent(body, model, meta, followUpCount(body), judgeModel ?? model, stop.signal);
    work.catch(() => {}); // a late failure after the deadline is not an unhandled rejection
    res.json(
      await withDeadline(work, HINT_DEADLINE_MS, () => {
        stop.abort(); // no more model calls for a hint nobody will see
        return offline("timed out");
      }),
    );
  } catch (err) {
    console.error("[hint] model call failed:", err instanceof Error ? err.message : err);
    res.json(offline("model error: " + (err instanceof Error ? err.message.slice(0, 120) : "unknown")));
  }
});

// Ids already written per participant file, so a batch the client resends
// (after a lost response or a page reload) is written only once.
const written = new Map<string, Set<string>>();
function writtenIds(file: string): Set<string> {
  let ids = written.get(file);
  if (!ids) {
    ids = new Set();
    if (existsSync(file))
      for (const line of readFileSync(file, "utf8").split("\n")) {
        try {
          const id = line && JSON.parse(line).id;
          if (id) ids.add(id);
        } catch {
          /* skip a malformed line */
        }
      }
    written.set(file, ids);
  }
  return ids;
}

app.post("/api/log", (req, res) => {
  const { participantId, events } = req.body as { participantId: string; events: unknown[] };
  if (!Array.isArray(events)) return res.status(400).json({ ok: false, error: "events must be an array" });
  const safe = String(participantId || "unknown").replace(/[^\w-]/g, "_").slice(0, 64);
  const file = join(LOG_DIR, `${safe}.jsonl`);
  const ids = writtenIds(file);
  const seen = new Set<string>();
  const fresh = events.filter((e) => {
    const id = (e as { id?: unknown })?.id;
    if (typeof id !== "string") return true;
    if (ids.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (fresh.length) appendFileSync(file, fresh.map((e) => JSON.stringify(e)).join("\n") + "\n");
  // Marked as written only after the append succeeds, so a failed write is retried.
  for (const id of seen) ids.add(id);
  res.json({ ok: true, written: fresh.length, duplicates: events.length - fresh.length });
});

const port = Number(process.env.PORT || 8787);
// Only this computer can reach the API: it spends the model key and writes study logs.
app.listen(port, "127.0.0.1", () => {
  console.log(`[pivot] API on http://127.0.0.1:${port}  tutor: ${cfg.provider} (${cfg.model})${cfg.judgeModel ? `  fix check: ${cfg.judgeModel}` : ""}${cfg.reason ? "  note: " + cfg.reason : ""}`);
});

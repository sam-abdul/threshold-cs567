import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Task } from "../../shared/tasks";
import type { Condition, HintTrigger, RunHistoryItem, RunResult } from "../../shared/types";
import { DEFAULT_DETECTOR_CONFIG, StruggleDetector, type DetectorEvent, type Episode } from "../../shared/detector";
import { requestHint, type Health } from "../lib/api";
import type { SessionLogger } from "../lib/logger";
import type { PythonRunner } from "../lib/pythonRunner";
import { CodeEditor } from "./CodeEditor";
import { TutorPanel, type TutorMessage } from "./TutorPanel";
import { ResearcherPanel } from "./ResearcherPanel";

// After a reload, a task resumes where it was: code, start time, run history, the
// last run's result, and the tutor conversation, all rebuilt from the session log.
// Only this session counts: a new session under the same ID starts fresh.
function earlier(logger: SessionLogger, task: Task) {
  const lastStart = logger.events.map((e) => e.type).lastIndexOf("session_start");
  const mine = logger.events.slice(Math.max(0, lastStart)).filter((e) => e.taskId === task.id);
  const start = mine.find((e) => e.type === "phase_start");
  const withCode = [...mine].reverse().find((e) => typeof e.code === "string");
  const runs = mine.filter((e) => e.type === "run");
  const history: RunHistoryItem[] = runs.map((e) => ({
    runId: Number(e.runId),
    at: Number(e.at ?? e.t),
    errorType: (e.errorType as string | null) ?? null,
    line: (e.line as number | null) ?? null,
    message: (e.message as string | null) ?? null,
    checksPassed: Number(e.checksPassed ?? 0),
    checksTotal: Number(e.checksTotal ?? 0),
  }));
  const last = runs.at(-1);
  const lastRun: RunResult | null = last
    ? {
        runId: Number(last.runId),
        at: Number(last.at ?? last.t),
        stdout: String(last.stdout ?? ""),
        error: last.errorType
          ? {
              type: String(last.errorType),
              message: String(last.message ?? ""),
              line: (last.line as number | null) ?? null,
              traceback: "(Restored after the page reloaded. Press Run to see the full traceback.)",
            }
          : null,
        checks: Array.isArray(last.checks) ? (last.checks as { name: string; passed: boolean }[]).map((c) => ({ name: c.name, passed: c.passed })) : [],
        durationMs: Number(last.durationMs ?? 0),
        astSummary: "",
      }
    : null;
  const messages: TutorMessage[] = mine
    .filter((e) => e.type === "hint_shown" || e.type === "student_reply")
    .map((e, i) => ({ id: i + 1, role: e.type === "hint_shown" ? "tutor" : "student", text: String(e.text ?? ""), proactive: e.trigger === "proactive" }));
  const askedAt = [...mine].reverse().find((e) => e.type === "help_pressed" || e.type === "student_reply")?.t;
  // A fire since the last episode started (the replay below rebuilds the episode but not a time-based fire).
  const lastEpisode = mine.map((e) => e.type).lastIndexOf("episode_started");
  const fire = [...mine.slice(Math.max(0, lastEpisode))].reverse().find((e) => e.type === "detector_fired");
  const lastFire = fire ? { key: String(fire.key), reason: fire.reason === "persistent" ? ("persistent" as const) : ("consecutive" as const) } : null;
  return { startedAt: start?.t, code: withCode?.code as string | undefined, history, lastRun, messages, askedAt, lastFire };
}

// Each check's result with the seeded bug it covers, so fix times can be computed per bug.
function checkResults(task: Task, r: RunResult) {
  return r.checks.map((c) => ({ name: c.name, bug: task.checks.find((k) => k.name === c.name)?.bug ?? null, passed: c.passed }));
}

function clock(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function Workspace(props: {
  task: Task;
  condition: Condition;
  logger: SessionLogger;
  runner: PythonRunner;
  pythonStatus: string;
  health: Health | null;
  blockLabel: string;
  researcherOpen: boolean;
  onToggleResearcher: () => void;
  onFinish: () => void;
}) {
  const { task, logger, runner } = props;
  const tutorEnabled = task.phase === "task";
  const [resumed] = useState(() => earlier(logger, task));
  const [code, setCode] = useState(resumed.code ?? task.starterCode);
  const [lastRun, setLastRun] = useState<RunResult | null>(resumed.lastRun);
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<RunHistoryItem[]>(resumed.history);
  const [messages, setMessages] = useState<TutorMessage[]>(resumed.messages);
  const [thinking, setThinking] = useState(false);
  const [override, setOverride] = useState<Condition | null>(null);
  // The detector picks up where it was by replaying this task's earlier runs (their events were already logged).
  const [replayed] = useState(() => {
    const d = new StruggleDetector(DEFAULT_DETECTOR_CONFIG);
    for (const h of resumed.history) d.onRun({ at: h.at, errorType: h.errorType, line: h.line, message: h.message ?? "" });
    // A fire from before the reload (for example the 180 s rule) is not repeated.
    if (resumed.lastFire && d.episode?.key === resumed.lastFire.key) d.markFired(resumed.lastFire.reason);
    return d;
  });
  const [episode, setEpisode] = useState<Episode | null>(replayed.episode);
  const [now, setNow] = useState(Date.now());
  const [finishing, setFinishing] = useState(false);
  const [, force] = useState(0);
  const startedAt = useRef(resumed.startedAt ?? Date.now());
  const detector = useRef(replayed);
  const msgId = useRef(resumed.messages.length + 1);
  const hintsPerError = useRef(new Map<string, number>());
  const finished = useRef(false);
  // The trigger of the tutor request in flight, if any.
  const inFlight = useRef<HintTrigger | null>(null);
  // When the student last pressed help or wrote to the tutor.
  const askedAt = useRef(resumed.askedAt ?? 0);
  // Episode key of a proactive hint that fired while another request was in flight.
  const pendingProactive = useRef<string | null>(null);
  const condition = override ?? props.condition;

  // Latest values for timers and async callbacks.
  const latest = useRef({ code, lastRun, history, messages, condition });
  latest.current = { code, lastRun, history, messages, condition };

  useEffect(() => {
    logger.context = { taskId: task.id, phase: task.phase, condition, block: props.blockLabel };
  }, [logger, task, condition, props.blockLabel]);

  useEffect(() => {
    logger.log("phase_start", { taskTitle: task.title, timeLimitSec: task.timeLimitSec, resumed: resumed.startedAt !== undefined });
    return logger.subscribe(() => force((n) => n + 1));
  }, [logger, task]);

  const askTutor = useCallback(
    async (trigger: HintTrigger, studentMessage?: string): Promise<void> => {
      const L = latest.current;
      if (inFlight.current || finished.current) return;
      inFlight.current = trigger;
      setThinking(true);
      // Logged with the phase the request was made in, even if it returns after Finish.
      const ctx = { ...logger.context };
      const errKey = L.lastRun?.error ? `${L.lastRun.error.type}@${L.lastRun.error.line}` : "no-error";
      const followUpIndex = hintsPerError.current.get(errKey) ?? 0;
      try {
        const r = await requestHint({
          trigger,
          taskTitle: task.title,
          taskPrompt: task.prompt,
          code: L.code,
          lastError: L.lastRun?.error ?? null,
          failingChecks: (L.lastRun?.checks ?? []).filter((c) => !c.passed).map((c) => c.name),
          history: L.history,
          astSummary: L.lastRun?.astSummary ?? "",
          conversation: L.messages.map((m) => ({ role: m.role, text: m.text })),
          studentMessage,
          followUpIndex,
        });
        if (finished.current) {
          logger.log("hint_discarded", { ...ctx, trigger, reason: "phase_ended", text: r.text, source: r.source, latencyMs: r.latencyMs });
          return;
        }
        hintsPerError.current.set(errKey, followUpIndex + 1);
        setMessages((ms) => [...ms, { id: msgId.current++, role: "tutor", text: r.text, proactive: trigger === "proactive" }]);
        logger.log("hint_shown", {
          ...ctx,
          trigger,
          text: r.text,
          source: r.source,
          provider: r.provider,
          model: r.model,
          latencyMs: r.latencyMs,
          toolCalls: r.toolCalls,
          guardrailRejections: r.guardrailRejections,
          judgeRejections: r.judgeRejections ?? 0,
          fallbackReason: r.fallbackReason ?? null,
        });
      } catch (e) {
        logger.log("hint_error", { ...ctx, trigger, message: String(e) });
        if (finished.current) return;
        setMessages((ms) => [
          ...ms,
          { id: msgId.current++, role: "tutor", text: "PIVOT can't reach its server right now. Check that the API server is running, then try again." },
        ]);
      } finally {
        inFlight.current = null;
        setThinking(false);
      }
      // A proactive hint that fired during this request is sent now, unless the error was fixed meanwhile.
      const waiting = pendingProactive.current;
      if (waiting && !finished.current) {
        pendingProactive.current = null;
        const ep = detector.current.episode;
        if (latest.current.condition !== "proactive") logger.log("proactive_cancelled", { key: waiting, reason: "condition_changed" });
        else if (ep?.key !== waiting) logger.log("proactive_cancelled", { key: waiting, reason: "episode_resolved" });
        else if (askedAt.current >= ep.firstSeenAt) logger.log("proactive_cancelled", { key: waiting, reason: "student_already_asked" });
        else await askTutor("proactive");
      }
    },
    [logger, task],
  );

  const handleDetector = useCallback(
    (events: DetectorEvent[]) => {
      if (finished.current) return; // the phase is over; phase_end has the final state
      for (const ev of events) {
        const ep = ev.episode;
        const base = { errorType: ep.errorType, line: ep.line, key: ep.key };
        if (ev.kind === "episode_started") logger.log("episode_started", base);
        if (ev.kind === "episode_resolved") logger.log("episode_resolved", { ...base, durationMs: ev.durationMs, resolvedBy: ev.resolvedBy, runCount: ep.runCount });
        if (ev.kind === "fired") {
          const silent = !tutorEnabled || latest.current.condition === "on-request";
          // The student is already talking to the tutor about this error, so the tutor
          // doesn't open a second conversation on its own.
          const asking = inFlight.current === "help" || inFlight.current === "reply";
          const skipped = !silent && (asking || askedAt.current >= ep.firstSeenAt);
          // If another proactive hint is still in flight, this one follows right after it.
          const deferred = !silent && !skipped && inFlight.current !== null;
          logger.log("detector_fired", {
            ...base,
            reason: ev.reason,
            silent,
            skipped: skipped ? "student_already_asked" : null,
            deferred,
            runCount: ep.runCount,
          });
          if (deferred) {
            // Only the newest deferred fire is sent; an older one waiting is cancelled.
            if (pendingProactive.current) logger.log("proactive_cancelled", { key: pendingProactive.current, reason: "superseded" });
            pendingProactive.current = ep.key;
          }
          else if (!silent && !skipped) void askTutor("proactive");
        }
      }
      setEpisode(detector.current.episode);
    },
    [askTutor, logger, tutorEnabled],
  );

  // Clock for the timer, and rule (2) of the detector.
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const evs = detector.current.tick(t);
      if (evs.length) handleDetector(evs);
    }, 1000);
    return () => clearInterval(id);
  }, [handleDetector]);

  // Editor snapshots, debounced.
  useEffect(() => {
    if (code === task.starterCode) return;
    const id = setTimeout(() => logger.log("edit_snapshot", { code, lines: code.split("\n").length }), 4000);
    return () => clearTimeout(id);
  }, [code, logger, task.starterCode]);

  const run = useCallback(async () => {
    if (running) return;
    setRunning(true);
    const code = latest.current.code; // the code that actually runs, even if the student keeps typing
    let r: RunResult;
    try {
      r = await runner.run(code, task.checks);
    } finally {
      setRunning(false);
    }
    if (finished.current) return; // Finish was pressed while this run was in flight; finish() did its own run
    setLastRun(r);
    const passed = r.checks.filter((c) => c.passed).length;
    const item: RunHistoryItem = {
      runId: r.runId,
      at: r.at,
      errorType: r.error?.type ?? null,
      line: r.error?.line ?? null,
      message: r.error?.message ?? null,
      checksPassed: passed,
      checksTotal: r.checks.length,
    };
    setHistory((h) => [...h, item]);
    latest.current.lastRun = r;
    latest.current.history = [...latest.current.history, item];
    // Which checks pass on each run gives the time to fix each bug (one check per seeded bug).
    logger.log("run", { ...item, checks: checkResults(task, r), durationMs: r.durationMs, stdout: r.stdout.slice(0, 2000), code });
    handleDetector(detector.current.onRun({ at: r.at, errorType: item.errorType, line: item.line, message: item.message ?? "" }));
  }, [running, runner, task, logger, handleDetector]);

  const finish = useCallback(async () => {
    if (finished.current) return;
    finished.current = true;
    setFinishing(true);
    if (pendingProactive.current) {
      logger.log("proactive_cancelled", { key: pendingProactive.current, reason: "phase_ended" });
      pendingProactive.current = null;
    }
    // The code and time at the moment Finish is pressed; the final check run happens after.
    const code = latest.current.code;
    const timeUsedSec = Math.round((Date.now() - startedAt.current) / 1000);
    let r: RunResult | null = null;
    try {
      r = await runner.run(code, task.checks);
    } catch {
      /* Python failed to load; the phase still ends and is logged without final checks */
    }
    logger.log("phase_end", {
      finalChecksPassed: r ? r.checks.filter((c) => c.passed).length : null,
      finalChecks: r ? checkResults(task, r) : [],
      checksTotal: task.checks.length,
      finalError: r ? r.error?.type ?? null : "run_failed",
      timeUsedSec,
      runs: latest.current.history.length,
      finalCode: code,
    });
    await logger.flush();
    props.onFinish();
  }, [runner, task, logger, props]);

  // Ctrl/Cmd+Enter runs the code.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void run();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run]);

  const remaining = task.timeLimitSec - (now - startedAt.current) / 1000;
  const passed = lastRun ? lastRun.checks.filter((c) => c.passed).length : 0;
  const errorLine = lastRun?.error?.line ?? null;
  const events = useMemo(() => logger.events.filter((e) => e.taskId === task.id), [logger.events.length, task.id]); // eslint-disable-line

  return (
    <div className={`ws${props.researcherOpen ? " ws--researcher" : ""}`}>
      <header className="bar">
        <div className="brand" title="Productive-failure Intervention Via On-time Tutoring">
          <span className="brand__mark" aria-hidden="true" />
          PIVOT
        </div>
        <div className="bar__task">
          {task.title}
          <span className="bar__phase">{task.phase === "task" ? "Debugging task" : "On your own"}</span>
        </div>
        <div className={`bar__timer${remaining <= 0 ? " is-over" : ""}`} aria-label="Time remaining">
          {remaining > 0 ? clock(remaining) : "Time is up"}
        </div>
        <button className="ghost" onClick={finish} disabled={finishing}>
          {task.phase === "task" ? "Finish task" : "Finish"}
        </button>
      </header>

      <main className="ws__main">
        <section className="work" aria-label="Task and code">
          <div className="spec">
            <h1>{task.title}</h1>
            <p>{task.prompt}</p>
          </div>
          <div className="editor">
            <CodeEditor value={code} onChange={setCode} errorLine={errorLine} />
          </div>
          <div className="runbar">
            <button className="run" onClick={run} disabled={running || props.pythonStatus !== "Ready"}>
              {running ? "Running…" : props.pythonStatus === "Ready" ? "Run" : "Loading Python…"}
            </button>
            <span className="runbar__hint">Ctrl/⌘ + Enter</span>
            {lastRun && (
              <span className={`checks-summary${passed === lastRun.checks.length ? " is-pass" : ""}`}>
                {passed} of {lastRun.checks.length} checks passing
              </span>
            )}
          </div>
          <div className="output" aria-live="polite">
            {!lastRun && <p className="output__empty">Press Run to see your program's output here.</p>}
            {lastRun && (
              <>
                {/* The error itself first, so it is visible without scrolling the traceback. */}
                {lastRun.error && (
                  <p className="error-head">
                    {lastRun.error.type}
                    {lastRun.error.message && `: ${lastRun.error.message}`}
                    {lastRun.error.line != null && ` (line ${lastRun.error.line})`}
                  </p>
                )}
                {lastRun.stdout && <pre className="stdout">{lastRun.stdout}</pre>}
                {lastRun.error && <pre className="trace">{lastRun.error.traceback}</pre>}
                <ul className="checks">
                  {lastRun.checks.map((c) => (
                    <li key={c.name} className={c.passed ? "ok" : "fail"}>
                      <span aria-hidden="true">{c.passed ? "✓" : "✗"}</span> {c.name}
                      {!c.passed && c.detail && <span className="detail"> ({c.detail})</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>

        <TutorPanel
          enabled={tutorEnabled}
          messages={messages}
          thinking={thinking}
          onHelp={() => {
            askedAt.current = Date.now();
            logger.log("help_pressed");
            void askTutor("help");
          }}
          onReply={(text) => {
            askedAt.current = Date.now();
            setMessages((ms) => [...ms, { id: msgId.current++, role: "student", text }]);
            logger.log("student_reply", { text });
            latest.current.messages = [...latest.current.messages, { id: -1, role: "student", text }];
            void askTutor("reply", text);
          }}
          onDismiss={(id) => {
            setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, dismissed: true } : m)));
            logger.log("hint_dismissed", { messageId: id });
          }}
        />

        {props.researcherOpen && (
          <ResearcherPanel
            condition={condition}
            overridden={override !== null}
            onConditionChange={(c) => {
              setOverride(c);
              logger.log("condition_override", { from: condition, to: c });
            }}
            episode={episode}
            config={DEFAULT_DETECTOR_CONFIG}
            now={now}
            health={props.health}
            pythonStatus={props.pythonStatus}
            events={events}
            onExport={() => logger.exportJson()}
            onClose={props.onToggleResearcher}
            participantId={logger.pid}
            blockLabel={props.blockLabel}
          />
        )}
      </main>
    </div>
  );
}

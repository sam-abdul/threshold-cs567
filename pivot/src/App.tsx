import { useEffect, useMemo, useRef, useState } from "react";
import { SEQUENCES, TASKS } from "../shared/tasks";
import { fetchHealth, type Health } from "./lib/api";
import { SessionLogger } from "./lib/logger";
import { PythonRunner } from "./lib/pythonRunner";
import { Workspace } from "./components/Workspace";
import { DoneScreen, InterstitialScreen, SetupScreen, TlxScreen } from "./components/Screens";

// Session flow (paper, Section 4.4): for each of the two blocks,
// debugging task (with tutor) -> NASA-TLX -> transfer item (tutor off).
let sharedRunner: PythonRunner | null = null;
function getRunner(): PythonRunner {
  sharedRunner ??= new PythonRunner();
  return sharedRunner;
}

// Where the session is, saved so a reload can resume instead of starting over.
const PROGRESS_KEY = "pivot-progress";
interface Progress {
  pid: string;
  seq: string;
  step: Step;
}
function loadProgress(): Progress | null {
  try {
    const p = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "null") as Progress | null;
    return p && p.pid && SEQUENCES[p.seq] && p.step && p.step.kind !== "setup" && p.step.kind !== "done" ? p : null;
  } catch {
    return null;
  }
}
function describeStep(step: Step): string {
  if (step.kind === "setup" || step.kind === "done") return step.kind;
  const part = `Part ${step.block + 1}`;
  if (step.kind === "intro") return `${part}, before the debugging task`;
  if (step.kind === "task") return `${part}, debugging task`;
  if (step.kind === "tlx") return `${part}, questionnaire`;
  return `${part}, on-your-own task`;
}

type Step =
  | { kind: "setup" }
  | { kind: "intro"; block: number }
  | { kind: "task"; block: number }
  | { kind: "tlx"; block: number }
  | { kind: "transfer-intro"; block: number }
  | { kind: "transfer"; block: number }
  | { kind: "done" };

export default function App() {
  const [step, setStep] = useState<Step>({ kind: "setup" });
  const [pid, setPid] = useState("");
  const [seq, setSeq] = useState("1");
  const [health, setHealth] = useState<Health | null>(null);
  const [pythonStatus, setPythonStatus] = useState("Loading");
  const [researcherOpen, setResearcherOpen] = useState(false);
  const loggerRef = useRef<SessionLogger | null>(null);
  const [saved] = useState(loadProgress);

  const runner = useMemo(() => getRunner(), []);
  useEffect(() => {
    runner.onStatus = (s, msg) => setPythonStatus(s === "ready" ? "Ready" : s === "loading" ? "Loading" : `Error: ${msg}`);
    runner.whenReady().then(() => setPythonStatus("Ready")).catch(() => {});
  }, [runner]);

  // The API server can start a moment after the page loads, so keep asking until it answers.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = () =>
      void fetchHealth().then((h) => {
        if (stopped) return;
        if (h) setHealth(h);
        else timer = setTimeout(check, 2000);
      });
    check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (step.kind === "setup") return;
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ pid, seq, step } satisfies Progress));
    } catch {
      /* storage unavailable; resume will not be offered */
    }
  }, [pid, seq, step]);

  // If the session started before the API server answered, record the tutor model once it does.
  useEffect(() => {
    if (health && loggerRef.current) loggerRef.current.log("tutor_status", { tutor: health });
  }, [health]);

  // The session ends when the last transfer task is finished, whether or not the log is exported.
  useEffect(() => {
    if (step.kind === "done") loggerRef.current?.log("session_end");
  }, [step.kind]);

  // The researcher view is opened with Alt/Option + Shift + R, so participants don't see a button for it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.code === "KeyR" && !e.repeat) {
        e.preventDefault();
        setResearcherOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const firstToggle = useRef(true);
  useEffect(() => {
    if (firstToggle.current) {
      firstToggle.current = false;
      return;
    }
    loggerRef.current?.log("researcher_view", { open: researcherOpen });
  }, [researcherOpen]);

  const blocks = SEQUENCES[seq].blocks;
  const logger = loggerRef.current;

  if (step.kind === "setup") {
    return (
      <SetupScreen
        resume={
          saved && {
            label: `${saved.pid}: ${describeStep(saved.step)}`,
            onResume: () => {
              setPid(saved.pid);
              setSeq(saved.seq);
              loggerRef.current = new SessionLogger(saved.pid);
              loggerRef.current.log("session_resumed", { sequence: saved.seq, step: saved.step, tutor: health });
              setStep(saved.step);
            },
          }
        }
        onStart={(p, s) => {
          if (
            SessionLogger.hasSaved(p) &&
            !window.confirm(`This browser already has a session log for ${p}. Start a new session under the same ID? The earlier events are kept.`)
          )
            return;
          setPid(p);
          setSeq(s);
          loggerRef.current = new SessionLogger(p);
          loggerRef.current.log("session_start", { sequence: s, sequenceLabel: SEQUENCES[s].label, tutor: health });
          setStep({ kind: "intro", block: 0 });
        }}
      />
    );
  }
  if (!logger) return null;

  if (step.kind === "intro") {
    const b = blocks[step.block];
    return (
      <InterstitialScreen
        title={step.block === 0 ? "Part 1" : "Part 2"}
        body={`You'll fix the bugs in a short Python program. PIVOT, a tutor, is available on the right side of the screen. ${b.condition === "proactive" ? "It may step in with a question if you seem stuck, and you can also ask it for a hint." : "Press “Ask for a hint” whenever you'd like its help."} It will never write code for you.`}
        action="Start the task"
        onGo={() => setStep({ kind: "task", block: step.block })}
      />
    );
  }
  if (step.kind === "task" || step.kind === "transfer") {
    const b = blocks[step.block];
    const task = step.kind === "task" ? TASKS[b.taskId] : TASKS[`${b.taskId}-transfer`];
    return (
      <Workspace
        key={`${step.kind}-${step.block}`}
        task={task}
        condition={b.condition}
        logger={logger}
        runner={runner}
        pythonStatus={pythonStatus}
        health={health}
        blockLabel={`${step.block + 1} of 2`}
        researcherOpen={researcherOpen}
        onToggleResearcher={() => setResearcherOpen((o) => !o)}
        onFinish={() => setStep(step.kind === "task" ? { kind: "tlx", block: step.block } : step.block === 0 ? { kind: "intro", block: 1 } : { kind: "done" })}
      />
    );
  }
  if (step.kind === "tlx") {
    return (
      <TlxScreen
        onSubmit={(scores, moved) => {
          // One record per block: pid and the timestamp (t, iso) come from the logger; raw scores only.
          logger.log("nasa_tlx", {
            block: step.block + 1,
            taskId: blocks[step.block].taskId,
            phase: "tlx",
            condition: blocks[step.block].condition,
            scores,
            moved,
          });
          setStep({ kind: "transfer-intro", block: step.block });
        }}
      />
    );
  }
  if (step.kind === "transfer-intro") {
    return (
      <InterstitialScreen
        title="On your own"
        body="Next is a shorter program with the same kinds of bugs. The tutor is turned off for this part. You have 7 minutes."
        action="Start"
        onGo={() => setStep({ kind: "transfer", block: step.block })}
      />
    );
  }
  return (
    <DoneScreen
      onExport={() => {
        logger.log("log_exported");
        logger.exportJson();
      }}
    />
  );
}

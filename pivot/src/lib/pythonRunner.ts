// Main-thread wrapper around the Pyodide worker, with a run timeout for
// infinite loops (common in CS1). On timeout the worker is restarted.
import type { Check } from "../../shared/tasks";
import type { RunResult } from "../../shared/types";

const RUN_TIMEOUT_MS = 5000;

export class PythonRunner {
  private worker!: Worker;
  private ready!: Promise<void>;
  private nextId = 1;
  private runCounter = 0;
  onStatus: (s: "loading" | "ready" | "error", msg?: string) => void = () => {};

  constructor() {
    this.spawn();
  }

  private spawn() {
    this.worker = new Worker(new URL("./python.worker.ts", import.meta.url), { type: "module" });
    this.onStatus("loading");
    this.ready = new Promise((resolve, reject) => {
      const onMsg = (ev: MessageEvent) => {
        if (ev.data?.type === "ready") {
          this.worker.removeEventListener("message", onMsg);
          this.onStatus("ready");
          resolve();
        } else if (ev.data?.type === "boot-error") {
          this.onStatus("error", ev.data.message);
          reject(new Error(ev.data.message));
        }
      };
      this.worker.addEventListener("message", onMsg);
    });
  }

  whenReady() {
    return this.ready;
  }

  async run(code: string, checks: Check[]): Promise<RunResult> {
    await this.ready;
    const id = this.nextId++;
    const runId = ++this.runCounter;
    const at = Date.now();
    return new Promise<RunResult>((resolve) => {
      const timer = setTimeout(() => {
        this.worker.removeEventListener("message", onMsg);
        this.worker.terminate();
        this.spawn();
        resolve({
          runId,
          at,
          stdout: "",
          error: { type: "Timeout", message: `Your program ran for more than ${RUN_TIMEOUT_MS / 1000} seconds and was stopped.`, line: null, traceback: "Timeout: the program did not finish (is a loop running forever?)" },
          checks: checks.map((c) => ({ name: c.name, passed: false, detail: "Not run (program timed out)" })),
          durationMs: RUN_TIMEOUT_MS,
          astSummary: "",
        });
      }, RUN_TIMEOUT_MS);
      const onMsg = (ev: MessageEvent) => {
        if (ev.data?.type !== "result" || ev.data.id !== id) return;
        clearTimeout(timer);
        this.worker.removeEventListener("message", onMsg);
        const r = ev.data.result;
        resolve({ runId, at, stdout: ev.data.stdout, error: r.error, checks: r.checks, durationMs: Math.round(ev.data.durationMs), astSummary: r.ast });
      };
      this.worker.addEventListener("message", onMsg);
      this.worker.postMessage({ id, code, checks: JSON.stringify(checks) });
    });
  }
}

/// <reference lib="webworker" />
// Web Worker that hosts Pyodide so student code never freezes the page.
// The main thread terminates and restarts this worker if a run times out.
import harness from "./harness.py?raw";

type Msg = { id: number; code: string; checks: string };
let pyReady: Promise<any> | null = null;
let stdout: string[] = [];

async function boot() {
  const url = new URL("/pyodide/pyodide.mjs", self.location.origin).href;
  const { loadPyodide } = await import(/* @vite-ignore */ url);
  const py = await loadPyodide({ indexURL: new URL("/pyodide/", self.location.origin).href });
  py.setStdout({ batched: (s: string) => stdout.push(s) });
  py.setStderr({ batched: (s: string) => stdout.push(s) });
  py.runPython(harness);
  return py;
}

pyReady = boot();
pyReady
  .then(() => postMessage({ type: "ready" }))
  .catch((e) => postMessage({ type: "boot-error", message: String(e) }));

self.onmessage = async (ev: MessageEvent<Msg>) => {
  const { id, code, checks } = ev.data;
  const py = await pyReady;
  stdout = [];
  const started = performance.now();
  try {
    const fn = py.globals.get("pivot_run");
    const json: string = fn(code, checks);
    fn.destroy?.();
    postMessage({ type: "result", id, result: JSON.parse(json), stdout: stdout.join("\n"), durationMs: performance.now() - started });
  } catch (e) {
    postMessage({ type: "result", id, result: { error: { type: "InternalError", message: String(e), line: null, traceback: String(e) }, checks: [], ast: "" }, stdout: stdout.join("\n"), durationMs: performance.now() - started });
  }
};

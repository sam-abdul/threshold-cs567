// Session event log. Every event is kept in memory, mirrored to localStorage,
// and sent in batches to the API server, which appends it to
// logs/<participant>.jsonl. Firestore can replace the server sink later.
//
// Events stay queued (and saved in localStorage) until the server acknowledges
// them, so a server outage or a page reload does not lose them. Each event has
// an id (`<sid>-<n>`) so a batch that is sent twice is written once. Other
// participants' local copies are dropped once the server has all of their
// events, so localStorage (about 5 MB, roughly 9 sessions) never fills up.

export interface LogEvent {
  t: number;
  iso: string;
  pid: string;
  sid: string; // one id per page load, so a resumed session can be told apart
  id: string;
  type: string;
  [k: string]: unknown;
}

// fetch() with keepalive (used while the page unloads) rejects bodies over 64 KiB.
const MAX_BATCH_BYTES = 48_000;

function load(key: string): LogEvent[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export class SessionLogger {
  readonly events: LogEvent[];
  private pending: LogEvent[];
  private sending: Promise<void> | null = null;
  private n = 0;
  private listeners = new Set<() => void>();
  readonly sid = Math.random().toString(36).slice(2, 10);
  context: Record<string, unknown> = {};

  constructor(public pid: string) {
    SessionLogger.dropSentLogs(pid);
    // Keep anything an earlier page load of this participant left behind.
    this.events = load(`pivot-log-${pid}`);
    this.pending = load(`pivot-pending-${pid}`);
    setInterval(() => {
      if (!this.sending) void this.flush();
    }, 3000);
    window.addEventListener("pagehide", () => this.flushOnUnload());
    if (this.pending.length) void this.flush();
  }

  /** Removes other participants' local logs whose events have all reached the server. */
  private static dropSentLogs(keep: string): void {
    try {
      const pids: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith("pivot-log-")) pids.push(k.slice("pivot-log-".length));
      }
      for (const p of pids) {
        if (p === keep || load(`pivot-pending-${p}`).length > 0) continue;
        localStorage.removeItem(`pivot-log-${p}`);
        localStorage.removeItem(`pivot-pending-${p}`);
      }
    } catch {
      /* storage unavailable */
    }
  }

  /** True if this browser already holds events for the participant from an earlier page load. */
  static hasSaved(pid: string): boolean {
    return load(`pivot-log-${pid}`).length > 0;
  }

  log(type: string, data: Record<string, unknown> = {}): LogEvent {
    const now = Date.now();
    const ev: LogEvent = {
      t: now,
      iso: new Date(now).toISOString(),
      pid: this.pid,
      sid: this.sid,
      id: `${this.sid}-${++this.n}`,
      type,
      ...this.context,
      ...data,
    };
    this.events.push(ev);
    this.pending.push(ev);
    this.save();
    this.listeners.forEach((l) => l());
    return ev;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Sends everything queued; resolves once the server has it or a send fails (retried later). */
  flush(): Promise<void> {
    if (this.sending) return this.sending.then(() => this.flush());
    if (this.pending.length === 0) return Promise.resolve();
    this.sending = this.sendAll().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private async sendAll(): Promise<void> {
    while (this.pending.length) {
      const batch = this.nextBatch();
      try {
        const res = await this.post(batch, false);
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        return; // still queued; the next flush retries
      }
      // Only events are appended while a send is in flight, so the batch is still the queue's head.
      this.pending = this.pending.slice(batch.length);
      this.save();
    }
  }

  private flushOnUnload(): void {
    if (this.pending.length === 0) return;
    // Best effort: the queue is also saved in localStorage and is resent on the next load.
    void this.post(this.nextBatch(), true).catch(() => {});
  }

  private nextBatch(): LogEvent[] {
    const batch: LogEvent[] = [];
    let bytes = 0;
    for (const ev of this.pending) {
      const size = JSON.stringify(ev).length + 1;
      if (batch.length > 0 && bytes + size > MAX_BATCH_BYTES) break;
      batch.push(ev);
      bytes += size;
    }
    return batch;
  }

  private post(events: LogEvent[], keepalive: boolean): Promise<Response> {
    return fetch("/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participantId: this.pid, events }),
      keepalive,
    });
  }

  private save(): void {
    try {
      // The unsent queue first: it is small and is what a reload needs.
      localStorage.setItem(`pivot-pending-${this.pid}`, JSON.stringify(this.pending));
      localStorage.setItem(`pivot-log-${this.pid}`, JSON.stringify(this.events));
    } catch {
      /* storage unavailable; the server copy and export still work */
    }
  }

  exportJson(): void {
    const blob = new Blob([JSON.stringify(this.events, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pivot-${this.pid}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

}

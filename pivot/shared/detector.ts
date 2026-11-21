// Struggle detector (paper, Section 3): a student is "thrashing" when
//   (1) the same exception type recurs at the same source line on
//       `consecutiveRuns` consecutive runs, or
//   (2) the same unresolved exception persists for `persistSeconds`
//       across at least `persistMinRuns` runs.
// It adapts the repeated-error idea behind Jadud's error quotient to online use.
// In the on-request (control) condition it still runs, silently, so the
// manipulation check can compare thrashing episodes across conditions.

export interface DetectorConfig {
  consecutiveRuns: number;
  persistSeconds: number;
  persistMinRuns: number;
}

export const DEFAULT_DETECTOR_CONFIG: DetectorConfig = {
  consecutiveRuns: 3,
  persistSeconds: 180,
  persistMinRuns: 2,
};

export interface Episode {
  key: string; // "<ExceptionType>@<line>"
  errorType: string;
  line: number | null;
  message: string;
  firstSeenAt: number;
  lastSeenAt: number;
  runCount: number;
  consecutive: number;
  fired: boolean;
  firedReason?: "consecutive" | "persistent";
}

export type DetectorEvent =
  | { kind: "episode_started"; episode: Episode }
  | { kind: "episode_resolved"; episode: Episode; durationMs: number; resolvedBy: "fixed" | "different_error" }
  | { kind: "fired"; episode: Episode; reason: "consecutive" | "persistent" };

export interface RunOutcome {
  at: number;
  errorType: string | null;
  line: number | null;
  message?: string;
}

export class StruggleDetector {
  private current: Episode | null = null;
  constructor(public config: DetectorConfig = DEFAULT_DETECTOR_CONFIG) {}

  get episode(): Episode | null {
    return this.current ? { ...this.current } : null;
  }

  reset(): void {
    this.current = null;
  }

  /** After a page reload: the current episode already fired before the reload, so it must not fire again. */
  markFired(reason: "consecutive" | "persistent"): void {
    if (this.current && !this.current.fired) {
      this.current.fired = true;
      this.current.firedReason = reason;
    }
  }

  onRun(run: RunOutcome): DetectorEvent[] {
    const events: DetectorEvent[] = [];
    if (!run.errorType) {
      if (this.current) {
        events.push({
          kind: "episode_resolved",
          episode: { ...this.current },
          durationMs: run.at - this.current.firstSeenAt,
          resolvedBy: "fixed",
        });
        this.current = null;
      }
      return events;
    }

    const key = `${run.errorType}@${run.line ?? "?"}`;
    if (this.current && this.current.key === key) {
      this.current.runCount += 1;
      this.current.consecutive += 1;
      this.current.lastSeenAt = run.at;
    } else {
      if (this.current) {
        events.push({
          kind: "episode_resolved",
          episode: { ...this.current },
          durationMs: run.at - this.current.firstSeenAt,
          resolvedBy: "different_error",
        });
      }
      this.current = {
        key,
        errorType: run.errorType,
        line: run.line,
        message: run.message ?? "",
        firstSeenAt: run.at,
        lastSeenAt: run.at,
        runCount: 1,
        consecutive: 1,
        fired: false,
      };
      events.push({ kind: "episode_started", episode: { ...this.current } });
    }

    const fire = this.checkFire(run.at);
    if (fire) events.push(fire);
    return events;
  }

  /** Call periodically so rule (2) can fire while the student is thinking. */
  tick(now: number): DetectorEvent[] {
    const fire = this.checkFire(now);
    return fire ? [fire] : [];
  }

  private checkFire(now: number): DetectorEvent | null {
    const ep = this.current;
    if (!ep || ep.fired) return null;
    let reason: "consecutive" | "persistent" | null = null;
    if (ep.consecutive >= this.config.consecutiveRuns) reason = "consecutive";
    else if (
      ep.runCount >= this.config.persistMinRuns &&
      now - ep.firstSeenAt >= this.config.persistSeconds * 1000
    )
      reason = "persistent";
    if (!reason) return null;
    ep.fired = true;
    ep.firedReason = reason;
    return { kind: "fired", episode: { ...ep }, reason };
  }
}

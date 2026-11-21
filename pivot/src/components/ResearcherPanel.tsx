import type { Condition } from "../../shared/types";
import type { DetectorConfig, Episode } from "../../shared/detector";
import type { Health } from "../lib/api";
import type { LogEvent } from "../lib/logger";

function describe(ev: LogEvent): string {
  const d = ev as Record<string, any>;
  switch (ev.type) {
    case "run":
      return d.errorType ? `Run ${d.runId}: ${d.errorType} on line ${d.line ?? "?"}` : `Run ${d.runId}: no exception, ${d.checksPassed}/${d.checksTotal} checks`;
    case "episode_started":
      return `Episode started: ${d.errorType} on line ${d.line ?? "?"}`;
    case "episode_resolved":
      return `Episode resolved (${d.resolvedBy}) after ${Math.round(d.durationMs / 1000)} s`;
    case "detector_fired":
      return `Detector fired: ${d.reason === "consecutive" ? "3 runs in a row" : "3 minutes unresolved"}${d.silent ? " (silent, control)" : d.skipped ? " (skipped, student already asked)" : ""}`;
    case "hint_shown":
      return `Tutor (${d.trigger}, ${d.source}, ${d.latencyMs} ms)`;
    case "help_pressed":
      return "Help button pressed";
    case "hint_dismissed":
      return "Proactive hint dismissed";
    case "student_reply":
      return "Student replied";
    case "condition_override":
      return `Condition set to ${d.to} (demo override)`;
    default:
      return ev.type.replace(/_/g, " ");
  }
}

export function ResearcherPanel(props: {
  condition: Condition;
  overridden: boolean;
  onConditionChange: (c: Condition) => void;
  episode: Episode | null;
  config: DetectorConfig;
  now: number;
  health: Health | null;
  pythonStatus: string;
  events: LogEvent[];
  onExport: () => void;
  onClose: () => void;
  participantId: string;
  blockLabel: string;
}) {
  const ep = props.episode;
  const seconds = ep ? Math.max(0, (props.now - ep.firstSeenAt) / 1000) : 0;
  const timeFrac = Math.min(1, seconds / props.config.persistSeconds);
  return (
    <aside className="researcher" aria-label="Researcher view">
      <div className="events__head">
        <h2 className="researcher__title">Researcher view</h2>
        <button onClick={props.onClose} title="Alt/Option + Shift + R">
          Close
        </button>
      </div>
      <dl className="facts">
        <div><dt>Participant</dt><dd>{props.participantId}</dd></div>
        <div><dt>Block</dt><dd>{props.blockLabel}</dd></div>
        <div><dt>Tutor model</dt><dd>{props.health ? `${props.health.provider} (${props.health.model}${props.health.judgeModel ? `; check: ${props.health.judgeModel}` : ""})` : "API server not reachable"}</dd></div>
        <div><dt>Python</dt><dd>{props.pythonStatus}</dd></div>
      </dl>

      <fieldset className="condition">
        <legend>Condition</legend>
        {(["proactive", "on-request"] as Condition[]).map((c) => (
          <label key={c} className={props.condition === c ? "is-on" : ""}>
            <input type="radio" name="condition" checked={props.condition === c} onChange={() => props.onConditionChange(c)} />
            {c === "proactive" ? "Proactive (treatment)" : "On-request (control)"}
          </label>
        ))}
        {props.overridden && <p className="hint">Overridden for this demo; logged.</p>}
      </fieldset>

      <section className="gauge" aria-label="Struggle detector">
        <h3>Struggle detector</h3>
        <p className="gauge__status">
          {!ep
            ? "No active error."
            : ep.fired
              ? `Fired on ${ep.errorType}, line ${ep.line ?? "?"} (${ep.firedReason === "consecutive" ? "runs in a row" : "time"})${props.condition === "on-request" ? ", silently" : ""}.`
              : `Watching ${ep.errorType} on line ${ep.line ?? "?"}.`}
        </p>
        <div className="gauge__row">
          <span>Same error, runs in a row</span>
          <div className="segments" role="img" aria-label={`${ep?.consecutive ?? 0} of ${props.config.consecutiveRuns}`}>
            {Array.from({ length: props.config.consecutiveRuns }, (_, i) => (
              <span key={i} className={i < (ep?.consecutive ?? 0) ? "seg is-filled" : "seg"} />
            ))}
          </div>
        </div>
        <div className="gauge__row">
          <span>
            Time unresolved ({Math.floor(seconds)} / {props.config.persistSeconds} s, {ep?.runCount ?? 0} runs)
          </span>
          <div className="timebar"><div style={{ width: `${timeFrac * 100}%` }} /></div>
        </div>
      </section>

      <section className="events" aria-label="Event log">
        <div className="events__head">
          <h3>Event log</h3>
          <button onClick={props.onExport}>Export JSON</button>
        </div>
        <ol reversed>
          {props.events.slice(-14).reverse().map((e, i) => (
            <li key={e.t + "-" + i}>
              <time>{new Date(e.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
              {describe(e)}
            </li>
          ))}
        </ol>
      </section>
    </aside>
  );
}

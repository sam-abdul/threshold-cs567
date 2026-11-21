import { useState } from "react";
import { SEQUENCES } from "../../shared/tasks";

export function SetupScreen(props: {
  onStart: (pid: string, sequence: string) => void;
  resume: { label: string; onResume: () => void } | null;
}) {
  const [pid, setPid] = useState("P01");
  const [seq, setSeq] = useState("1");
  return (
    <div className="screen">
      <div className="screen__card screen__card--setup">
        <div className="brand brand--large">
          <span className="brand__mark" aria-hidden="true" />
          PIVOT
        </div>
        <p className="screen__lede">Productive-failure Intervention Via On-time Tutoring</p>
        {props.resume && (
          <div className="field">
            <p>
              Unfinished session in this browser: <strong>{props.resume.label}</strong>
            </p>
            <button className="primary" onClick={props.resume.onResume}>
              Resume session
            </button>
          </div>
        )}
        <label className="field">
          Participant ID
          <input value={pid} onChange={(e) => setPid(e.target.value.toUpperCase())} />
        </label>
        <label className="field">
          Counterbalancing sequence
          <select value={seq} onChange={(e) => setSeq(e.target.value)}>
            {Object.entries(SEQUENCES).map(([k, v]) => (
              <option key={k} value={k}>
                {k}. {v.label}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" disabled={!pid.trim()} onClick={() => props.onStart(pid.trim(), seq)}>
          Start session
        </button>
      </div>
    </div>
  );
}

const TLX: [string, string, string, string][] = [
  ["mental", "Mental demand", "How mentally demanding was the task?", "Very low|Very high"],
  ["physical", "Physical demand", "How physically demanding was the task?", "Very low|Very high"],
  ["temporal", "Temporal demand", "How hurried or rushed was the pace of the task?", "Very low|Very high"],
  ["performance", "Performance", "How successful were you in accomplishing what you were asked to do?", "Perfect|Failure"],
  ["effort", "Effort", "How hard did you have to work to accomplish your level of performance?", "Very low|Very high"],
  ["frustration", "Frustration", "How insecure, discouraged, irritated, stressed, and annoyed were you?", "Very low|Very high"],
];

// Raw NASA-TLX: six 0-100 scales in steps of 5 (21 points), stored as shown (performance: 0 = Perfect,
// 100 = Failure), unweighted. Sliders start at 50, so each must be moved once before Continue works.
export function TlxScreen(props: { onSubmit: (scores: Record<string, number>, moved: Record<string, boolean>) => void }) {
  const [scores, setScores] = useState<Record<string, number>>(Object.fromEntries(TLX.map(([k]) => [k, 50])));
  const [moved, setMoved] = useState<Record<string, boolean>>(Object.fromEntries(TLX.map(([k]) => [k, false])));
  const [tried, setTried] = useState(false);
  const left = TLX.filter(([k]) => !moved[k]).length;
  return (
    <div className="screen">
      <div className="screen__card screen__card--wide">
        <h1>How did that task feel?</h1>
        <p>Move each slider to describe the task you just finished (NASA-TLX).</p>
        {TLX.map(([key, name, question, ends]) => {
          const [lo, hi] = ends.split("|");
          return (
            <label key={key} className="tlx">
              <span className="tlx__head">
                <span className="tlx__name">{name}</span>
                {/* The chosen value, shown once the slider has been moved. */}
                <span className="tlx__value">{moved[key] ? scores[key] : "–"}</span>
              </span>
              <span className="tlx__q">{question}</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={scores[key]}
                onChange={(e) => {
                  setScores((s) => ({ ...s, [key]: Number(e.target.value) }));
                  setMoved((m) => ({ ...m, [key]: true }));
                }}
              />
              {/* 21 tick marks (20 equal intervals, taller at the middle), numbered every 10. */}
              <span className="tlx__ticks" aria-hidden="true">
                {Array.from({ length: 21 }, (_, i) => (
                  <i key={i} className={i === 10 ? "is-mid" : undefined} />
                ))}
              </span>
              <span className="tlx__nums" aria-hidden="true">
                {Array.from({ length: 11 }, (_, i) => (
                  <span key={i} style={{ left: `calc(7px + (100% - 14px) * ${i / 10})` }}>
                    {i * 10}
                  </span>
                ))}
              </span>
              <span className="tlx__ends">
                <span>{lo}</span>
                <span>{hi}</span>
              </span>
            </label>
          );
        })}
        {/* aria-disabled rather than disabled, so pressing it early can explain what's missing. */}
        <button
          className="primary"
          aria-disabled={left > 0}
          aria-describedby={tried && left > 0 ? "tlx-left" : undefined}
          onClick={() => (left > 0 ? setTried(true) : props.onSubmit(scores, moved))}
        >
          Continue
        </button>
        {tried && left > 0 && (
          <p id="tlx-left" className="tlx__left" role="alert">
            Please move each slider ({left} left).
          </p>
        )}
      </div>
    </div>
  );
}

export function InterstitialScreen(props: { title: string; body: string; action: string; onGo: () => void }) {
  return (
    <div className="screen">
      <div className="screen__card">
        <h1>{props.title}</h1>
        <p>{props.body}</p>
        <button className="primary" onClick={props.onGo}>
          {props.action}
        </button>
      </div>
    </div>
  );
}

export function DoneScreen(props: { onExport: () => void }) {
  return (
    <div className="screen">
      <div className="screen__card">
        <h1>Session complete</h1>
        <p>Thank you for taking part. The researcher will now ask you a few questions about your experience.</p>
        <button className="ghost" onClick={props.onExport}>
          Export session log (JSON)
        </button>
      </div>
    </div>
  );
}

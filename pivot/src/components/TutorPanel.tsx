import { useEffect, useRef, useState } from "react";

export interface TutorMessage {
  id: number;
  role: "tutor" | "student";
  text: string;
  proactive?: boolean;
  dismissed?: boolean;
}

export function TutorPanel(props: {
  enabled: boolean;
  messages: TutorMessage[];
  thinking: boolean;
  onHelp: () => void;
  onReply: (text: string) => void;
  onDismiss: (id: number) => void;
}) {
  const [draft, setDraft] = useState("");
  // Keep the newest message (or the "reading your code" line) in view.
  const thread = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [props.messages.length, props.thinking]);
  if (!props.enabled) {
    return (
      <aside className="tutor tutor--off" aria-label="Tutor">
        <h2 className="tutor__title">Tutor</h2>
        <p className="tutor__off">The tutor is turned off for this part. Work through the bugs on your own.</p>
      </aside>
    );
  }
  const hasTutorTurn = props.messages.some((m) => m.role === "tutor");
  const send = () => {
    const t = draft.trim();
    if (!t) return;
    setDraft("");
    props.onReply(t);
  };
  return (
    <aside className="tutor" aria-label="Tutor">
      <h2 className="tutor__title">PIVOT</h2>
      <div className="tutor__thread" aria-live="polite" ref={thread}>
        {props.messages.length === 0 && !props.thinking && (
          <p className="tutor__empty">
            PIVOT asks questions to help you find bugs yourself. It won't write code for you.
          </p>
        )}
        {props.messages.map((m) =>
          m.role === "tutor" ? (
            <div key={m.id} className={`note${m.proactive ? " note--proactive" : ""}${m.dismissed ? " note--dismissed" : ""}`}>
              <p className="note__text">{m.text}</p>
              {m.proactive && !m.dismissed && (
                <button className="note__dismiss" onClick={() => props.onDismiss(m.id)}>
                  Dismiss
                </button>
              )}
            </div>
          ) : (
            <p key={m.id} className="student-turn">
              {m.text}
            </p>
          ),
        )}
        {props.thinking && <p className="tutor__thinking">PIVOT is reading your code…</p>}
      </div>
      <div className="tutor__actions">
        {hasTutorTurn && (
          <div className="reply">
            <label htmlFor="reply" className="visually-hidden">
              Reply to PIVOT
            </label>
            <input
              id="reply"
              value={draft}
              placeholder="Reply to PIVOT"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && send()}
              disabled={props.thinking}
            />
            <button onClick={send} disabled={props.thinking || !draft.trim()}>
              Send
            </button>
          </div>
        )}
        <button className="help" onClick={props.onHelp} disabled={props.thinking}>
          Ask for a hint
        </button>
      </div>
    </aside>
  );
}

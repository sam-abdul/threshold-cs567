# PIVOT

**Productive-failure Intervention Via On-time Tutoring.** This is a prototype of a proactive, agentic tutor for novice Python programmers, built for the CS567 project *Knowing When to Interrupt* (Samuel Abdullahi Abeeb, Colorado State University).

When a student keeps failing on the same runtime error, PIVOT notices and opens a Socratic dialogue on its own. It reads the student's code to decide when and where to help. It answers general Python questions and guides with questions, but it never gives the fix and never writes code.

## Run it

You need Node.js 20 or newer.

```bash
npm install                 # also copies the Python runtime into public/pyodide
cp .env.example .env        # then paste your OpenAI API key into .env
npm run dev                 # starts the app (5173) and the API server (8787)
```

Open http://localhost:5173. With no API key, PIVOT still runs, using built-in offline questions, and the researcher view shows `offline (offline-templates)`.

PIVOT uses OpenAI. `LLM_PROVIDER` in `.env` switches between the model and offline mode:

| `LLM_PROVIDER` | Model (default) | Key needed |
|---|---|---|
| `openai` | `gpt-5.5` (tutor), `gpt-5-mini` (fix check) | `OPENAI_API_KEY` |
| `offline` | built-in question templates | none |

## What the prototype does (paper, Section 3)

- **Python runs in the browser.** Student code runs in a Web Worker using Pyodide. The worker captures each run's output and the first exception: its type, message, and line in `main.py`. Runs are stopped after 5 seconds, which catches infinite loops.
- **Struggle detector** (`shared/detector.ts`). It fires when the same exception type recurs at the same line on 3 consecutive runs, or when the same unresolved exception persists for 180 seconds across at least 2 runs. It applies the repeated-error idea behind Jadud's error quotient as an online trigger.
- **Socratic agent** (`server/agent.ts`). This is a LangChain tool-calling loop. The model (`gpt-5.5`, set by `OPENAI_MODEL`) can call `get_code_region`, `get_run_history`, and `get_program_structure` (an `ast` summary), then writes a short chat reply. It continues the conversation rather than starting over each turn. It answers the student's general Python questions directly, in words ("what is a dictionary?", "how do I add an entry to a dictionary?", "what does range(4) give?", "what does KeyError mean?") instead of answering with a question or repeating the question back. It asks a guiding question only when that helps, at most one per reply, and never repeats a question it already asked. A question that is the fix in disguise ("how do I turn a number into a string?" during the TypeError, "how do I check if a key is in a dictionary?" during the KeyError, "just tell me the answer") is turned down kindly, with something concrete to look at instead. Proactive notes and help presses are a short pointer plus one guiding question. Greetings, thanks, and "wait what?" get a short natural answer.
- **Output guardrail** (`shared/guardrail.ts`, `server/agent.ts`). Two stages check every reply. First a code check rejects code blocks, code lines, and code the student didn't write (code they wrote may be quoted back to them). Then a second model (`gpt-5-mini`, set by `OPENAI_JUDGE_MODEL`) answers whether the reply gives away the fix, even in plain words ("do you need the +1 there?"); anything but a clear "OK" counts as giving it away. A rejected reply is regenerated up to 2 times; if it still fails, or the check itself fails, the tutor falls back to a safe offline question (after a student's message that was flagged, it first says it can't answer that one without giving away the fix). `hint_shown` logs `guardrailRejections` and `judgeRejections`. The check runs the same way in both conditions and adds one short model call per reply. Cases are in `tests/guardrail.test.ts` and `tests/agent.test.ts`.
- **Hint time limit.** A hint that takes longer than 30 s (for example if OpenAI is slow) is replaced by an offline question, logged with `fallbackReason: "timed out"`.
- **Proactive timing.** If the student has already pressed help or written to the tutor since the current error first appeared, or a help or reply request is loading, the detector does not open a second conversation: `detector_fired` is logged with `skipped: "student_already_asked"` and no proactive note is sent. If the detector fires while another proactive note is still loading, the new one is sent right after it (`deferred: true`), unless the error was fixed or the student asked in the meantime (`proactive_cancelled`). A hint that returns after the task is finished is logged as `hint_discarded` under the task it was asked in.
- **Two conditions, same agent.**
  - *Proactive* (treatment): the tutor speaks up when the detector fires, unless the student has already asked it about that error.
  - *On-request* (control): the tutor answers only when the student presses **Ask for a hint**. The detector still runs, silently, for the manipulation check.

  The model, prompts, tools, and guardrail are identical in both conditions.
- **Study flow.** Setup (participant ID and counterbalancing sequence) leads into two blocks, each: debugging task with the tutor, then NASA-TLX, then the transfer item with the tutor off. The session ends on a Done screen.
- **NASA-TLX** (`src/components/Screens.tsx`). Raw TLX: six sliders, 0-100 in steps of 5 (21 points), starting at 50, with 21 tick marks (taller at the middle) numbered every 10; the chosen value shows next to each scale name once that slider has been moved. Continue stays disabled until each slider has been moved at least once; pressing it early shows "Please move each slider (n left)". Each block saves one `nasa_tlx` event with `pid`, `t`/`iso` (timestamp), `block` (1 or 2), `taskId` (A or B), `condition`, `scores` (mental, physical, temporal, performance, effort, frustration as raw 0-100 values; performance as shown, 0 = Perfect, 100 = Failure; no weighting), and `moved` (one true/false per slider). It is saved with the rest of the session in `logs/<participant>.jsonl`.
- **Tasks** (`shared/tasks.ts`). Two matched, original debugging tasks (A: café orders, B: library fees) and two transfer items. Each has the same three seeded bugs: `IndexError` (off-by-one), `KeyError` (missing key), and `TypeError` (string plus integer).
- **Logging.** Every run, edit snapshot, detector event, hint, dismissal, help press, reply, and TLX response is logged. Events go to `logs/<participant>.jsonl` on the server and can also be exported as JSON from the researcher view. Events stay queued in the browser (and in localStorage) until the server confirms them, so an API outage or a page reload doesn't lose them. Each event has an `id` and a per-page-load `sid`; the server writes each `id` once.
- **Resuming after a reload.** If the page reloads mid-session, the setup screen offers **Resume session**, which returns to the same step with the participant's code and the original task timer. The struggle detector starts fresh after a resume. Starting a new session under an ID that already has a log in this browser asks for confirmation and keeps the earlier events.
- **Browser storage.** Each participant's local copy is removed when a later session starts, once the server has all of that participant's events, so the browser's storage (about 5 MB) doesn't fill up over the study.
- **Local only.** The API server listens on 127.0.0.1, so other machines on the network can't use the model key or write logs. Requests to OpenAI are sent with `store: false`, so OpenAI does not keep the participant's code and messages as stored responses.

## Researcher view

Press **Alt/Option + Shift + R** during a task to open or close it (there is no button, so participants don't see it; opening and closing are logged). It shows the participant, the block, the tutor model, the live struggle-detector gauge, the current condition (switchable for demos; switches are logged), and the event log with an export button.

## Getting the data

Each participant's events are in `logs/<participant>.jsonl`. To turn them into one row per task phase with the study measures (checks passed, time used, when each bug was fixed for good as `keyerror_fixed_s` / `indexerror_fixed_s` / `typeerror_fixed_s` in seconds from the start of that phase, detector fires shown, silent, skipped because the student had already asked, or cancelled after being deferred, hints by trigger, guardrail rewrites, NASA-TLX):

```bash
npm run summary                # every participant in logs/
npm run summary -- P01 P02     # only these
```

This writes `logs/summary.csv`. If a participant ID was restarted, only its last session is summarized (the script says so). A blank `_fixed_s` means that bug was not fixed by the end of the phase. The app shows the time limit but doesn't stop the participant, so `*_fixed_in_time` and `bugs_fixed_in_time` (0-3) compare each fix with `time_limit_s`; for transfer rows that count is the primary outcome. `final_error` is `run_failed` if Python could not run the final check.

## Before each session

- Start the app with `npm run dev` and check the researcher view (Alt/Option + Shift + R) shows the tutor model, not `offline`.
- Use a new participant ID. Don't edit code while a session is running: the dev server reloads changed code into the open page.

## Tests

```bash
npm test        # detector rules, guardrail, agent loop (stub model), and every task under real Pyodide
npm run typecheck
```

## Project layout

```
shared/        detector, guardrail, offline tutor, tasks, types (used by app, server, tests)
server/        Express API: /api/hint (agent), /api/log (JSONL), /api/health
src/           React app: Workspace, TutorPanel, ResearcherPanel, Screens
src/lib/       Pyodide worker + Python harness, logger, API client
tests/         node:test suites
data/          anonymized study data: session logs and closed survey answers (C01-C06)
analysis/      scripts that reproduce the paper's tables, figure and numbers
```

## Not built

- A database sink: logs are local JSONL files.
- Consent and the post-session survey, which happen outside the app.

Known problems, the study data and the analysis scripts are described in the [main README](../README.md).

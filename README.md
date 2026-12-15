# Knowing When to Interrupt: PIVOT, a Proactive Agentic Tutor for CS1 Debugging

CS567 (Agentic-AI Human-Centered Computing) final project by Samuel Abdullahi Abeeb, Colorado State University, Fall 2026. Group: AgenticLayer.

PIVOT (Productive-failure Intervention Via On-time Tutoring) is a tutor for novice Python programmers. It watches a student's runs, detects when the same runtime error keeps recurring, and opens a Socratic dialogue on its own. It reads the student's code to decide when and where to help, but it only asks questions and gives conceptual hints: it never writes code or gives the fix. The study compares this proactive tutor with the same tutor used on request.

## Links

- Final paper (PDF): [CS567-final-paper.pdf](CS567-final-paper.pdf)
- Paper source: [main.tex](main.tex), [references.bib](references.bib), [fig-tutor-messages.pdf](fig-tutor-messages.pdf); Overleaf (view only): https://www.overleaf.com/read/rdnjthdwrshr#e38de7
- Demo video of the final system: https://youtu.be/LX9tdu0_wUc
- Earlier checkpoints: [Checkpoint 2 paper](CS567-checkpoint-2.pdf), [Checkpoint 7 paper](CS567-checkpoint-7.pdf), [Checkpoint 2 video](https://youtu.be/7FoTJFcG3IY)

## Repository layout

```
pivot/                 the PIVOT system (React + Vite front end, Node/Express + LangChain server)
  src/                 React app: setup screen, workspace (editor + tutor panel), NASA-TLX, researcher view
  src/lib/             Pyodide Web Worker, Python test harness, event logger, API client
  server/              Express API: /api/hint (Socratic agent), /api/log (JSONL logging), /api/health
  shared/              struggle detector, output guardrail, offline tutor, task programs and checks
  tests/               automated tests (node:test)
  scripts/             Pyodide setup and the per-phase summary script
  data/                the anonymized study data: session logs and closed survey answers (C01-C06)
  analysis/            the scripts that produce the tables, figure and numbers in the paper
main.tex, references.bib, fig-tutor-messages.pdf   paper source
```

More detail on how each part works is in [pivot/README.md](pivot/README.md).

---

## Part 1: The system

### What it needs

- A Mac, Windows or Linux computer with a recent Chrome, Edge or Firefox.
- **Node.js 20 or newer** (developed and run with Node 22.23 and npm 10.9).
- An internet connection for `npm install` and for the OpenAI model.
- **An OpenAI API key** to use the real tutor (`gpt-5.5` writes the replies, `gpt-5-mini` checks them). Without a key, PIVOT still runs with built-in offline questions, so the system can be tried without one.
- Packages: installed by `npm install` from `pivot/package.json`. The main ones are React 19, Vite 8, CodeMirror 6, Pyodide 314 (Python 3 in the browser), Express 5, LangChain (`@langchain/core` and `@langchain/openai` 1.x), TypeScript 5.9 and tsx.

### Build steps

```bash
cd pivot
npm install                 # installs the packages and copies the Python runtime into public/pyodide
cp .env.example .env        # then paste your OpenAI API key into .env (OPENAI_API_KEY=...)
```

`.env` holds the key and is never committed. Set `LLM_PROVIDER=openai` in `.env` to use the model, or `LLM_PROVIDER=offline` to run without one.

### How to run it

```bash
cd pivot
npm run dev                 # starts the app on http://localhost:5173 and the API server on 127.0.0.1:8787
```

Open http://localhost:5173 in the browser. To check the build without running it: `npm run build`.

### Experiment mode (running a study session)

The app is the study protocol. Each session goes:

1. **Setup screen.** Enter a participant ID (for example `C07`) and pick the counterbalancing sequence (1-4):
   1. Café proactive, then Library on-request
   2. Library proactive, then Café on-request
   3. Café on-request, then Library proactive
   4. Library on-request, then Café proactive
2. **Block 1.** An introduction screen for that tutor version, then the debugging program with the tutor (20-minute timer), then the NASA-TLX, then the transfer program with the tutor turned off (7-minute timer).
3. **Block 2.** The same steps with the other program and the other tutor version.
4. **Done screen.** The log is saved.

In the **proactive** condition the tutor speaks up when the struggle detector fires (the same error at the same line on 3 runs in a row, or the same error for 180 s across at least 2 runs). In the **on-request** condition it answers only when the participant presses **Ask for a hint**, and the detector runs silently for the manipulation check. Everything else is identical.

**Researcher view:** press **Alt/Option + Shift + R** during a task. It shows the participant, block, tutor model (it should not say `offline` during a real session), the live detector gauge, the current condition (switchable for demos) and the event log, with an export button.

**Where the data goes:** every run, edit, detector event, tutor message, help press, reply and NASA-TLX answer is written to `pivot/logs/<participant>.jsonl`. The `logs/` folder is not committed. `npm run summary` turns those logs into `logs/summary.csv`, one row per task phase.

### Tests

```bash
cd pivot
npm test                    # 34 tests: detector rules, guardrail, agent loop, and every task under real Pyodide
npm run typecheck
```

### Known problems

- **Time limits are shown, not enforced.** When a timer runs out it says "Time is up", and the researcher ends the part. Two parts in the pilot ran past their limit (paper, Limitations).
- **The detector reacts to any repeated exception**, including errors the student introduces while editing, not only the seeded bugs. In the pilot, 5 of the 8 unprompted messages were about such errors.
- **It only fires on a repeated error.** A student who is stuck without a repeating exception gets no unprompted help, and a fire is held back if the student has already asked about that error. In the pilot this made the proactive condition rare (8 of 108 messages).
- **Model replies take a few seconds**, and a reply that takes over 30 s, or fails the output check three times, is replaced by a prewritten question.
- **The first page load takes a few seconds** while Pyodide loads Python into the browser.
- **Don't edit the code during a session.** The Vite dev server reloads changed files into the open page.
- **Logs are local files.** There is no database; copy `pivot/logs/` off the laptop after each session.

---

## Part 2: The statistics

The paper reports descriptive statistics (counts, medians and ranges), not statistical tests, because only five participants completed both conditions. The scripts below reproduce every number, the table of results and the figure from the data in `pivot/data/class-pilot/`.

### What it needs

- **Python 3.9 or newer** with **matplotlib** (`pip install matplotlib`). Run with Python 3.12 and matplotlib 3.9. Everything else is the Python standard library. On Windows, use `python` instead of `python3`. If you have more than one Python installed, run the script with the one that has matplotlib.
- **Node.js** with the packages from `npm install` (for the re-scoring check only).

### How to run it

From the `pivot/` folder:

```bash
python3 analysis/analyze.py      # or: npm run analysis
npm run rescore                  # re-runs every logged program run (about 1 minute)
```

### What each script produces

| Script | Output (in `pivot/analysis/output/`) | Where it is in the paper |
|---|---|---|
| `analysis/analyze.py` | `table2_outcomes.csv` | Table 2: checks passed, time, transfer score and NASA-TLX frustration per participant and condition, with the C02-C06 medians |
| | `fig-tutor-messages.pdf` / `.png`, `tutor_messages.csv` | Figure 1: tutor messages per program, split by who started them |
| | `table3_survey.csv` | Table 3: closed survey answers, next to the proactive messages each participant received according to the log |
| | `time_to_fix.csv` | Time-to-fix for every seeded bug (Section 5.3, H2) |
| | `numbers.txt` | Every other number in Section 5: 108 messages, 8 unprompted, 67 replies, 334 runs, 12 detector fires (4 held back), 10 silent fires, 19 and 15 help presses, 5 prewritten replies, 1 dismissal, first-message times, time-to-fix medians, and session lengths (Section 4.5) |
| `analysis/rescore.ts` | printed on screen | Section 4.7: re-runs the code of all 334 logged runs against the checks outside the app; all 334 give the logged score |

`analyze.py` also prints Tables 2 and 3 and all the numbers on screen.

**Not produced by a script:** Table 4 and the themes come from a reflexive thematic analysis of the open-ended survey answers (Braun and Clarke). This was done by hand, and the paper describes the steps.

---

## Part 3: The data

`pivot/data/class-pilot/` holds the session logs of the six classmates in the pilot, **C01-C06**, one JSON Lines file each (one event per line). They are anonymized: participants are identified only by these codes, and the logs contain no names, emails or other identifying information. The logs hold the participants' code, program output, tutor messages and their typed replies to the tutor. Event types and fields are described in [pivot/README.md](pivot/README.md).

Notes on the data:
- **C01 is a partial session.** C01 used an earlier one-program version of the protocol: the Café program with the proactive tutor, without a transfer task or the NASA-TLX. Its file records the ID `PILOT1`, the name of that first session before the C-numbering. The analysis takes each participant's ID from the file name.
- **Survey.** `pivot/data/survey/closed_answers.csv` holds the closed answers of the anonymous post-session survey for C01-C06 (experience, AI-tool use, helpfulness ratings, whether the tutor spoke up, timing, preferred style, confidence). Response timestamps and a test response made before the first session are left out. The open-ended answers are not included: they are free-text comments, so they are summarized as themes and short quotes in the paper instead (Section 5.5 and Table 4).

## Use of Generative AI

Generative AI (Claude, Anthropic) was used to assist with drafting and editing portions of the paper, including the Related Work section, to identify and verify candidate references, and to format the bibliography and LaTeX source. In the code, Claude Code (Anthropic) was used to help with debugging and documentation. The author reviewed and revised all AI-assisted text and code, checked each cited work, and takes full responsibility for the content.

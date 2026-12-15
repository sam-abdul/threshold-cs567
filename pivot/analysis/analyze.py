"""Reproduces the quantitative results of the PIVOT class pilot (paper, Section 5).

Reads the anonymized session logs in pivot/data/class-pilot/C01-C06.jsonl and
the closed survey answers in pivot/data/survey/closed_answers.csv, and writes,
to pivot/analysis/output/:

  table2_outcomes.csv     Table 2: checks passed, time, transfer score and
                          NASA-TLX frustration per participant and condition,
                          with the C02-C06 medians
  tutor_messages.csv      Figure 1 data: tutor messages per program, split by
                          who started them
  fig-tutor-messages.pdf  Figure 1 (and a .png copy)
  table3_survey.csv       Table 3: closed survey answers next to the proactive
                          messages each participant received in the log
  time_to_fix.csv         Time-to-fix for every seeded bug (H2)
  numbers.txt             Every other number reported in Section 5
                          (messages, replies, runs, detector fires, help
                          presses, fallbacks, dismissals, session lengths)

Run from the pivot/ folder:   python3 analysis/analyze.py
Needs Python 3.9+ and matplotlib (pip install matplotlib).
"""
import csv
import json
import statistics
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data" / "class-pilot"
SURVEY = HERE.parent / "data" / "survey" / "closed_answers.csv"
OUT = HERE / "output"
PIDS = ["C01", "C02", "C03", "C04", "C05", "C06"]
BOTH = ["C02", "C03", "C04", "C05", "C06"]  # completed both conditions
CONDITIONS = ["proactive", "on-request"]
BUGS = ["KeyError", "IndexError", "TypeError"]
PROGRAM = {"A": "Café", "B": "Library"}


def load(pid):
    """Events of one participant. The file name is the participant ID: C01's
    log was recorded under the session ID PILOT1 (the first session, before the
    C-numbering), so the pid field is set from the file name here."""
    with open(DATA / f"{pid}.jsonl", encoding="utf-8") as f:
        events = [json.loads(line) for line in f if line.strip()]
    for e in events:
        e["pid"] = pid
    return events


def median(values):
    return statistics.median(values) if values else None


def fmt(x):
    if x is None:
        return "--"
    return str(int(x)) if float(x).is_integer() else f"{x:.1f}"


def phase_events(events, task_id):
    return [e for e in events if e.get("taskId") == task_id]


def program_task(events, condition):
    """Task id (A or B) of the debugging program the participant did in this condition."""
    for e in events:
        if e["type"] == "phase_start" and e.get("phase") == "task" and e.get("condition") == condition:
            return e["taskId"]
    return None


def phase_end(events, task_id):
    return next((e for e in events if e["type"] == "phase_end" and e.get("taskId") == task_id), None)


def time_to_fix(runs, bug):
    """Seconds from the first run that raised this bug's error to the first run
    after which its check kept passing. None if the error was never raised, the
    bug was never fixed, or it was fixed before its error appeared."""
    raised = next((r["at"] for r in runs if r.get("errorType") == bug), None)
    fixed = None
    for r in runs:
        check = next((c for c in r["checks"] if c["bug"] == bug), None)
        if check is None:
            continue
        if not check["passed"]:
            fixed = None
        elif fixed is None:
            fixed = r["at"]
    if raised is None or fixed is None or fixed < raised:
        return None
    return round((fixed - raised) / 1000)


def main():
    OUT.mkdir(exist_ok=True)
    logs = {pid: load(pid) for pid in PIDS}

    # ---------------- Table 2 ----------------
    table = []
    for pid in PIDS:
        ev = logs[pid]
        seq = next(e["sequence"] for e in ev if e["type"] == "session_start")
        row = {"participant": pid, "sequence": seq}
        for cond in CONDITIONS:
            task = program_task(ev, cond)
            key = "pro" if cond == "proactive" else "req"
            if task is None:
                row.update({f"{key}_program": "", f"{key}_checks": "", f"{key}_time_s": "",
                            f"{key}_transfer": "", f"{key}_frustration": ""})
                continue
            end = phase_end(ev, task)
            transfer = phase_end(ev, f"{task}-transfer")
            tlx = next((e for e in ev if e["type"] == "nasa_tlx" and e.get("taskId") == task), None)
            row.update({
                f"{key}_program": PROGRAM[task],
                f"{key}_checks": end["finalChecksPassed"],
                f"{key}_time_s": end["timeUsedSec"],
                f"{key}_transfer": transfer["finalChecksPassed"] if transfer else "",
                f"{key}_frustration": tlx["scores"]["frustration"] if tlx else "",
            })
        table.append(row)

    med = {"participant": "Median C02-C06", "sequence": ""}
    for key in ["pro", "req"]:
        med[f"{key}_program"] = ""
        for col in ["checks", "time_s", "transfer", "frustration"]:
            vals = [r[f"{key}_{col}"] for r in table if r["participant"] in BOTH]
            med[f"{key}_{col}"] = fmt(median(vals))
    with open(OUT / "table2_outcomes.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(table[0].keys()))
        w.writeheader()
        w.writerows(table + [med])

    # ---------------- Figure 1 ----------------
    fig_rows = []  # (participant, condition, program, unprompted, student_started, checks)
    for pid in PIDS:
        ev = logs[pid]
        for cond in CONDITIONS:
            task = program_task(ev, cond)
            if task is None:
                continue
            hints = [e for e in phase_events(ev, task) if e["type"] == "hint_shown"]
            unprompted = sum(e.get("trigger") == "proactive" for e in hints)
            fig_rows.append((pid, cond, PROGRAM[task], unprompted, len(hints) - unprompted,
                             phase_end(ev, task)["finalChecksPassed"]))
    with open(OUT / "tutor_messages.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["participant", "condition", "program", "unprompted", "student_started", "total", "checks_passed"])
        for r in fig_rows:
            w.writerow([r[0], r[1], r[2], r[3], r[4], r[3] + r[4], r[5]])
    draw_figure(fig_rows)

    # ---------------- Time-to-fix ----------------
    ttf_rows = []
    for pid in PIDS:
        ev = logs[pid]
        for cond in CONDITIONS:
            task = program_task(ev, cond)
            if task is None:
                continue
            for phase_task, phase in [(task, "program"), (f"{task}-transfer", "transfer")]:
                runs = [e for e in phase_events(ev, phase_task) if e["type"] == "run"]
                if not runs and phase_end(ev, phase_task) is None:
                    continue
                for bug in BUGS:
                    ttf_rows.append((pid, cond, phase, phase_task, bug, time_to_fix(runs, bug)))
    with open(OUT / "time_to_fix.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["participant", "condition", "phase", "task", "bug", "time_to_fix_s"])
        for r in ttf_rows:
            w.writerow([*r[:5], "" if r[5] is None else r[5]])

    # ---------------- Table 3 ----------------
    survey_table(logs)

    # ---------------- In-text numbers ----------------
    lines = []
    say = lines.append
    all_events = [e for pid in PIDS for e in logs[pid]]
    count = lambda t: sum(e["type"] == t for e in all_events)
    programs = sum(1 for e in all_events if e["type"] == "phase_end" and e.get("phase") == "task")
    transfers = sum(1 for e in all_events if e["type"] == "phase_end" and e.get("phase") == "transfer")
    hints = [e for e in all_events if e["type"] == "hint_shown"]
    proactive = [e for e in hints if e.get("trigger") == "proactive"]
    say("== Data collected (5.1)")
    say(f"debugging programs: {programs}, transfer tasks: {transfers}, runs: {count('run')}")
    say(f"tutor messages: {len(hints)}, student replies: {count('student_reply')}")

    say("\n== How often the tutor spoke up (5.2)")
    say(f"unprompted messages: {len(proactive)} of {len(hints)} ({100 * len(proactive) / len(hints):.0f}%)")
    for pid in PIDS:
        ev = logs[pid]
        pro = [e for e in ev if e["type"] == "hint_shown" and e.get("trigger") == "proactive"]
        if not pro:
            continue
        task = pro[0]["taskId"]
        start = next(e["t"] for e in ev if e["type"] == "phase_start" and e.get("taskId") == task)
        say(f"  {pid}: {len(pro)} unprompted, first after {round((pro[0]['t'] - start) / 1000)} s")
    # Which error each unprompted message addressed: the detector fire just before it.
    seeded = 0
    for pid in PIDS:
        ev = logs[pid]
        for i, e in enumerate(ev):
            if e["type"] == "hint_shown" and e.get("trigger") == "proactive":
                fire = next(x for x in reversed(ev[:i]) if x["type"] == "detector_fired" and not x.get("silent")
                            and not x.get("skipped"))
                is_seeded = fire["errorType"] in BUGS and seeded_line(fire)
                seeded += is_seeded
                say(f"  {pid} message addressed {fire['errorType']} at line {fire['line']}"
                    f" ({'seeded bug' if is_seeded else 'error introduced while editing'})")
    say(f"unprompted messages about a seeded bug: {seeded} of {len(proactive)}")

    for cond in CONDITIONS:
        fires = [e for e in all_events if e["type"] == "detector_fired" and e.get("condition") == cond
                 and e.get("phase") == "task"]
        if cond == "proactive":
            held = [e for e in fires if e.get("skipped")]
            by = {pid: sum(e["pid"] == pid for e in held) for pid in PIDS}
            say(f"detector fires in proactive programs: {len(fires)}, held back (student had asked): {len(held)} "
                f"{ {k: v for k, v in by.items() if v} }")
        else:
            silent = [e for e in fires if e.get("silent")]
            by = {pid: sum(e["pid"] == pid for e in silent) for pid in PIDS}
            say(f"silent fires in on-request programs: {len(silent)} { {k: v for k, v in by.items() if v} }")
    for cond in CONDITIONS:
        presses = sum(1 for e in all_events if e["type"] == "help_pressed" and e.get("condition") == cond
                      and e.get("phase") == "task")
        say(f"help-button presses, {cond} programs: {presses}")
    fallback = [e for e in hints if e.get("source") != "llm"]
    by = {pid: sum(e["pid"] == pid for e in fallback) for pid in PIDS}
    say(f"replies replaced by a prewritten question: {len(fallback)} of {len(hints)} { {k: v for k, v in by.items() if v} }")
    dismissed = [e["pid"] for e in all_events if e["type"] == "hint_dismissed"]
    say(f"proactive messages dismissed: {len(dismissed)} {dismissed}")

    say("\n== Debugging outcomes (5.3), C02-C06")
    for key, cond in [("pro", "proactive"), ("req", "on-request")]:
        rows = [r for r in table if r["participant"] in BOTH]
        say(f"{cond}: median checks {fmt(median([r[f'{key}_checks'] for r in rows]))} of 3, "
            f"total {sum(r[f'{key}_checks'] for r in rows)} of 15; median transfer "
            f"{fmt(median([r[f'{key}_transfer'] for r in rows]))}; median frustration "
            f"{fmt(median([r[f'{key}_frustration'] for r in rows]))}; median time "
            f"{fmt(median([r[f'{key}_time_s'] for r in rows]))} s")
    for phase in ["program", "transfer"]:
        for cond in CONDITIONS:
            vals = [r[5] for r in ttf_rows if r[1] == cond and r[2] == phase and r[5] is not None
                    and r[0] in BOTH]
            whose = sorted({r[0] for r in ttf_rows if r[1] == cond and r[2] == phase and r[5] is not None
                            and r[0] in BOTH})
            say(f"time-to-fix, {phase}s after/with {cond}: {len(vals)} of 15 bugs, median "
                f"{fmt(median(vals))} s, range {min(vals) if vals else '--'}-{max(vals) if vals else '--'} s, "
                f"participants {whose}")

    say("\n== Session length (4.5): session start to the end of the last task, survey not included")
    mins = {}
    for pid in PIDS:
        ev = logs[pid]
        start = next(e["t"] for e in ev if e["type"] == "session_start")
        last_end = max(e["t"] for e in ev if e["type"] == "phase_end")
        mins[pid] = round((last_end - start) / 60000)
    say(f"C01: {mins['C01']} min; C02-C06: {min(mins[p] for p in BOTH)}-{max(mins[p] for p in BOTH)} min, "
        f"median {fmt(median([mins[p] for p in BOTH]))}")

    (OUT / "numbers.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print_table(table, med)
    print("\n".join(lines))
    print(f"\nWrote {OUT}")


SHORT = {
    "Less than 1 year": "<1 yr", "1-2 years": "1-2 yr", "3-5 years": "3-5 yr", "More than 5 years": ">5 yr",
    "Yes, in the Café order program": "Yes, Café", "Yes, in the Library late fees program": "Yes, Library",
    "A tutor that speaks up on its own when I am stuck": "Speaks up",
    "A tutor that only answers when I ask": "On request",
}


def survey_table(logs):
    """Table 3: the closed survey answers (data/survey/closed_answers.csv),
    next to the proactive messages each participant received according to
    the log. A helpfulness rating for a program the participant did not work
    on (C01's Library rating) is left out, as in the paper."""
    with open(SURVEY, encoding="utf-8") as f:
        answers = list(csv.DictReader(f))
    rows = []
    for a in answers:
        ev = logs[a["participant"]]
        done = {PROGRAM[t] for t in ("A", "B") if phase_end(ev, t)}
        pro = [e for e in ev if e["type"] == "hint_shown" and e.get("trigger") == "proactive"]
        if pro:
            n = len(pro)
            log = f"{PROGRAM[pro[0]['taskId']]} ({n} message{'s' if n != 1 else ''})"
        else:
            held = sum(1 for e in ev if e["type"] == "detector_fired" and e.get("condition") == "proactive"
                       and e.get("phase") == "task" and e.get("skipped"))
            log = f"None ({held} fire held back)" if held else "None"
        rows.append({
            "participant": a["participant"],
            "python": SHORT.get(a["python_experience"], a["python_experience"]),
            "ai_tools": a["ai_tools"],
            "helpful_cafe": a["helpful_cafe"] if "Café" in done else "--",
            "helpful_library": a["helpful_library"] if "Library" in done else "--",
            "spoke_up_survey": SHORT.get(a["tutor_spoke_up"], a["tutor_spoke_up"]),
            "spoke_up_log": log,
            "preferred_style": SHORT.get(a["preferred_style"], a["preferred_style"]),
            "confidence": a["confidence"],
        })
    with open(OUT / "table3_survey.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    print("Table 3: closed survey answers, and the proactive messages each participant received according to the log")
    print(f"{'ID':<5}{'Python':<8}{'AI tools':<11}{'Café':>5}{'Lib.':>5}  {'Survey answer':<14}{'Log':<26}{'Preferred':<15}{'Conf.':>5}")
    for r in rows:
        print(f"{r['participant']:<5}{r['python']:<8}{r['ai_tools']:<11}{r['helpful_cafe']:>5}{r['helpful_library']:>5}  "
              f"{r['spoke_up_survey']:<14}{r['spoke_up_log']:<26}{r['preferred_style']:<15}{r['confidence']:>5}")
    print()


# Lines where each task's seeded bugs raise their error in the starter code
# (see shared/tasks.ts and tests/harness.test.ts). A fire on another line, or
# on another error type, is about an error the participant introduced.
SEEDED_LINES = {"KeyError": {8, 9}, "IndexError": {7, 16, 17}, "TypeError": {22, 23, 13, 14}}


def seeded_line(fire):
    return fire["line"] in SEEDED_LINES.get(fire["errorType"], set())


def print_table(table, med):
    print("Table 2: results for each participant (Prog. = checks of 3, Time = s, Trans. = transfer checks, Frus. = NASA-TLX)")
    head = f"{'ID':<16}{'Seq':<5}{'Proactive':<10}{'Prog':>5}{'Time':>6}{'Trans':>6}{'Frus':>5}   " \
           f"{'On-request':<11}{'Prog':>5}{'Time':>6}{'Trans':>6}{'Frus':>5}"
    print(head)
    for r in table + [med]:
        print(f"{r['participant']:<16}{r['sequence']:<5}{r['pro_program']:<10}{str(r['pro_checks']):>5}"
              f"{str(r['pro_time_s']):>6}{str(r['pro_transfer']):>6}{str(r['pro_frustration']):>5}   "
              f"{r['req_program']:<11}{str(r['req_checks']):>5}{str(r['req_time_s']):>6}"
              f"{str(r['req_transfer']):>6}{str(r['req_frustration']):>5}")
    print()


def draw_figure(rows):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    from matplotlib.patches import Patch

    BLUE, ORANGE = "#2a78d6", "#eb6834"
    INK, MUTED, SURFACE = "#0b0b0b", "#52514e", "#ffffff"
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 8})
    fig, ax = plt.subplots(figsize=(6.2, 3.4))
    fig.patch.set_facecolor(SURFACE)
    ys = list(range(len(rows)))[::-1]
    for y, (pid, cond, prog, unprompted, student, checks) in zip(ys, rows):
        if unprompted:
            ax.barh(y, unprompted, color=ORANGE, hatch="////", edgecolor=SURFACE, linewidth=1.5, height=0.62)
        if student:
            ax.barh(y, student, left=unprompted, color=BLUE, edgecolor=SURFACE, linewidth=1.5, height=0.62)
        total = unprompted + student
        ax.text(total + 0.4, y, f"{total}", va="center", ha="left", color=INK)
        ax.text(25.2, y, f"{checks}/3", va="center", ha="right", color=MUTED)
    ax.set_yticks(ys)
    ax.set_yticklabels([f"{pid}  {'speaks up' if cond == 'proactive' else 'on request'} ({prog})"
                        for pid, cond, prog, *_ in rows], color=INK)
    ax.set_xlim(0, 25.5)
    ax.set_xlabel("Tutor messages in the program", color=MUTED)
    ax.text(25.2, max(ys) + 0.85, "checks", ha="right", va="bottom", color=MUTED)
    for side in ["top", "right", "left"]:
        ax.spines[side].set_visible(False)
    ax.spines["bottom"].set_color("#c8c7c2")
    ax.tick_params(axis="y", length=0)
    ax.tick_params(axis="x", colors=MUTED)
    ax.xaxis.grid(True, color="#ecebe7", linewidth=0.6)
    ax.set_axisbelow(True)
    ax.legend(handles=[Patch(facecolor=ORANGE, hatch="////", edgecolor=SURFACE, label="Started by the tutor (unprompted)"),
                       Patch(facecolor=BLUE, label="After a help request or a reply")],
              loc="lower center", bbox_to_anchor=(0.42, 1.04), ncol=2, frameon=False)
    fig.tight_layout()
    fig.savefig(OUT / "fig-tutor-messages.pdf", metadata={"CreationDate": None})
    fig.savefig(OUT / "fig-tutor-messages.png", dpi=200)
    plt.close(fig)


if __name__ == "__main__":
    main()

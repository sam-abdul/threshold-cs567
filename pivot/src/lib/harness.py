# Runs inside Pyodide (in a Web Worker). Executes the student's program as
# main.py, captures the first unhandled exception with its line number in the
# student's own file, runs the task's checks, and summarizes program structure.
import ast, io, json, sys, traceback

def _fmt_exc(e, code=""):
    src = code.split("\n")
    frames = [f for f in traceback.extract_tb(e.__traceback__) if f.filename == "main.py"]
    line = frames[-1].lineno if frames else None
    parts = ["Traceback (most recent call last):"]
    for f in frames:
        parts.append(f'  File "main.py", line {f.lineno}, in {f.name}')
        text = f.line or (src[f.lineno - 1] if f.lineno and f.lineno <= len(src) else "")
        if text.strip():
            parts.append(f"    {text.strip()}")
    msg = str(e)
    parts.append(f"{type(e).__name__}: {msg}" if msg else type(e).__name__)
    return {"type": type(e).__name__, "message": msg, "line": line, "traceback": "\n".join(parts)}

def _ast_summary(code):
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        return f"Program does not parse (SyntaxError at line {e.lineno})."
    out = []
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef):
            args = ", ".join(a.arg for a in node.args.args)
            out.append((node.lineno, f"def {node.name}({args}): lines {node.lineno}-{node.end_lineno}"))
        elif isinstance(node, (ast.For, ast.While)):
            head = (ast.get_source_segment(code, node) or "").split("\n")[0]
            out.append((node.lineno, f"loop at line {node.lineno}: {head.strip()}"))
        elif isinstance(node, ast.Assign) and isinstance(node.value, ast.Dict) and node.col_offset == 0:
            names = ", ".join(t.id for t in node.targets if isinstance(t, ast.Name))
            keys = [ast.literal_eval(k) for k in node.value.keys if isinstance(k, ast.Constant)]
            out.append((node.lineno, f"dict {names} at line {node.lineno} with keys {keys}"))
    return "\n".join(s for _, s in sorted(out)) or "No functions or loops found."

def _no_input(*args, **kwargs):
    raise RuntimeError("input() is not used in this task")

def pivot_run(code, checks_json):
    result = {"error": None, "checks": [], "ast": _ast_summary(code)}
    ns = {"__name__": "__main__", "input": _no_input}
    try:
        compiled = compile(code, "main.py", "exec")
    except SyntaxError as e:
        text = (e.text or "").rstrip()
        result["error"] = {
            "type": "SyntaxError",
            "message": e.msg,
            "line": e.lineno,
            "traceback": f'  File "main.py", line {e.lineno}\n    {text.strip()}\nSyntaxError: {e.msg}',
        }
        compiled = None
    if compiled is not None:
        try:
            exec(compiled, ns)
        except BaseException as e:  # noqa: BLE001 - we report any failure to the student
            result["error"] = _fmt_exc(e, code)
    # Checks run quietly (their prints are not shown to the student).
    real_stdout = sys.stdout
    for check in json.loads(checks_json):
        sys.stdout = io.StringIO()
        try:
            exec(compile(check["code"], "<check>", "exec"), ns)
            result["checks"].append({"name": check["name"], "passed": True})
        except AssertionError:
            result["checks"].append({"name": check["name"], "passed": False, "detail": "Returned a different result than expected"})
        except BaseException as e:  # noqa: BLE001
            result["checks"].append({"name": check["name"], "passed": False, "detail": f"{type(e).__name__}: {e}"})
        finally:
            sys.stdout = real_stdout
    return json.dumps(result)

// Output guardrail, first stage: PIVOT must never hand the student code. This
// check catches code in a reply (code blocks, code lines, and code fragments
// the student didn't write). Fixes described in plain words are caught by the
// second stage, a model check in server/agent.ts, because no pattern list can
// cover every way of phrasing a fix. A reply that fails either stage is
// regenerated; repeated failures fall back to a safe offline question.
//
// Code the student already wrote may be quoted back to them ("what does
// range(len(order) + 1) produce?"), so callers pass the student's program and
// code-shaped fragments copied from it are allowed. New code is not.

const CODE_LINE =
  /^\s*(def|for|while|if|elif|else|return|print|import|from|class|try|except|with|lambda)\b.*[:(]\s*$/m;
// An assignment (not ==, <=, >=, !=), up to the end of its sentence.
const ASSIGNMENT = /[A-Za-z_][\w.]*(?:\[[^\]\n]*\])*\s*(?:\+|-|\*|\/)?(?<![=!<>])=(?!=)\s*(?:[^?!.\n]|\.(?!\s|$))+/g;
// A function or method call such as len(order) or counts.get(item, 0), one level of nesting.
const CALL = /[A-Za-z_][\w.]*\((?:[^()\n]|\([^()\n]*\))*\)/g;
// Debugging tools a tutor may suggest: "print type(total)".
const DEBUG_CALLS = new Set(["type", "print", "repr"]);
// What such a suggestion may look at: a name, attribute, keys()/values()/items(), or subscript
// (order[i], order[i + 1], counts['latte']), optionally inside type(), repr() or len().
const PROBE_VALUE = String.raw`[A-Za-z_]\w*(?:\.\w+)*(?:\.(?:keys|values|items)\(\))?(?:\[[\w'" +-]*\])*`;
const PROBE = new RegExp(`^(?:${PROBE_VALUE}|(?:type|repr|len)\\(${PROBE_VALUE}\\))$`);

/** print(i), type(total), print(len(order)): only looks at values. print('Total: ' + 5) is new code. */
function debugProbe(call: string): boolean {
  const args = call.slice(call.indexOf("(") + 1, -1).trim();
  return args === "" || args.split(",").every((a) => PROBE.test(a.trim()));
}

// Code that spells out a fix for the seeded bugs.
const FIX_CODE = [
  /\b(str|int|float)\([^)"']*\)/, // str(total), but not the error text "str (not "int")"
  /\.get\s*\(/i,
  /\bsetdefault\s*\(/i,
  /\bdefaultdict\s*\(/i,
  /\bf["']/, // f-strings
  /\+=\s*1\b/,
];

const squash = (s: string) => s.replace(/\s+/g, "");

/** An expression copied verbatim from the student's program. */
function quotedExpr(fragment: string, code: string): boolean {
  const f = squash(fragment);
  return f.length > 0 && squash(code).includes(f);
}

/** A whole line of the student's program, optionally followed by prose ("total = 0 before the loop"). */
function quotedLine(fragment: string, lines: string[]): boolean {
  const words = fragment.trim().split(/\s+/);
  for (let n = words.length; n > 0; n--) {
    const head = squash(words.slice(0, n).join("")).replace(/[`'".,;:]+$/, "");
    if (lines.includes(head)) return !/^(if|else)\b/i.test(words[n] ?? ""); // "x = 1 if … else …" is new code
  }
  return false;
}

export function containsCode(text: string, studentCode = ""): boolean {
  if (/```/.test(text)) return true;
  if (CODE_LINE.test(text)) return true;
  const lines = studentCode.split("\n").map(squash).filter((l) => l.length >= 3);
  for (const m of text.matchAll(ASSIGNMENT)) if (!quotedLine(m[0], lines)) return true;
  for (const m of text.matchAll(CALL)) {
    const name = m[0].slice(0, m[0].indexOf("(")).split(".").pop() ?? "";
    if ((DEBUG_CALLS.has(name) && debugProbe(m[0])) || /^\w+\((s|es)\)$/.test(m[0])) continue; // "check(s)" is prose
    if (!quotedExpr(m[0], studentCode)) return true;
  }
  // Inline code spans are allowed for names and subscripts (`order`, `order[i]`)
  // and for code the student already wrote, but not for new expressions.
  for (const s of text.match(/`[^`]+`/g) ?? []) {
    const inner = s.slice(1, -1);
    if (/[=(]|\s[+\-*/]\s/.test(inner) && !quotedExpr(inner, studentCode) && !quotedLine(inner, lines)) return true;
  }
  return FIX_CODE.some((p) => p.test(text));
}

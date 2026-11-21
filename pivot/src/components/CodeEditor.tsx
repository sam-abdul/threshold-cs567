import { useMemo } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { Decoration, EditorView } from "@codemirror/view";

function errorLineHighlight(line: number | null) {
  return EditorView.decorations.compute(["doc"], (state) => {
    if (!line || line < 1 || line > state.doc.lines) return Decoration.none;
    return Decoration.set([Decoration.line({ class: "cm-pivot-error-line" }).range(state.doc.line(line).from)]);
  });
}

const theme = EditorView.theme({
  // Sized so most of a ~33-line task program fits on a 768 px tall laptop screen.
  "&": { fontSize: "14px", height: "100%", backgroundColor: "var(--surface)" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.45" },
  ".cm-gutters": { backgroundColor: "var(--surface)", color: "var(--muted)", border: "none", paddingRight: "6px" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ink)" },
  ".cm-pivot-error-line": { backgroundColor: "var(--error-wash)", boxShadow: "inset 3px 0 0 var(--error)" },
  "&.cm-focused": { outline: "none" },
});

export function CodeEditor(props: { value: string; onChange: (v: string) => void; errorLine: number | null }) {
  const extensions = useMemo(() => [python(), theme, errorLineHighlight(props.errorLine)], [props.errorLine]);
  return (
    <CodeMirror
      value={props.value}
      onChange={props.onChange}
      extensions={extensions}
      basicSetup={{ highlightActiveLine: false, foldGutter: false, autocompletion: false }}
      height="100%"
      aria-label="Python code editor"
    />
  );
}

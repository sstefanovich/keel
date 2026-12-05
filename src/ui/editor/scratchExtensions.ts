/** CodeMirror pieces for the Scratchpad: a JSON mode, folding by indentation, visible whitespace, compare marks. */
import { foldService, HighlightStyle, StreamLanguage } from "@codemirror/language";
import { Diagnostic, linter } from "@codemirror/lint";
import { Extension, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, highlightTrailingWhitespace, highlightWhitespace, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { checkJson } from "../../core/scratch";

/** JSON, tolerating the comments that Format can strip. Keys and string values are told apart. */
export const jsonLanguage = StreamLanguage.define<{ inComment: boolean }>({
  name: "json",
  startState: () => ({ inComment: false }),
  token(stream, state) {
    if (state.inComment) {
      if (stream.skipTo("*/")) {
        stream.pos += 2;
        state.inComment = false;
      } else stream.skipToEnd();
      return "comment";
    }
    if (stream.eatSpace()) return null;
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match("/*")) {
      state.inComment = true;
      return "comment";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'(?:[^'\\]|\\.)*'?/)) return stream.match(/^\s*:/, false) ? "propertyName" : "string";
    if (stream.match(/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/)) return "number";
    if (stream.match(/^(?:true|false)\b/)) return "bool";
    if (stream.match(/^null\b/)) return "null";
    const ch = stream.next();
    if (ch === "{" || ch === "}") return "brace";
    if (ch === "[" || ch === "]") return "squareBracket";
    if (ch === "," || ch === ":") return "punctuation";
    return "invalid";
  },
  languageData: { closeBrackets: { brackets: ["[", "{", '"'] } },
});

/** Colours for code modes, as classes so light and dark themes can each set them. */
export const codeHighlight = HighlightStyle.define([
  { tag: t.propertyName, class: "tok-key" },
  { tag: t.string, class: "tok-string" },
  { tag: t.number, class: "tok-number" },
  { tag: [t.bool, t.null], class: "tok-atom" },
  { tag: t.comment, class: "tok-comment" },
  { tag: [t.brace, t.squareBracket, t.punctuation], class: "tok-punct" },
  { tag: t.invalid, class: "tok-invalid" },
]);

const indentOf = (s: string) => /^\s*/.exec(s)![0].replace(/\t/g, "    ").length;

/** Fold a line together with the more-indented lines under it (formatted JSON, YAML, outlines). */
export const indentFolding = foldService.of((state, from) => {
  const line = state.doc.lineAt(from);
  if (!line.text.trim()) return null;
  const ind = indentOf(line.text);
  let last = line.number;
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const l = state.doc.line(n);
    if (!l.text.trim()) continue;
    if (indentOf(l.text) <= ind) break;
    last = n;
  }
  return last === line.number ? null : { from: line.to, to: state.doc.line(last).to };
});

class LineEnd extends WidgetType {
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-lineEnd";
    s.textContent = "↵";
    return s;
  }
  eq() {
    return true;
  }
}
const lineEnd = Decoration.widget({ widget: new LineEnd(), side: 1 });

/** A ↵ at the end of each line that has a line break (the last line has none). */
const lineEnds = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
    }
    build(view: EditorView) {
      const b = new RangeSetBuilder<Decoration>();
      const doc = view.state.doc;
      let done = -1;
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to; ) {
          const line = doc.lineAt(pos);
          if (line.number > done && line.number < doc.lines) b.add(line.to, line.to, lineEnd);
          done = line.number;
          pos = line.to + 1;
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

/** Spaces as dots, tabs as arrows, line ends as ↵, and trailing spaces tinted. */
export const showWhitespace: Extension = [highlightWhitespace(), highlightTrailingWhitespace(), lineEnds];

/** Compare marks: lines only in this tab, as "del" (left pane) or "add" (right pane); null clears them. */
export const setCompare = StateEffect.define<{ lines: number[]; kind: "add" | "del" } | null>();

export const compareMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setCompare)) continue;
      if (!e.value) next = Decoration.none;
      else {
        const b = new RangeSetBuilder<Decoration>();
        const mark = Decoration.line({ class: `cm-compare-${e.value.kind}` });
        for (const n of e.value.lines) if (n <= tr.state.doc.lines) b.add(tr.state.doc.line(n).from, tr.state.doc.line(n).from, mark);
        next = b.finish();
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Strict-JSON problems underlined where they are (comments and trailing commas only warned about). */
export const jsonLint = linter(
  (view): Diagnostic[] => {
    const text = view.state.doc.toString();
    const p = checkJson(text);
    if (!p) return [];
    const at = Math.min(p.at, text.length);
    const line = view.state.doc.lineAt(at);
    return [
      {
        from: at,
        // the character at fault, or a point at a line's end
        to: Math.min(at + 1, line.to),
        severity: p.fixable ? "warning" : "error",
        message: p.fixable ? `${p.error}: JSON ▸ Format fixes comments, trailing commas and single quotes` : p.error,
      },
    ];
  },
  { delay: 400 },
);

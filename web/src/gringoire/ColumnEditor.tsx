import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { baseKeymap, splitBlock } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { Fragment, Schema, Slice, type Node as PmNode } from "prosemirror-model";
import { EditorState, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";

const schema = new Schema({
  nodes: {
    doc: { content: "line+" },
    line: {
      content: "text*",
      whitespace: "pre",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", { class: "ln", dir: "auto" }, ["span", { class: "t" }, 0]],
    },
    text: {},
  },
});

export type LineCommand = "insert" | "remove" | "pushDown" | "pullUp" | "swapUp" | "swapDown";

export type ColumnHandle = { focusRow: (row: number, where?: "start" | "end") => void };

type Props = {
  ref?: Ref<ColumnHandle>;
  lines: string[];
  label: string;
  lang: string;
  spellCheck: boolean;
  onText: (lines: string[]) => void;
  onCursor: (row: number) => void;
  /** Return true when the paste was handled. */
  onPaste: (text: string) => boolean;
  onCommand: (command: LineCommand) => void;
  onUndo: () => void;
  onRedo: () => void;
  /** Return true when there is a column on that side. */
  onSide: (delta: 1 | -1) => boolean;
};

const toNode = (text: string) => schema.node("line", null, text ? [schema.text(text)] : []);
const toLines = (doc: PmNode) => Array.from({ length: doc.childCount }, (_, i) => doc.child(i).textContent);
const makeDoc = (lines: string[]) => schema.node("doc", null, (lines.length ? lines : [""]).map(toNode));

function startOf(doc: PmNode, row: number) {
  let pos = 0;
  for (let i = 0; i < row; i += 1) pos += doc.child(i).nodeSize;
  return pos;
}

/** Changes only what differs, so the cursor and any text being composed stay put. */
function patch(state: EditorState, lines: string[]): Transaction | null {
  const old = toLines(state.doc);
  let head = 0;
  while (head < old.length && head < lines.length && old[head] === lines[head]) head += 1;
  if (head === old.length && head === lines.length) return null;
  let tail = 0;
  while (
    tail < Math.min(old.length, lines.length) - head &&
    old[old.length - 1 - tail] === lines[lines.length - 1 - tail]
  ) {
    tail += 1;
  }
  const from = startOf(state.doc, head);
  const oldEnd = old.length - tail;
  const newEnd = lines.length - tail;
  if (oldEnd - head === 1 && newEnd - head === 1) {
    const a = old[head];
    const b = lines[head];
    let left = 0;
    while (left < Math.min(a.length, b.length) && a[left] === b[left]) left += 1;
    let right = 0;
    while (right < Math.min(a.length, b.length) - left && a[a.length - 1 - right] === b[b.length - 1 - right]) right += 1;
    return state.tr.insertText(b.slice(left, b.length - right), from + 1 + left, from + 1 + a.length - right);
  }
  return state.tr.replaceWith(from, startOf(state.doc, oldEnd), lines.slice(head, newEnd).map(toNode));
}

/** Joins two lines, adding a space between words in scripts that use them. */
function join(state: EditorState, boundary: number): Transaction {
  const left = state.doc.resolve(boundary).nodeBefore!.textContent;
  const right = state.doc.resolve(boundary).nodeAfter!.textContent;
  const tr = state.tr.join(boundary);
  const spaced = /[^\s\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]$/u.test(left) && /^[^\s\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/u.test(right);
  if (spaced) tr.insertText(" ", boundary - 1);
  return tr.setSelection(TextSelection.create(tr.doc, boundary - 1)).scrollIntoView();
}

const joinUp: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset > 0 || $from.depth === 0 || $from.index(0) === 0) return false;
  dispatch?.(join(state, $from.before(1)));
  return true;
};

const joinDown: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.depth === 0 || $from.parentOffset < $from.parent.content.size) return false;
  if ($from.index(0) >= state.doc.childCount - 1) return false;
  dispatch?.(join(state, $from.after(1)));
  return true;
};

const enter: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (empty && $from.depth && $from.parent.content.size && $from.parentOffset === $from.parent.content.size) {
    const next = $from.index(0) + 1 < state.doc.childCount ? state.doc.child($from.index(0) + 1) : null;
    // The next line is already empty and waiting, so go there instead of adding another.
    if (next && !next.content.size) {
      dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.after(1) + 1)).scrollIntoView());
      return true;
    }
  }
  return splitBlock(state, dispatch);
};

export function ColumnEditor(props: Props) {
  const { lines, label, lang, spellCheck, ref } = props;
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const live = useRef(props);
  live.current = props;

  useLayoutEffect(() => {
    const run =
      (action: () => void): Command =>
      (_state, dispatch) => {
        if (dispatch) action();
        return true;
      };
    const command = (name: LineCommand) => run(() => live.current.onCommand(name));
    const side = (delta: 1 | -1): Command => () => live.current.onSide(delta);
    const editor = new EditorView(host.current!, {
      state: EditorState.create({
        doc: makeDoc(live.current.lines),
        plugins: [
          keymap({
            Enter: enter,
            "Shift-Enter": enter,
            Backspace: joinUp,
            "Mod-Backspace": joinUp,
            Delete: joinDown,
            "Mod-z": run(() => live.current.onUndo()),
            "Mod-Shift-z": run(() => live.current.onRedo()),
            "Mod-y": run(() => live.current.onRedo()),
            "Mod-Enter": command("insert"),
            "Mod-Shift-k": command("remove"),
            "Mod-Alt-ArrowDown": command("pushDown"),
            "Mod-Alt-ArrowUp": command("pullUp"),
            "Alt-ArrowDown": command("swapDown"),
            "Alt-ArrowUp": command("swapUp"),
            Tab: side(1),
            "Shift-Tab": side(-1),
          }),
          keymap(baseKeymap),
        ],
      }),
      dispatchTransaction(tr) {
        const next = editor.state.apply(tr);
        editor.updateState(next);
        if (tr.getMeta("outside")) return;
        if (tr.docChanged) live.current.onText(toLines(next.doc));
        if (editor.hasFocus() || tr.docChanged) live.current.onCursor(next.selection.$head.index(0));
      },
      handleDOMEvents: {
        focus: () => {
          live.current.onCursor(editor.state.selection.$head.index(0));
          return false;
        },
      },
      handlePaste(target, event) {
        const text = event.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
        if (!text) return false;
        if (!live.current.onPaste(text)) target.dispatch(target.state.tr.replaceSelection(sliceOf(text)).scrollIntoView());
        return true;
      },
      // Dragging text between lines would tear rows apart in ways that are hard to see.
      handleDrop: (_view, _event, _slice, moved) => moved,
      clipboardTextParser: (text) => sliceOf(text.replace(/\r\n?/g, "\n")),
      clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "\n"),
      scrollMargin: { top: 130, bottom: 80, left: 24, right: 24 },
      scrollThreshold: { top: 110, bottom: 60, left: 0, right: 0 },
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    view.current?.setProps({
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        spellcheck: String(spellCheck),
        ...(lang !== "und" && { lang }),
      },
    });
  }, [label, lang, spellCheck]);

  useLayoutEffect(() => {
    const editor = view.current;
    const tr = editor && patch(editor.state, lines);
    if (tr) editor.dispatch(tr.setMeta("outside", true));
  }, [lines]);

  useImperativeHandle(ref, () => ({
    focusRow(row, where = "end") {
      const editor = view.current;
      if (!editor) return;
      const at = Math.max(0, Math.min(row, editor.state.doc.childCount - 1));
      const start = startOf(editor.state.doc, at) + 1;
      const pos = where === "start" ? start : start + editor.state.doc.child(at).content.size;
      editor.focus();
      editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)).scrollIntoView());
    },
  }));

  return <div ref={host} className="col-text" />;
}

function sliceOf(text: string) {
  return new Slice(Fragment.from(text.split("\n").map(toNode)), 1, 1);
}

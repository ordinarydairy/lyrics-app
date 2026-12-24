import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { IconButton } from "../components/ui/icon-button";
import { formatClock } from "../saved-io";
import { matchLines, putMatch } from "./align";
import { ColumnEditor, type ColumnHandle, type LineCommand } from "./ColumnEditor";
import {
  deleteBlankRows,
  deleteRow,
  detectLang,
  gapsIn,
  timingOf,
  insertRow,
  isBlank,
  newColumn,
  patchColumn,
  pullUp,
  pushDown,
  setColumnLines,
  setRowTime,
  swapLine,
  tidy,
  type Column,
  type SongDoc,
} from "./doc";
import { looksLikeLrc, parseLrc, placeByTime, songFromLrc } from "./formats";
import { sendToVerse } from "./store";
import { TagEditor } from "./Tags";
import { Icon, keys, langName, LangSelect, useMenu, type MenuItem } from "./ui";

export const SOURCE_NAMES: Record<string, string> = {
  netease: "NetEase",
  qq: "QQ Music",
  kugou: "Kugou",
  lrclib: "LRCLIB",
};

type Notify = (text: string, action?: { label: string; run: () => void }) => void;

type Props = {
  doc: SongDoc;
  saved: boolean;
  hasGeminiKey: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** `tag` groups quick edits of the same kind into one undo step. */
  edit: (change: (doc: SongDoc) => SongDoc, tag?: string) => void;
  current: () => SongDoc | undefined;
  onUndo: () => void;
  onRedo: () => void;
  knownTags: string[];
  onTags: (tags: string[]) => void;
  onSource: () => void;
  onExport: () => void;
  onSidebar: () => void;
  onGeminiKey: () => void;
  notify: Notify;
};

export function Sheet(props: Props) {
  const { doc, edit, notify, onUndo, onRedo } = props;
  const [cursor, setCursor] = useState({ column: doc.columns.at(-1)!.id, row: 0 });
  const [matching, setMatching] = useState<string[]>([]);
  const handles = useRef(new Map<string, ColumnHandle>());
  const pending = useRef<{ column: string; row: number; where: "start" | "end" } | null>(null);
  const grid = useRef<HTMLDivElement | null>(null);
  const sizes = useRef<HTMLStyleElement | null>(null);
  const { menu, open } = useMenu();

  const column = doc.columns.find((item) => item.id === cursor.column) ?? doc.columns[0];
  const isOriginal = column === doc.columns[0];
  const row = Math.min(cursor.row, doc.rows.length - 1);

  /** Gives each line the height of its tallest neighbour, so row i sits level in every textbox. */
  function level() {
    if (!grid.current || !sizes.current) return;
    const texts = Array.from(grid.current.querySelectorAll(".col-text")).map((col) => col.querySelectorAll<HTMLElement>(".ln > .t"));
    const heights: number[] = [];
    for (const list of texts) list.forEach((el, i) => (heights[i] = Math.max(heights[i] || 0, el.offsetHeight)));
    const css = heights.map((h, i) => `.sheet .ln:nth-child(${i + 1}){height:${h + 12}px}`).join("");
    if (sizes.current.textContent !== css) sizes.current.textContent = css;
  }

  useLayoutEffect(() => {
    level();
    if (!pending.current) return;
    const { column: id, row: at, where } = pending.current;
    pending.current = null;
    handles.current.get(id)?.focusRow(at, where);
  });

  useEffect(() => {
    const watch = new ResizeObserver(level);
    watch.observe(grid.current!);
    void document.fonts.ready.then(level);
    return () => watch.disconnect();
  }, []);

  function focusRow(id: string, at: number, where: "start" | "end" = "end") {
    handles.current.get(id)?.focusRow(at, where);
  }

  function command(name: LineCommand) {
    const id = column.id;
    const go = (at: number, where: "start" | "end" = "end") => {
      pending.current = { column: id, row: Math.max(0, at), where };
    };
    const max = doc.rows.length - 1;
    if (name === "insert") {
      go(row + 1);
      edit((d) => insertRow(d, row + 1));
    } else if (name === "remove") {
      go(Math.min(row, max - 1));
      edit((d) => deleteRow(d, row));
    } else if (name === "pushDown") {
      if (isBlank(column.lines[row])) return;
      go(row + 1, "start");
      edit((d) => pushDown(d, id, row));
    } else if (name === "pullUp") {
      if (row < 1 || !isBlank(column.lines[row - 1])) {
        notify("The line above has text, so there is no gap to close.");
        return;
      }
      go(row - 1, "start");
      edit((d) => pullUp(d, id, row));
    } else {
      const delta = name === "swapUp" ? -1 : 1;
      if (isOriginal || row + delta < 0 || row + delta > max) return;
      go(row + delta);
      edit((d) => swapLine(d, id, row, delta));
    }
  }

  function removeBlank() {
    const next = deleteBlankRows(doc);
    const count = doc.rows.length - next.rows.length;
    if (!count) return;
    // Keeps the cursor on the line it was on.
    const above = doc.rows.slice(0, row).filter((_, i) => doc.columns.every((item) => isBlank(item.lines[i]))).length;
    pending.current = { column: column.id, row: Math.min(row - above, next.rows.length - 1), where: "end" };
    edit(deleteBlankRows);
    notify(`Deleted ${count} blank ${count === 1 ? "line" : "lines"}.`, { label: "Undo", run: onUndo });
  }

  const lineMenu: MenuItem[] = [
    { label: "Insert line below in every column", hint: keys("Mod+Enter"), onSelect: () => command("insert") },
    { label: "Delete line from every column", hint: keys("Mod+Shift+K"), onSelect: () => command("remove") },
    { label: "Delete all blank lines", disabled: deleteBlankRows(doc) === doc, onSelect: removeBlank },
    { label: "Push translation down to next gap", hint: keys("Mod+Alt+Down"), disabled: isOriginal, divider: true, onSelect: () => command("pushDown") },
    { label: "Pull translation up into gap", hint: keys("Mod+Alt+Up"), disabled: isOriginal, onSelect: () => command("pullUp") },
    { label: "Swap with line above", hint: keys("Alt+Up"), disabled: isOriginal, onSelect: () => command("swapUp") },
    { label: "Swap with line below", hint: keys("Alt+Down"), disabled: isOriginal, onSelect: () => command("swapDown") },
  ];

  function paste(target: Column, text: string): boolean {
    if (!text.includes("\n") || !target.lines.every(isBlank)) return false;
    const first = target === doc.columns[0];
    const others = doc.columns.filter((item) => item !== target);
    const lang = detectLang(text);
    const langPatch = lang === "und" ? {} : { lang };
    if (looksLikeLrc(text)) {
      if (!first) {
        const lines = placeByTime(doc, parseLrc(text).entries);
        edit((d) => tidy(patchColumn(d, target.id, { lines, ...langPatch })));
        return true;
      }
      if (others.some((item) => !item.lines.every(isBlank))) return false;
      const song = songFromLrc(parseLrc(text));
      edit((d) =>
        tidy({
          ...d,
          title: d.title || song.title,
          artist: d.artist || song.artist,
          rows: song.rows,
          columns: [{ ...song.columns[0], id: target.id }, ...(song.columns.length > 1 ? song.columns.slice(1) : d.columns.slice(1))],
        }),
      );
      return true;
    }
    let lines = text.split("\n").map((line) => line.trim());
    if (first) {
      edit((d) => setColumnLines(patchColumn(d, target.id, langPatch), target.id, lines));
      return true;
    }
    const original = doc.columns[0].lines;
    const lyricCount = original.filter((line) => !isBlank(line)).length;
    if (!lyricCount) return false;
    // Verse breaks in the paste would push lines out of step when the lyrics have none.
    if (lyricCount === original.length) lines = lines.filter(Boolean);
    edit((d) => tidy(patchColumn(d, target.id, { lines, ...langPatch })));
    const count = lines.filter(Boolean).length;
    if (count === lyricCount) notify(`Pasted ${count} lines, one for each lyric line.`);
    else {
      notify(`Pasted ${count} lines for ${lyricCount} lyric lines.`, {
        label: "Match lines",
        run: () => void match(target.id),
      });
    }
    return true;
  }

  async function match(id: string) {
    const before = props.current();
    const target = before?.columns.find((item) => item.id === id);
    if (!before || !target || matching.includes(id)) return;
    setMatching((list) => [...list, id]);
    try {
      const result = await matchLines(before, target.lines);
      const now = props.current();
      const same =
        now?.id === before.id &&
        now.columns[0].lines === before.columns[0].lines &&
        now.columns.find((item) => item.id === id)?.lines === target.lines;
      if (!same) {
        notify("The lyrics changed while lines were being matched, so nothing was moved. Match again.");
        return;
      }
      edit((d) => putMatch(d, id, result));
      const rest = result.leftover
        ? ` ${result.leftover} unused ${result.leftover === 1 ? "line is" : "lines are"} at the bottom.`
        : "";
      if (result.engine === "gemini") notify(`Matched with Gemini.${rest}`, { label: "Undo", run: onUndo });
      else if (props.hasGeminiKey) notify(`Gemini could not match these lines, so they were matched by length and order.${rest}`, { label: "Undo", run: onUndo });
      else notify(`Matched by length and order. Gemini matches by meaning.${rest}`, { label: "Add Gemini key", run: props.onGeminiKey });
    } catch (err) {
      notify(err instanceof Error ? err.message : "These lines could not be matched.");
    } finally {
      setMatching((list) => list.filter((item) => item !== id));
    }
  }

  function addTranslation() {
    const used = doc.columns.map((item) => item.lang);
    const lang = ["en", "zh", "ja", "ko", "es"].find((code) => !used.includes(code)) ?? "und";
    const next = newColumn(lang);
    pending.current = { column: next.id, row: 0, where: "start" };
    edit((d) => tidy({ ...d, columns: [...d.columns, next] }));
  }

  function columnMenu(target: Column, index: number): MenuItem[] {
    const move = (to: number) =>
      edit((d) => {
        const columns = d.columns.filter((item) => item.id !== target.id);
        columns.splice(to, 0, d.columns.find((item) => item.id === target.id)!);
        return { ...d, columns };
      });
    return [
      {
        label: "Use in Verse player",
        disabled: !doc.source || !doc.source_id || target.lines.every(isBlank),
        onSelect: () =>
          void sendToVerse(doc, target).then(
            () => notify(`Verse will show this ${langName(target.lang)} translation when the song plays.`),
            () => notify("The translation could not be sent to Verse. Check that the Verse server is running."),
          ),
      },
      { label: "Move left", divider: true, disabled: index <= 1, onSelect: () => move(index - 1) },
      { label: "Move right", disabled: index >= doc.columns.length - 1, onSelect: () => move(index + 1) },
      {
        label: "Delete translation",
        danger: true,
        divider: true,
        onSelect: () => {
          edit((d) => tidy({ ...d, columns: d.columns.filter((item) => item.id !== target.id) }));
          notify(`Deleted the ${langName(target.lang)} translation.`, { label: "Undo", run: onUndo });
        },
      },
    ];
  }

  function nextGap(target: Column) {
    const gaps = gapsIn(doc, target);
    const after = target.id === cursor.column ? gaps.find((at) => at > row) : undefined;
    focusRow(target.id, after ?? gaps[0]);
  }

  const active = doc.rows[row];
  return (
    <main className="editor">
      <header className="song-bar">
        <span className="sidebar-toggle">
          <IconButton label="show songs" icon={<Icon name="sidebar" />} onClick={props.onSidebar} />
        </span>
        <div className="song-name">
          <input
            className="song-title"
            aria-label="Song title"
            placeholder="song title"
            value={doc.title}
            onChange={(event) => edit((d) => ({ ...d, title: event.target.value }), "title")}
          />
          <input
            className="song-artist"
            aria-label="Artist"
            placeholder="artist"
            value={doc.artist}
            onChange={(event) => edit((d) => ({ ...d, artist: event.target.value }), "artist")}
          />
          <TagEditor tags={doc.tags} known={props.knownTags} onChange={props.onTags} />
        </div>
        <div className="song-actions">
          <IconButton label={`undo (${keys("Mod+Z")})`} icon={<Icon name="undo" />} disabled={!props.canUndo} onClick={onUndo} />
          <IconButton label={`redo (${keys("Mod+Shift+Z")})`} icon={<Icon name="redo" />} disabled={!props.canRedo} onClick={onRedo} />
          <Button variant="ghost" iconRight={<Icon name="down" />} aria-haspopup="menu" onClick={(event) => open(event.currentTarget, lineMenu)}>
            Line
          </Button>
          <Button variant="secondary" onClick={addTranslation}>
            Add translation
          </Button>
          <Button onClick={props.onExport}>Export</Button>
        </div>
      </header>

      <div className="sheet-scroll">
        <style ref={sizes} />
        <style>{`.sheet .ln:nth-child(${row + 1}){background-color:var(--row)}`}</style>
        <div ref={grid} className="sheet" style={{ "--cols": doc.columns.length } as React.CSSProperties}>
          <div className="col-head time-head">Time</div>
          {doc.columns.map((item, index) => {
            const gaps = index ? gapsIn(doc, item).length : 0;
            return (
              <div key={item.id} className="col-head">
                <div className="col-head-row">
                  <LangSelect
                    value={item.lang}
                    label={index ? `Language of translation ${index}` : "Language of the original lyrics"}
                    onChange={(lang) => edit((d) => patchColumn(d, item.id, { lang }))}
                  />
                  {index > 0 && (
                    <>
                      <span className="spacer" />
                      {gaps > 0 && gaps < doc.rows.length && !item.lines.every(isBlank) && (
                        <button type="button" className="gap-link" title="go to the next empty line" onClick={() => nextGap(item)}>
                          {gaps} empty
                        </button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={matching.includes(item.id)}
                        disabled={item.lines.every(isBlank) || doc.columns[0].lines.every(isBlank)}
                        title="line this translation up with the original"
                        onClick={() => void match(item.id)}
                      >
                        Match lines
                      </Button>
                      <IconButton
                        size="sm"
                        label={`more for ${langName(item.lang)}`}
                        icon={<Icon name="more" />}
                        aria-haspopup="menu"
                        onClick={(event) => open(event.currentTarget, columnMenu(item, index))}
                      />
                    </>
                  )}
                </div>
                {index === 0 ? (
                  <button type="button" className="credit credit-link" onClick={props.onSource}>
                    {timingLabel(doc)}
                  </button>
                ) : (
                  <input
                    className="credit"
                    aria-label={`Translator of ${langName(item.lang)}`}
                    placeholder="translator"
                    value={item.translator}
                    onChange={(event) => edit((d) => patchColumn(d, item.id, { translator: event.target.value }), `by:${item.id}`)}
                  />
                )}
              </div>
            );
          })}
          <div className="times">
            {doc.rows.map((item, i) => (
              <TimeCell key={i} index={i} value={item.time_ms} edit={edit} />
            ))}
          </div>
          {doc.columns.map((item, index) => (
            <ColumnEditor
              key={item.id}
              ref={(handle) => {
                if (handle) handles.current.set(item.id, handle);
                else handles.current.delete(item.id);
              }}
              lines={item.lines}
              label={index ? `${langName(item.lang)} translation` : "Original lyrics"}
              lang={item.lang}
              spellCheck={index > 0}
              onText={(lines) => edit((d) => setColumnLines(d, item.id, lines), `text:${item.id}`)}
              onCursor={(at) => setCursor((prev) => (prev.column === item.id && prev.row === at ? prev : { column: item.id, row: at }))}
              onPaste={(text) => paste(item, text)}
              onCommand={command}
              onUndo={onUndo}
              onRedo={onRedo}
              onSide={(delta) => {
                const next = doc.columns[index + delta];
                if (!next) return false;
                focusRow(next.id, row);
                return true;
              }}
            />
          ))}
        </div>
      </div>

      <footer className="status-bar">
        <div className="words" aria-label={`Word times for line ${row + 1}`}>
          {active.words?.length ? (
            active.words.map((word, i) => (
              <span key={i} className="word">
                <span>{word.text.trim()}</span>
                <time>{(word.time_ms / 1000).toFixed(2)}</time>
              </span>
            ))
          ) : (
            <span className="note">{isBlank(doc.columns[0].lines[row]) ? "" : "No word timing on this line"}</span>
          )}
        </div>
        <span className="note">{props.saved ? "Saved" : "Saving"}</span>
      </footer>
      {menu}
    </main>
  );
}

function timingLabel(doc: SongDoc) {
  if (doc.columns[0].lines.every(isBlank)) return "Find lyrics";
  const kind = { word: "word timing", line: "line timing", none: "no timing" }[timingOf(doc)];
  const from = doc.source && SOURCE_NAMES[doc.source];
  return from ? `${from}, ${kind}` : kind[0].toUpperCase() + kind.slice(1);
}

export function parseTime(text: string): number | null | undefined {
  const value = text.trim();
  if (!value) return null;
  const match = value.match(/^(?:(\d{1,3}):)?(\d{1,3})(?:[.,](\d{1,3}))?$/);
  if (!match) return undefined;
  return Number(match[1] || 0) * 60_000 + Number(match[2]) * 1000 + Number((match[3] || "").padEnd(3, "0"));
}

const TimeCell = memo(
  function TimeCell({ index, value, edit }: { index: number; value: number | null; edit: Props["edit"] }) {
    const shown = value == null ? "" : formatClock(value);
    const [draft, setDraft] = useState<string | null>(null);
    function commit() {
      if (draft != null && draft !== shown) {
        const time = parseTime(draft);
        if (time !== undefined) edit((d) => setRowTime(d, index, time));
      }
      setDraft(null);
    }
    return (
      <div className="ln">
        <input
          className="t"
          tabIndex={-1}
          inputMode="decimal"
          aria-label={`Time of line ${index + 1}`}
          placeholder="set time"
          value={draft ?? shown}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") setDraft(null);
          }}
        />
      </div>
    );
  },
  (a, b) => a.value === b.value && a.index === b.index,
);

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "./components/ui/button";
import { AlertDialog } from "./components/ui/dialog";
import { SegmentedControl } from "./components/ui/segmented-control";
import { TextField } from "./components/ui/text-field";
import {
  archiveFromKeys,
  downloadBlob,
  expandUploadFiles,
  fetchSongLyrics,
  importUploadedFiles,
  parseTtml,
  safeFileName,
  songToLrc,
  uploadNote,
  zipStore,
} from "./saved-io";
import {
  alignSavedValues,
  deleteSavedTranslationByKey,
  hasSavedTiming,
  languageName,
  readSavedTranslationByKey,
  writeSavedTranslationByKey,
  rememberSavedTiming,
  savedLines,
  savedTiming,
  savedWords,
  songFromSaved,
  timingName,
  type SavedTiming,
  type SavedTranslation,
  type SavedTranslationSummary,
} from "./translate";
import { isInstrumentalLyric } from "./instrumental";
import type { Lang, LyricLine, Song } from "./types";

const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "zh", label: "Chinese" },
  { id: "ja", label: "Japanese" },
  { id: "ko", label: "Korean" },
];

function UploadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15.5V4.8" />
      <path d="M8.2 8.4 12 4.6l3.8 3.8" />
      <path d="M5 15.8v2.4A1.8 1.8 0 0 0 6.8 20h10.4A1.8 1.8 0 0 0 19 18.2v-2.4" />
    </svg>
  );
}

export type SavedView = "overlap" | "side";

const VIEW_KEY = "handline.savedView";

type SavedDetail = {
  key: string;
  source: string;
  id: string;
  title: string;
  artist: string;
  language: string | null;
  translator: string;
  originals: string[];
  translations: (string | null)[];
  times: (number | null)[];
  originalsMissing: boolean;
};

export function readSavedView(): SavedView {
  return localStorage.getItem(VIEW_KEY) === "side" ? "side" : "overlap";
}

export function writeSavedView(view: SavedView) {
  localStorage.setItem(VIEW_KEY, view);
}

/** Saved songs whose title or artist contains the search. An empty search keeps them all. */
export function searchSaved(items: SavedTranslationSummary[], query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter(
    (item) => item.title.toLowerCase().includes(needle) || item.artist.toLowerCase().includes(needle),
  );
}

export function SavedTranslationsPage({
  items,
  sourceName,
  langName,
  currentSong,
  query,
  onQueryChange,
  onOpen,
  onImported,
  onDeleted,
}: {
  items: SavedTranslationSummary[];
  sourceName: (source: string) => string;
  langName: (code: string) => string;
  currentSong: Song | null;
  query: string;
  onQueryChange: (value: string) => void;
  onOpen: (item: SavedTranslationSummary) => void;
  onImported: () => void;
  onDeleted: (keys: string[]) => void;
}) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const selectedSet = new Set(selected);
  const selectRef = useRef<HTMLButtonElement | null>(null);
  const visible = searchSaved(items, query);
  const shownCount = visible.filter((item) => selectedSet.has(item.key)).length;
  const hiddenCount = selected.length - shownCount;
  const allShown = visible.length > 0 && shownCount === visible.length;

  // Deleting ends selecting, which removes the Delete button the dialog would return focus to.
  const wasSelecting = useRef(false);
  useEffect(() => {
    if (wasSelecting.current && !selecting) selectRef.current?.focus({ preventScroll: true });
    wasSelecting.current = selecting;
  }, [selecting]);

  useEffect(() => {
    const keys = new Set(items.map((item) => item.key));
    setSelected((prev) => prev.filter((key) => keys.has(key)));
  }, [items]);

  function toggle(key: string) {
    setSelected((prev) => (prev.includes(key) ? prev.filter((row) => row !== key) : [...prev, key]));
  }

  function toggleSelecting() {
    setSelecting(!selecting);
    setSelected([]);
    setNote(null);
  }

  /** Acts on the rows in view, so a search narrows it. Rows picked under another search stay picked. */
  function toggleShown() {
    const shown = visible.map((item) => item.key);
    setSelected((prev) => (allShown ? prev.filter((key) => !shown.includes(key)) : [...new Set([...prev, ...shown])]));
  }

  async function saveJson() {
    setBusy(true);
    setNote(null);
    try {
      const archive = await archiveFromKeys(selected);
      if (!archive.translations.length) {
        setNote("Select at least one translation to save.");
        return;
      }
      downloadBlob(
        "handline-translations.json",
        new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }),
      );
      setNote(
        archive.translations.length === 1
          ? "Saved 1 translation as JSON."
          : `Saved ${archive.translations.length} translations as JSON.`,
      );
    } catch {
      setNote("Those translations could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveLrc() {
    const chosen = items.filter((item) => selectedSet.has(item.key));
    if (!chosen.length) {
      setNote("Select at least one translation to save.");
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const files: { name: string; text: string }[] = [];
      const used = new Set<string>();
      for (const item of chosen) {
        const saved = readSavedTranslationByKey(item.key);
        const own = saved && hasSavedTiming(saved) ? songFromSaved({ ...saved, source: item.source, id: item.id }) : null;
        const song = own || (await fetchSongLyrics(item.source, item.id));
        const withTranslation: Song = {
          ...song,
          translator: saved?.translator?.trim() || null,
          translation_language: saved?.language || null,
          lines: own
            ? own.lines
            : song.lines.map((line, i) => ({
                ...line,
                original: saved?.originals?.[i] || line.original,
                translation: saved?.lines[i] ? saved.lines[i] : null,
              })),
        };
        const base = uniqueExportBase(song.title || item.title, song.artist || item.artist, used);
        files.push({ name: `${base}.lrc`, text: songToLrc(withTranslation, "original") });
        files.push({ name: `${base}.tr.lrc`, text: songToLrc(withTranslation, "translation") });
      }
      downloadBlob(
        chosen.length === 1 ? `${safeFileName(chosen[0].title)}-lrc.zip` : "handline-translations.zip",
        zipStore(files),
      );
      setNote(
        chosen.length === 1
          ? "Saved the original .lrc and translation .tr.lrc as a file pair."
          : `Saved ${chosen.length} LRC file pairs.`,
      );
    } catch {
      setNote("Those lyric files could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadFiles(fileList: FileList | null) {
    const picked = fileList ? Array.from(fileList) : [];
    if (!picked.length) return;
    setBusy(true);
    setNote(null);
    try {
      const files = await expandUploadFiles(picked);
      const result = await importUploadedFiles(
        files,
        currentSong
          ? {
              title: currentSong.title,
              artist: currentSong.artist,
              source: currentSong.source,
              id: currentSong.id,
            }
          : null,
      );
      onImported();
      setNote(uploadNote(result));
    } catch (err) {
      setNote(
        err instanceof SyntaxError
          ? "That JSON file could not be read."
          : err instanceof Error
            ? err.message
            : "Those files could not be uploaded.",
      );
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function deleteSelected() {
    const keys = selected.filter((key) => items.some((item) => item.key === key));
    if (!keys.length) return;
    for (const key of keys) deleteSavedTranslationByKey(key);
    setSelected([]);
    setSelecting(false);
    setConfirmDelete(false);
    onDeleted(keys);
    setNote(keys.length === 1 ? "Deleted 1 translation." : `Deleted ${keys.length} translations.`);
  }

  const deleteCount = selected.length;
  const deleteTitle = deleteCount === 1 ? "Delete translation" : "Delete translations";
  const deleteLabel = deleteCount === 1 ? "Delete translation" : "Delete translations";

  return (
    <div className="saved-page">
      {items.length > 0 && (
        <TextField
          type="search"
          aria-label="Search saved translations"
          placeholder="Search by title or artist"
          clearable
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onClear={() => onQueryChange("")}
          autoComplete="off"
          spellCheck={false}
        />
      )}
      <div className="saved-toolbar">
        {selecting ? (
          <label className="saved-select-all">
            <input
              type="checkbox"
              checked={allShown}
              disabled={!visible.length}
              ref={(el) => {
                if (el) el.indeterminate = shownCount > 0 && !allShown;
              }}
              onChange={toggleShown}
            />
            <span>{query.trim() ? "Select all results" : "Select all"}</span>
          </label>
        ) : (
          <Button
            variant="secondary"
            icon={<UploadIcon />}
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            Upload
          </Button>
        )}
        {items.length > 0 && (
          <Button ref={selectRef} variant="ghost" disabled={busy} onClick={toggleSelecting}>
            {selecting ? "Done" : "Select"}
          </Button>
        )}
        <input
          ref={fileRef}
          className="sr-only"
          type="file"
          tabIndex={-1}
          aria-label="Upload translations"
          accept=".json,.lrc,.ttml,.xml,.zip,application/json,text/plain,application/xml,text/xml,application/zip,application/x-zip-compressed"
          multiple
          onChange={(event) => void uploadFiles(event.target.files)}
        />
      </div>
      {note && (
        <p className="menu-note" role="status">
          {note}
        </p>
      )}
      {visible.length > 0 ? (
        <div className="menu-list">
          {visible.map((item) => {
            const text = (
              <>
                <span className="menu-row-label">{item.title}</span>
                <span className="menu-row-meta">
                  {[
                    item.artist,
                    sourceName(item.source),
                    timingName(item.timing),
                    item.language ? langName(item.language) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </>
            );
            return selecting ? (
              <label key={item.key} className="menu-row saved-pick">
                <input type="checkbox" checked={selectedSet.has(item.key)} onChange={() => toggle(item.key)} />
                <span className="saved-pick-text">{text}</span>
              </label>
            ) : (
              <button
                key={item.key}
                type="button"
                className="menu-row is-stacked"
                data-nav={item.key}
                onClick={() => onOpen(item)}
              >
                {text}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="menu-note">
          {items.length
            ? "No saved translations match that search."
            : "No translations saved yet. Edit a translation, or upload a file."}
        </p>
      )}
      {!selecting && (
        <p className="menu-note">
          Upload a JSON archive, TTML files, LRC pairs, or a zip of one or more songs. Songs that are not in the lyric libraries are still saved from the uploaded files.
        </p>
      )}
      {selecting && (
        <div className="saved-bar" role="group" aria-label="Selected translations">
          <p role="status">
            {selected.length
              ? `${selected.length} selected${hiddenCount ? `, ${hiddenCount} not in this search` : ""}`
              : "Select translations to save or delete"}
          </p>
          <div className="saved-bar-actions">
            <Button variant="secondary" disabled={busy || !selected.length} onClick={() => void saveJson()}>
              Save JSON
            </Button>
            <Button variant="secondary" disabled={busy || !selected.length} onClick={() => void saveLrc()}>
              Save LRC
            </Button>
            <Button variant="destructive" disabled={busy || !selected.length} onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          </div>
        </div>
      )}
      <AlertDialog
        contained
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={deleteTitle}
        description={
          deleteCount === 1
            ? "This removes the saved translation. The library translation will show again if one exists."
            : `This removes ${deleteCount} saved translations. Library translations will show again if they exist.`
        }
        confirmLabel={deleteLabel}
        cancelLabel="Cancel"
        danger
        onConfirm={deleteSelected}
      />
    </div>
  );
}

/** A lyric field as tall as its text. Browsers without field-sizing are measured instead. */
export function LineField({
  label,
  value,
  kind,
  index,
  className,
  placeholder,
  onChange,
  onKeyDown,
}: {
  label: string;
  value: string;
  kind: "orig" | "tr";
  index: number;
  className?: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || CSS.supports("field-sizing", "content")) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  });
  return (
    <textarea
      ref={ref}
      className={className ?? `saved-field is-${kind}`}
      aria-label={label}
      data-kind={kind}
      data-line={index}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      enterKeyHint="next"
      dir="auto"
      autoComplete="off"
      spellCheck={false}
      rows={1}
    />
  );
}

function lineClock(timeMs: number | null) {
  if (timeMs == null) return "";
  const seconds = Math.floor(Math.max(0, timeMs) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function detailFrom(item: SavedTranslationSummary, saved: SavedTranslation): SavedDetail {
  const count = Math.max(saved.originals?.length || 0, saved.lines.length);
  const rows = Array.from({ length: count }, (_, i) => i);
  return {
    key: item.key,
    source: item.source,
    id: item.id,
    title: saved.title?.trim() || item.title,
    artist: saved.artist?.trim() || item.artist,
    language: saved.language,
    translator: saved.translator || "",
    originals: rows.map((i) => saved.originals?.[i] || ""),
    translations: rows.map((i) => saved.lines[i] ?? null),
    times: rows.map((i) => saved.times?.[i] ?? null),
    originalsMissing: !saved.originals?.some(Boolean),
  };
}

export function SavedTranslationDetail({
  item,
  view,
  onViewChange,
  onOpenLyrics,
  onEdited,
  onDeleted,
}: {
  item: SavedTranslationSummary;
  view: SavedView;
  onViewChange: (view: SavedView) => void;
  onOpenLyrics: () => void;
  onEdited: (source: string, id: string) => void;
  onDeleted: () => void;
}) {
  const [detail, setDetail] = useState<SavedDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [timing, setTiming] = useState<SavedTiming | null>(null);
  const [checking, setChecking] = useState(false);
  const [changed, setChanged] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ttmlRef = useRef<HTMLInputElement | null>(null);
  const linesRef = useRef<HTMLDivElement | null>(null);
  const lastLine = useRef(-1);
  // The song as it was when this page opened, for Undo all.
  const before = useRef<SavedTranslation | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setNote(null);
    setChanged(false);
    setChecking(false);
    setTiming(null);
    before.current = null;
    lastLine.current = -1;
    const saved = readSavedTranslationByKey(item.key);
    if (!saved) {
      setLoading(false);
      return;
    }
    const show = (row: SavedTranslation) => {
      setTiming(savedTiming(row));
      before.current ??= row;
    };
    if (hasSavedTiming(saved)) {
      // The saved lines and times are what the player uses, so nothing from a library replaces them.
      setDetail(detailFrom(item, saved));
      show(saved);
      setLoading(false);
      if (savedTiming(saved).kind === "word" || item.source === "upload" || item.source === "sample") return;
      setChecking(true);
      void fetchSongLyrics(item.source, item.id)
        .then((song) => {
          rememberSavedTiming(item.key, song);
          const next = readSavedTranslationByKey(item.key);
          if (!cancelled && next) setTiming(savedTiming(next));
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setChecking(false);
        });
      return () => {
        cancelled = true;
      };
    }
    // Older saves have only the translation. The library fills in the lyrics and times once.
    setLoading(true);
    void fetchSongLyrics(item.source, item.id)
      .then((song) => {
        if (cancelled) return;
        const loaded: SavedDetail = {
          ...detailFrom(item, saved),
          originals: saved.originals?.length
            ? alignSavedValues(song, saved.times, saved.originals, (i) => song.lines[i]?.original || "")
            : song.lines.map((line) => line.original),
          translations: alignSavedValues(song, saved.times, saved.lines, (i) => saved.lines[i] ?? null),
          times: song.lines.map((line) => line.time_ms),
          originalsMissing: false,
        };
        setDetail(loaded);
        persistDetail(loaded, song.lines, song);
        show(readSavedTranslationByKey(item.key) || saved);
      })
      .catch(() => {
        if (cancelled) return;
        setDetail(detailFrom(item, saved));
        show(saved);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item]);

  /** Word times come from `timed` first, then from what was saved. A line whose text changed loses its own. */
  function persistDetail(next: SavedDetail, timed: LyricLine[] = [], song?: Song) {
    const prev = readSavedTranslationByKey(next.key);
    const row: SavedTranslation = {
      lines: next.translations,
      language: next.language,
      translator: next.translator.trim() || null,
      title: next.title,
      artist: next.artist,
      source: next.source,
      id: next.id,
      track_id: prev?.track_id ?? null,
      originals: next.originals,
      times: next.times,
      words: savedWords(next.originals, next.times, [...timed, ...(prev ? savedLines(prev) : [])]),
      duration_secs: prev?.duration_secs ?? song?.duration_secs ?? null,
      album: prev?.album || song?.album || null,
      cover_url: prev?.cover_url || song?.cover_url || null,
    };
    writeSavedTranslationByKey(next.key, row);
    setTiming(savedTiming(row));
    onEdited(next.source, next.id);
  }

  function updateDetail(patch: Partial<SavedDetail>, timed: LyricLine[] = []) {
    if (!detail) return;
    const next = { ...detail, ...patch };
    setDetail(next);
    setChanged(true);
    persistDetail(next, timed);
  }

  function undoChanges() {
    const row = before.current;
    if (!row) return;
    const next = detailFrom(item, row);
    setDetail(next);
    setChanged(false);
    persistDetail(next, savedLines(row));
    setNote("Your changes since opening this song were undone.");
  }

  function editTranslation(index: number, text: string) {
    if (!detail) return;
    updateDetail({
      translations: detail.translations.map((line, i) => (i === index ? (text.trim() ? text : null) : line)),
    });
  }

  function editOriginal(index: number, text: string) {
    if (!detail) return;
    updateDetail({
      originals: detail.originals.map((line, i) => (i === index ? text : line)),
    });
  }

  function focusLine(kind: string, index: number) {
    const field = linesRef.current?.querySelector<HTMLTextAreaElement>(`[data-kind="${kind}"][data-line="${index}"]`);
    if (!field) return;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "center" });
  }

  /** Enter goes to the same field on the next line. Shift and Enter still breaks a line, and so does choosing a word in an IME. */
  function onFieldKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const { kind = "tr", line = "0" } = event.currentTarget.dataset;
    focusLine(kind, Number(line) + 1);
  }

  async function uploadTtml(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file || !detail) return;
    try {
      const parsed = parseTtml(await file.text());
      const translated = parsed.lines.some((line) => line.translation);
      const worded = parsed.lines.some((line) => line.words?.length);
      if (translated && parsed.lines.some((line) => line.time_ms != null)) {
        updateDetail(
          {
            originals: parsed.lines.map((line) => line.original),
            translations: parsed.lines.map((line) => line.translation),
            times: parsed.lines.map((line) => line.time_ms),
            language: parsed.language || detail.language,
            translator: parsed.translator || detail.translator,
            originalsMissing: false,
          },
          parsed.lines,
        );
        setNote(`Replaced the lines with ${file.name}.`);
      } else if (worded && savedWords(detail.originals, detail.times, parsed.lines)) {
        updateDetail({}, parsed.lines);
        setNote(`Added word timing from ${file.name}. The translation was not changed.`);
      } else {
        throw new Error(
          translated || worded
            ? "That TTML file's times do not match this song."
            : "That TTML file has no translation or word timing.",
        );
      }
    } catch (err) {
      setNote(err instanceof Error ? err.message : "That TTML file could not be read.");
    } finally {
      if (ttmlRef.current) ttmlRef.current.value = "";
    }
  }

  if (loading) return <p className="menu-note">Loading translation</p>;
  if (!detail) return <p className="menu-note">This saved translation could not be opened.</p>;

  const known = LANGS.some((row) => row.id === detail.language);
  const sung = detail.originals.map((text, i) =>
    detail.originalsMissing ? Boolean(detail.translations[i]) : Boolean(text.trim()) && !isInstrumentalLyric(text),
  );
  const total = sung.filter(Boolean).length;
  const missing = sung.flatMap((needed, i) => (needed && !detail.translations[i] ? [i] : []));
  const partial = timing?.kind === "word" && timing.timed < timing.sung;

  return (
    <div className="saved-detail">
      <div className="saved-status">
        <div className={`saved-timing${timing?.kind === "word" ? " is-word" : ""}`} role="status">
          <span>{timingName(timing?.kind ?? "none")}</span>
          <span className="saved-timing-meta">
            {checking
              ? "Checking for word timing"
              : timing?.kind === "word"
                ? partial
                  ? `${timing.timed} of ${timing.sung} lines`
                  : "Every line"
                : timing?.kind === "line"
                  ? "No word timing"
                  : "Lines will not follow the song"}
          </span>
        </div>
        <Button variant="primary" onClick={onOpenLyrics}>
          Open in player
        </Button>
      </div>
      <div className="saved-fields">
        <label className="saved-lang-field">
          <span>Language</span>
          <select
            value={detail.language || ""}
            onChange={(event) => updateDetail({ language: event.target.value || null })}
          >
            {!known && <option value={detail.language || ""}>{detail.language ? languageName(detail.language) : "Not set"}</option>}
            {LANGS.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </select>
        </label>
        <TextField
          label="Translator credit"
          value={detail.translator}
          onChange={(event) => updateDetail({ translator: event.target.value })}
          placeholder="Not credited"
          autoComplete="off"
        />
      </div>
      {detail.originalsMissing && (
        <p className="menu-note">Original lyrics could not be loaded. You can still edit the saved lines.</p>
      )}
      <SegmentedControl
        aria-label="Translation view"
        variant="tray"
        fullWidth
        value={view}
        onChange={(value) => onViewChange(value as SavedView)}
        options={[
          { value: "overlap", label: "Stacked" },
          { value: "side", label: "Side by side" },
        ]}
      />
      <div className="saved-progress">
        <p>
          {missing.length ? `${total - missing.length} of ${total} lines translated` : "Every line is translated"}
          <span>{changed ? "Changes saved" : "Changes save as you type"}</span>
        </p>
        {missing.length > 0 && (
          <Button
            variant="ghost"
            onClick={() => {
              const next = missing.find((i) => i > lastLine.current) ?? missing[0];
              lastLine.current = next;
              focusLine("tr", next);
            }}
          >
            Next empty
          </Button>
        )}
        {changed && (
          <Button variant="ghost" onClick={undoChanges}>
            Undo all
          </Button>
        )}
      </div>
      {note && (
        <p className="menu-note" role="status">
          {note}
        </p>
      )}
      <div
        ref={linesRef}
        className={`saved-pairs${view === "side" ? " is-side" : ""}`}
        onFocus={(event) => {
          const { line } = (event.target as HTMLElement).dataset;
          if (line != null) lastLine.current = Number(line);
        }}
      >
        {detail.originals.map((original, i) => (
          <div key={i} className="saved-pair">
            <span className="saved-time" aria-hidden="true">
              {lineClock(detail.times[i])}
            </span>
            <LineField
              kind="orig"
              index={i}
              label={`Original for line ${i + 1}`}
              value={original}
              onChange={(text) => editOriginal(i, text)}
              onKeyDown={onFieldKey}
            />
            <LineField
              kind="tr"
              index={i}
              label={`Translation for line ${i + 1}`}
              value={detail.translations[i] || ""}
              placeholder={sung[i] ? "Add a translation" : undefined}
              onChange={(text) => editTranslation(i, text)}
              onKeyDown={onFieldKey}
            />
          </div>
        ))}
      </div>
      <div className="saved-end">
        <Button variant="secondary" onClick={() => ttmlRef.current?.click()}>
          Replace from TTML
        </Button>
        <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
          Delete translation
        </Button>
        <input
          ref={ttmlRef}
          className="sr-only"
          type="file"
          tabIndex={-1}
          aria-label="Replace from TTML"
          accept=".ttml,.xml,application/xml,text/xml"
          onChange={(event) => void uploadTtml(event.target.files)}
        />
      </div>
      <AlertDialog
        contained
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete translation"
        description="This removes the saved translation. The library translation will show again if one exists."
        confirmLabel="Delete translation"
        cancelLabel="Cancel"
        danger
        onConfirm={() => {
          deleteSavedTranslationByKey(detail.key);
          setConfirmDelete(false);
          onDeleted();
        }}
      />
    </div>
  );
}

function uniqueExportBase(title: string, artist: string, used: Set<string>) {
  const titled = safeFileName(title);
  let base = used.has(titled.toLowerCase()) ? safeFileName(`${title} ${artist}`) : titled;
  const stem = base;
  let n = 2;
  while (used.has(base.toLowerCase())) {
    base = `${stem} ${n}`;
    n += 1;
  }
  used.add(base.toLowerCase());
  return base;
}

import { useEffect, useRef, useState } from "react";
import { Button } from "./components/ui/button";
import { AlertDialog } from "./components/ui/dialog";
import { SegmentedControl } from "./components/ui/segmented-control";
import { TextField } from "./components/ui/text-field";
import {
  applyTtmlToSong,
  archiveFromKeys,
  downloadBlob,
  expandUploadFiles,
  fetchSongLyrics,
  importUploadedFiles,
  parseTtml,
  safeFileName,
  songToLrc,
  zipStore,
} from "./saved-io";
import {
  alignSavedValues,
  deleteSavedTranslationByKey,
  readSavedTranslationByKey,
  writeSavedTranslationByKey,
  savedLines,
  savedWords,
  type SavedTranslationSummary,
} from "./translate";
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
        const song = await fetchSongLyrics(item.source, item.id);
        const saved = readSavedTranslationByKey(item.key);
        const withTranslation: Song = {
          ...song,
          lines: song.lines.map((line, i) => ({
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
      setNote(
        result.failed
          ? result.count === 1
            ? "Uploaded 1 translation. Some songs could not be imported."
            : `Uploaded ${result.count} translations. Some songs could not be imported.`
          : result.count === 1
            ? "Uploaded 1 translation."
            : `Uploaded ${result.count} translations.`,
      );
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
                    `${item.lineCount} ${item.lineCount === 1 ? "line" : "lines"}`,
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ttmlRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setDetail(null);
    setNote(null);
    const saved = readSavedTranslationByKey(item.key);
    const translations = saved?.lines || [];
    const params = new URLSearchParams({ source: item.source, id: item.id });
    void fetch(`/api/lyrics?${params}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("request failed");
        return res.json() as Promise<Song>;
      })
      .then((song) => {
        if (cancelled) return;
        const times = song.lines.map((line) => line.time_ms);
        const originals = saved?.originals?.length
          ? alignSavedValues(song, saved.times, saved.originals, (i) => song.lines[i]?.original || "")
          : song.lines.map((line) => line.original);
        const next = alignSavedValues(song, saved?.times, translations, (i) => translations[i] ?? null);
        const loaded: SavedDetail = {
          key: item.key,
          source: item.source,
          id: item.id,
          title: song.title || item.title,
          artist: song.artist || item.artist,
          language: saved?.language || item.language,
          translator: saved?.translator || "",
          originals,
          translations: next,
          times,
          originalsMissing: false,
        };
        persistDetail(loaded, song);
        setDetail(loaded);
      })
      .catch(() => {
        if (cancelled) return;
        setDetail({
          key: item.key,
          source: item.source,
          id: item.id,
          title: item.title,
          artist: item.artist,
          language: saved?.language || item.language,
          translator: saved?.translator || "",
          originals: saved?.originals?.length ? saved.originals : translations.map(() => ""),
          translations,
          times: saved?.times || translations.map(() => null),
          originalsMissing: !saved?.originals?.length,
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item]);

  function persistDetail(next: SavedDetail, song?: Song) {
    const prev = readSavedTranslationByKey(next.key);
    const timed: LyricLine[] = [...(prev ? savedLines(prev) : []), ...(song?.lines || [])];
    writeSavedTranslationByKey(next.key, {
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
      words: savedWords(next.originals, next.times, timed),
      duration_secs: prev?.duration_secs ?? song?.duration_secs ?? null,
      album: prev?.album || song?.album || null,
      cover_url: prev?.cover_url || song?.cover_url || null,
    });
    onEdited(next.source, next.id);
  }

  function updateDetail(patch: Partial<SavedDetail>) {
    if (!detail) return;
    const next = { ...detail, ...patch };
    setDetail(next);
    persistDetail(next);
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

  async function uploadTtml(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file || !detail) return;
    try {
      const parsed = parseTtml(await file.text());
      const applied = applyTtmlToSong(
        { lines: detail.originals.map((original, i) => ({ original, time_ms: detail.times[i] ?? null })) },
        parsed,
      );
      if (!applied.translations.some(Boolean)) {
        throw new Error("That TTML file did not match these lines by timestamp.");
      }
      updateDetail({
        translations: applied.translations,
        originals: applied.originals,
        language: applied.language || detail.language,
      });
      setNote("Matched the TTML lines by timestamp.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "That TTML file could not be read.");
    } finally {
      if (ttmlRef.current) ttmlRef.current.value = "";
    }
  }

  if (loading) return <p className="menu-note">Loading translation</p>;
  if (!detail) return <p className="menu-note">This saved translation could not be opened.</p>;

  const count = Math.max(detail.originals.length, detail.translations.length);
  const languageValue = LANGS.some((item) => item.id === detail.language) ? (detail.language as Lang) : "en";

  return (
    <div className="saved-detail">
      <Button variant="secondary" onClick={onOpenLyrics}>
        Open in player
      </Button>
      <div className="saved-detail-lang">
        <label className="saved-lang-field">
          <span className="sr-only">Translation language</span>
          <select
            aria-label="Translation language"
            value={languageValue}
            onChange={(event) => updateDetail({ language: event.target.value })}
          >
            {LANGS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <Button variant="secondary" size="sm" onClick={() => ttmlRef.current?.click()}>
          Upload TTML
        </Button>
        <input
          ref={ttmlRef}
          className="sr-only"
          type="file"
          accept=".ttml,.xml,application/xml,text/xml"
          onChange={(event) => void uploadTtml(event.target.files)}
        />
      </div>
      <TextField
        label="Translator credit"
        optional
        value={detail.translator}
        onChange={(event) => updateDetail({ translator: event.target.value })}
        placeholder="Name or credit"
      />
      {detail.originalsMissing && (
        <p className="menu-note">Original lyrics could not be loaded. You can still edit the saved lines.</p>
      )}
      {note && (
        <p className="menu-note" role="status">
          {note}
        </p>
      )}
      <SegmentedControl
        aria-label="Translation view"
        variant="tray"
        fullWidth
        value={view}
        onChange={(value) => onViewChange(value as SavedView)}
        options={[
          { value: "overlap", label: "Overlapping" },
          { value: "side", label: "Side by side" },
        ]}
      />
      <div className={`saved-pairs${view === "side" ? " is-side" : ""}`}>
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="saved-pair">
            <label className="line-edit saved-orig-edit">
              <span className="sr-only">{`Original for line ${i + 1}`}</span>
              <textarea
                value={detail.originals[i] || ""}
                onChange={(e) => editOriginal(i, e.target.value)}
                dir="auto"
                autoComplete="off"
                spellCheck={false}
                rows={view === "side" ? 3 : 2}
              />
            </label>
            <label className="line-edit">
              <span className="sr-only">{`Translation for line ${i + 1}`}</span>
              <textarea
                value={detail.translations[i] || ""}
                onChange={(e) => editTranslation(i, e.target.value)}
                dir="auto"
                autoComplete="off"
                spellCheck={false}
                rows={view === "side" ? 3 : 2}
              />
            </label>
          </div>
        ))}
      </div>
      <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
        Delete translation
      </Button>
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

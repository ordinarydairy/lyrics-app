import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { readGeminiKey } from "../translate";
import { AlbumDialog } from "./AlbumDialog";
import { AddSongDialog, ExportDialog, GeminiDialog, MoveDialog, pathIds, SourceDialog } from "./Dialogs";
import { newId, type Folder, type SongDoc } from "./doc";
import { readDropped, readPicked } from "./files";
import { findSong } from "./find";
import { addLrcTranslation, ensurePath, pathOf, readFiles, type Imported, type InFile } from "./formats";
import { LibraryPanel, type Item } from "./Library";
import { Logo, NightScene } from "./Night";
import { arrange, cleanTags, sortFolders, sortSongs, SORTS, type Anchor, type Sort } from "./order";
import { Player } from "./Player";
import { Sheet } from "./Sheet";
import { handlineSongs, loadLibrary, onOtherTab, saveChange, type Change, type Library } from "./store";
import { TagDialog } from "./Tags";
import type { NowPlaying } from "../types";
import { asIs, Toast, type ToastState } from "./ui";

const OPEN = "gringoire.open";
const SORT = "gringoire.sort";
type History = { past: SongDoc[]; future: SongDoc[]; tag: string; when: number };

type Modal =
  | { kind: "add"; folder: string | null; start?: NowPlaying }
  | { kind: "album"; folder: string | null }
  | { kind: "tags"; items: Item[] }
  | { kind: "source" }
  | { kind: "gemini" }
  | { kind: "move"; items: Item[] }
  | { kind: "export"; songs: Imported[]; name: string };

export function App() {
  const [library, setLibrary] = useState<Library | null>(null);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(() => localStorage.getItem(OPEN));
  const [modal, setModal] = useState<Modal | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [saved, setSaved] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [sort, setSort] = useState<Sort>(() => {
    const kept = localStorage.getItem(SORT);
    return kept && kept in SORTS ? (kept as Sort) : "mine";
  });
  const [, refresh] = useState(0);

  // The refs hold the newest state, so an edit never builds on a stale copy.
  const lib = useRef<Library>({ songs: [], folders: [] });
  const openRef = useRef(openId);
  const histories = useRef(new Map<string, History>());
  const unsaved = useRef(new Set<string>());
  const timer = useRef(0);
  const undoRef = useRef<() => void>(() => {});

  const notify = useCallback((text: string, action?: { label: string; run: () => void }) => {
    setToast({ id: Date.now() + Math.random(), text, action });
  }, []);

  const show = (next: Library) => {
    lib.current = next;
    setLibrary(next);
  };

  const store = (change: Change) =>
    saveChange(change).catch(() => {
      notify("This browser could not save your changes. Export your songs so you do not lose them.");
      throw new Error("save failed");
    });

  const merge = (change: Change) => {
    const { songs, folders } = lib.current;
    const upsert = <T extends { id: string }>(list: T[], put: T[] = [], drop: string[] = []) => {
      const next = new Map(list.map((item) => [item.id, item]));
      put.forEach((item) => next.set(item.id, item));
      drop.forEach((id) => next.delete(id));
      return [...next.values()];
    };
    show({
      songs: upsert(songs, change.put, change.drop),
      folders: upsert(folders, change.putFolders, change.dropFolders),
    });
  };
  const apply = (change: Change) => {
    merge(change);
    void store(change).catch(() => {});
  };

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const put = lib.current.songs.filter((song) => unsaved.current.has(song.id));
    unsaved.current.clear();
    if (!put.length) return;
    store({ put }).then(
      () => setSaved(!unsaved.current.size),
      () => put.forEach((song) => unsaved.current.add(song.id)),
    );
  }, []);

  useEffect(() => {
    loadLibrary().then(show, () => setFailed(true));
    const stop = onOtherTab((change) => merge(change));
    const hide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", flush);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", flush);
    };
  }, []);

  const current = useCallback(() => lib.current.songs.find((song) => song.id === openRef.current), []);

  function putLive(doc: SongDoc) {
    merge({ put: [doc] });
    unsaved.current.add(doc.id);
    setSaved(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 500);
  }

  function historyOf(id: string) {
    if (!histories.current.has(id)) histories.current.set(id, { past: [], future: [], tag: "", when: 0 });
    return histories.current.get(id)!;
  }

  const edit = useCallback((change: (doc: SongDoc) => SongDoc, tag = "") => {
    const doc = current();
    if (!doc) return;
    const next = change(doc);
    if (next === doc) return;
    const history = historyOf(doc.id);
    const now = Date.now();
    // A pause, a new line, or a different box starts a new undo step.
    const joins = tag && tag === history.tag && now - history.when < 900 && next.rows.length === doc.rows.length;
    if (!joins) history.past = [...history.past.slice(-299), doc];
    history.future = [];
    history.tag = tag;
    history.when = now;
    // An Undo button belongs to the edit it was shown for, not to whatever comes after it.
    setToast((shown) => (shown?.action?.run === undoRef.current ? null : shown));
    putLive({ ...next, updated: now });
  }, []);

  const travel = useCallback((from: "past" | "future", to: "past" | "future") => {
    const doc = current();
    if (!doc) return;
    const history = historyOf(doc.id);
    const target = history[from].at(-1);
    if (!target) return;
    history[from] = history[from].slice(0, -1);
    history[to] = [...history[to], doc];
    history.tag = "";
    // Folders, order and tags are not text edits, so undo leaves them alone.
    putLive({ ...target, folder: doc.folder, order: doc.order, tags: doc.tags, updated: Date.now() });
    refresh((n) => n + 1);
  }, []);
  const undo = useCallback(() => travel("past", "future"), []);
  const redo = useCallback(() => travel("future", "past"), []);
  undoRef.current = undo;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (target.closest("input, textarea, dialog, [contenteditable=true]")) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function openSong(id: string | null) {
    flush();
    openRef.current = id;
    setOpenId(id);
    setDrawer(false);
    if (id) localStorage.setItem(OPEN, id);
    else localStorage.removeItem(OPEN);
  }

  function addSongs(songs: Imported[], root: string | null): SongDoc[] {
    let { folders } = lib.current;
    const before = new Set(folders.map((folder) => folder.id));
    const put = songs.map(({ doc, path }) => {
      const spot = ensurePath(folders, root, path);
      folders = spot.folders;
      return { ...doc, folder: spot.id };
    });
    apply({ put, putFolders: folders.filter((folder) => !before.has(folder.id)) });
    void navigator.storage?.persist?.();
    return put;
  }

  function importFiles(files: InFile[]) {
    const { songs, loose, problems } = readFiles(files);
    const messages: string[] = [];
    if (songs.length) {
      const added = addSongs(songs, null);
      openSong(added[0].id);
      messages.push(added.length === 1 ? `Imported ${added[0].title ? asIs(added[0].title) : "1 song"}.` : `Imported ${added.length} songs.`);
    }
    const doc = current();
    for (const file of loose) {
      if (songs.length || !doc) {
        messages.push(`${file.name} is only a translation. Import it together with its .lrc, or open its song first.`);
        continue;
      }
      try {
        const next = addLrcTranslation(doc, file.text);
        edit((d) => addLrcTranslation(d, file.text));
        messages.push(`Added ${file.name} to ${doc.title ? asIs(doc.title) : "this song"}${next.rows.length > doc.rows.length ? ". Lines with no matching time are at the bottom" : ""}.`);
      } catch (err) {
        problems.push(`${file.name}: ${err instanceof Error ? err.message : "This file could not be read."}`);
      }
    }
    if (problems.length > 3) problems.splice(2, problems.length, `${problems.length - 2} more files could not be read.`);
    const text = [...messages, ...problems].join(" ");
    notify(text || "There are no lyric files here. Gringoire opens .json, .lrc, .tr.lrc and .ttml files.");
  }

  useEffect(() => {
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files");
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(true);
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setDropping(false);
    };
    const drop = (event: DragEvent) => {
      setDropping(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      readDropped(event.dataTransfer!).then(importFiles, () => notify("Those files could not be read."));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  /** Every folder and song inside the given items. */
  function contents(items: Item[]) {
    const { songs, folders } = lib.current;
    const roots = new Set(items.filter((item) => item.kind === "folder").map((item) => item.id));
    const ids = new Set(items.filter((item) => item.kind === "song").map((item) => item.id));
    const inside = (folder: string | null) => pathIds(folders, folder).some((id) => roots.has(id));
    return {
      songs: songs.filter((song) => ids.has(song.id) || inside(song.folder)),
      folders: folders.filter((folder) => inside(folder.id)),
    };
  }

  function remove(items: Item[]) {
    const gone = contents(items);
    if (gone.songs.some((song) => song.id === openRef.current)) openSong(null);
    apply({ drop: gone.songs.map((song) => song.id), dropFolders: gone.folders.map((folder) => folder.id) });
    const { songs, folders } = gone;
    const what =
      songs.length === 1 && !folders.length
        ? songs[0].title ? asIs(songs[0].title) : "the song"
        : folders.length === 1 && !songs.length
          ? folders[0].name
          : `${songs.length} ${songs.length === 1 ? "song" : "songs"}`;
    notify(`Deleted ${what}.`, { label: "Undo", run: () => apply({ put: songs, putFolders: folders }) });
  }

  function move(items: Item[], target: string | null) {
    const { songs, folders } = lib.current;
    const up = pathIds(folders, target);
    const ids = new Set(items.map((item) => item.id));
    // A folder cannot go inside itself.
    const put = songs.filter((song) => ids.has(song.id) && song.folder !== target).map((song) => ({ ...song, folder: target, order: undefined }));
    const putFolders = folders
      .filter((folder) => ids.has(folder.id) && !up.includes(folder.id) && folder.parent !== target)
      .map((folder) => ({ ...folder, parent: target, order: undefined }));
    if (put.length || putFolders.length) apply({ put, putFolders });
  }

  function changeSort(next: Sort) {
    setSort(next);
    localStorage.setItem(SORT, next);
  }

  /** Dropping a row between others fixes the order as it was on screen, then switches to it. */
  function arrangeItems(items: Item[], target: string | null, anchor: Anchor) {
    const { songs, folders } = lib.current;
    const up = pathIds(folders, target);
    const pick = <T extends { id: string }>(list: T[], kind: Item["kind"]) =>
      items.filter((item) => item.kind === kind).flatMap((item) => list.find((entry) => entry.id === item.id) ?? []);
    const movedSongs = pick(songs, "song").map((song) => ({ ...song, folder: target }));
    const movedFolders = pick(folders, "folder").filter((folder) => !up.includes(folder.id)).map((folder) => ({ ...folder, parent: target }));
    const known = new Set(folders.map((folder) => folder.id));
    const here = (id: string | null) => (id && known.has(id) ? id : null) === target;
    const keep = anchor || sort === "mine";
    if (!keep) {
      move(items, target);
      return;
    }
    apply({
      put: movedSongs.length ? arrange(sortSongs(songs.filter((song) => here(song.folder)), sort), movedSongs, anchor) : [],
      putFolders: movedFolders.length ? arrange(sortFolders(folders.filter((folder) => here(folder.parent)), sort), movedFolders, anchor) : [],
    });
    if (sort !== "mine") {
      changeSort("mine");
      notify("Songs are now in your own order.");
    }
  }

  function retag(songs: SongDoc[], change: (tags: string[]) => string[]) {
    apply({ put: songs.map((song) => ({ ...song, tags: cleanTags(change(song.tags)) })) });
  }

  function renameTag(from: string, to: string | null) {
    const songs = lib.current.songs.filter((song) => song.tags.includes(from));
    const [name] = to === null ? [] : cleanTags([to.replace(/,/g, " ")]);
    if (to !== null && !name) return;
    retag(songs, (tags) => tags.flatMap((tag) => (tag !== from ? [tag] : name ? [name] : [])));
    if (to !== null) return;
    const ids = new Set(songs.map((song) => song.id));
    notify(`Deleted the tag ${from}.`, {
      label: "Undo",
      run: () => retag(lib.current.songs.filter((song) => ids.has(song.id)), (tags) => [...tags, from]),
    });
  }

  function openPlaying(now: NowPlaying) {
    const song = findSong(lib.current.songs, now);
    if (song) openSong(song.id);
    else setModal({ kind: "add", folder: null, start: now });
  }

  function rename(item: Item, name: string) {
    const { songs, folders } = lib.current;
    if (item.kind === "folder") {
      apply({ putFolders: folders.filter((folder) => folder.id === item.id).map((folder) => ({ ...folder, name })) });
    } else if (item.id === openRef.current) edit((doc) => ({ ...doc, title: name }));
    else apply({ put: songs.filter((song) => song.id === item.id).map((song) => ({ ...song, title: name, updated: Date.now() })) });
  }

  function exportItems(items: Item[]) {
    const { folders } = lib.current;
    const { songs } = contents(items);
    if (!songs.length) {
      notify("There are no songs in this folder to export.");
      return;
    }
    const only = items.length === 1 ? items[0] : null;
    const folder = only?.kind === "folder" ? folders.find((item) => item.id === only.id) : null;
    // Paths start at what was exported, not at the top of the library.
    const cut = folder ? pathOf(folders, folder.parent).length : 0;
    setModal({
      kind: "export",
      songs: songs.map((doc) => ({ doc, path: songs.length === 1 && !folder ? [] : pathOf(folders, doc.folder).slice(cut) })),
      name: folder?.name || (songs.length === 1 ? songs[0].title : "") || "Gringoire songs",
    });
  }

  function fromHandline() {
    const have = new Set(lib.current.songs.map((song) => `${song.source}.${song.source_id}`));
    const fresh = handlineSongs().filter((song) => !have.has(`${song.source}.${song.source_id}`));
    if (!fresh.length) {
      notify("Every song saved in Handline is already here.");
      return;
    }
    const added = addSongs(fresh.map((doc) => ({ doc, path: ["From Handline"] })), null);
    openSong(added[0].id);
    notify(added.length === 1 ? "Copied 1 song from Handline." : `Copied ${added.length} songs from Handline.`);
  }

  const handlineCount = useMemo(() => handlineSongs().length, [library]);
  const tags = useMemo(
    () => [...new Set(library?.songs.flatMap((song) => song.tags) ?? [])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    [library],
  );
  const doc = library?.songs.find((song) => song.id === openId);
  const history = doc && histories.current.get(doc.id);

  useEffect(() => {
    document.title = doc ? `${doc.title || "untitled song"} - gringoire` : "gringoire";
  }, [doc?.title, !doc]);

  if (failed) {
    return (
      <div className="blank">
        <h2>Songs cannot be saved in this window</h2>
        <p>This browser is blocking storage for the site. Leave private browsing or allow site data, then reload.</p>
      </div>
    );
  }
  if (!library) return null;

  return (
    <div className="app" data-drawer={drawer || undefined}>
      <button type="button" className="scrim" aria-label="Close songs" tabIndex={drawer ? 0 : -1} onClick={() => setDrawer(false)} />
      <LibraryPanel
        songs={library.songs}
        folders={library.folders}
        openId={openId}
        sort={sort}
        tags={tags}
        player={<Player onOpenSong={openPlaying} />}
        onSort={changeSort}
        onArrange={arrangeItems}
        onTagDialog={(items) => setModal({ kind: "tags", items })}
        onRenameTag={renameTag}
        handlineCount={handlineCount}
        onOpen={openSong}
        onAdd={(folder) => setModal({ kind: "add", folder })}
        onAddAlbum={(folder) => setModal({ kind: "album", folder })}
        onNewFolder={(parent) => {
          const folder: Folder = { id: newId(), parent, name: "New folder" };
          apply({ putFolders: [folder] });
          return folder.id;
        }}
        onRename={rename}
        onMove={move}
        onMoveDialog={(items) => setModal({ kind: "move", items })}
        onDuplicate={(id) => {
          const song = lib.current.songs.find((item) => item.id === id);
          if (!song) return;
          const copy = { ...song, id: newId(), order: song.order === undefined ? undefined : song.order + 0.5, title: `${song.title || "Untitled song"} copy`, created: Date.now(), updated: Date.now() };
          apply({ put: [copy] });
          openSong(copy.id);
        }}
        onExport={exportItems}
        onDelete={remove}
        onImportFiles={(files) => void readPicked(Array.from(files)).then(importFiles)}
        onImportHandline={fromHandline}
        onGeminiKey={() => setModal({ kind: "gemini" })}
      />
      {doc ? (
        <Sheet
          key={doc.id}
          doc={doc}
          saved={saved}
          hasGeminiKey={Boolean(readGeminiKey())}
          canUndo={Boolean(history?.past.length)}
          canRedo={Boolean(history?.future.length)}
          edit={edit}
          current={current}
          onUndo={undo}
          onRedo={redo}
          knownTags={tags}
          onTags={(next) => retag(lib.current.songs.filter((song) => song.id === doc.id), () => next)}
          onSource={() => setModal({ kind: "source" })}
          onExport={() => exportItems([{ kind: "song", id: doc.id }])}
          onSidebar={() => setDrawer(true)}
          onGeminiKey={() => setModal({ kind: "gemini" })}
          notify={notify}
        />
      ) : (
        <main className="blank">
          <NightScene />
          <Logo />
          <h2>{library.songs.length ? "Choose a song to edit" : "Put a song and its translation side by side"}</h2>
          <p>Fetch lyrics with word timing, or drop .json, .lrc, .tr.lrc and .ttml files anywhere in this window.</p>
          <div className="blank-actions">
            <Button onClick={() => setModal({ kind: "add", folder: null })}>Add song</Button>
            <Button variant="secondary" onClick={() => setModal({ kind: "album", folder: null })}>
              Add album
            </Button>
            <span className="blank-songs">
              <Button variant="secondary" onClick={() => setDrawer(true)}>
                Show songs
              </Button>
            </span>
          </div>
        </main>
      )}

      {modal?.kind === "add" && (
        <AddSongDialog
          open
          start={modal.start}
          onClose={() => setModal(null)}
          onAdd={(song) => {
            const [added] = addSongs([{ doc: song, path: [] }], modal.folder);
            openSong(added.id);
            setModal(null);
          }}
        />
      )}
      {modal?.kind === "album" && (
        <AlbumDialog
          songs={library.songs}
          onAdd={(song, folder) => addSongs([{ doc: song, path: folder ? [folder] : [] }], modal.folder)[0]}
          onClose={() => setModal(null)}
          onDone={(added, album) => {
            setModal(null);
            openSong(added[0].id);
            notify(`Added ${added.length} ${added.length === 1 ? "song" : "songs"} from ${asIs(album)}.`);
          }}
        />
      )}
      {modal?.kind === "source" && doc && (
        <SourceDialog
          open
          doc={doc}
          onClose={() => setModal(null)}
          onApply={(change, message) => {
            edit(change);
            notify(message, { label: "Undo", run: undo });
          }}
        />
      )}
      {modal?.kind === "export" && <ExportDialog songs={modal.songs} name={modal.name} onClose={() => setModal(null)} />}
      {modal?.kind === "tags" && (
        <TagDialog
          songs={contents(modal.items).songs}
          known={tags}
          onClose={() => setModal(null)}
          onApply={(add, remove) => {
            retag(contents(modal.items).songs, (have) => [...have.filter((tag) => !remove.includes(tag)), ...add]);
            setModal(null);
          }}
        />
      )}
      {modal?.kind === "gemini" && <GeminiDialog onClose={() => setModal(null)} />}
      {modal?.kind === "move" && (
        <MoveDialog
          folders={library.folders}
          blocked={new Set(modal.items.filter((item) => item.kind === "folder").map((item) => item.id))}
          count={modal.items.length}
          onClose={() => setModal(null)}
          onMove={(target) => {
            move(modal.items, target);
            setModal(null);
          }}
        />
      )}
      {dropping && <div className="drop-hint">Drop to import</div>}
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}

import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { IconButton } from "../components/ui/icon-button";
import { isBlank, timingOf, translatedInto, type Timing, type Folder, type SongDoc } from "./doc";
import { Logo } from "./Night";
import { SORTS, sortFolders, sortSongs, type Anchor, type Sort } from "./order";
import { Icon, keys, langName, useMenu, type MenuItem } from "./ui";

export type Item = { kind: "song" | "folder"; id: string };
type Node = Item & { name: string; detail: string; tags: string[]; has?: { timing: Timing; langs: string[] }; depth: number; parent: string | null };

type Props = {
  songs: SongDoc[];
  folders: Folder[];
  openId: string | null;
  sort: Sort;
  tags: string[];
  player: ReactNode;
  onSort: (sort: Sort) => void;
  /** Places items beside another one, in the order shown. */
  onArrange: (items: Item[], folder: string | null, anchor: Anchor) => void;
  onTagDialog: (items: Item[]) => void;
  onRenameTag: (from: string, to: string | null) => void;
  handlineCount: number;
  onOpen: (id: string) => void;
  onAdd: (folder: string | null) => void;
  onAddAlbum: (folder: string | null) => void;
  onNewFolder: (parent: string | null) => string;
  onRename: (item: Item, name: string) => void;
  onMove: (items: Item[], folder: string | null) => void;
  onMoveDialog: (items: Item[]) => void;
  onDuplicate: (id: string) => void;
  onExport: (items: Item[]) => void;
  onDelete: (items: Item[]) => void;
  onImportFiles: (files: FileList) => void;
  onImportHandline: () => void;
  onGeminiKey: () => void;
};

const DRAG = "application/x-gringoire";
const CLOSED = "gringoire.closedFolders";
const TIMING = {
  word: { name: "word timing", d: "M2.5 5h.01M5.5 5h2.2M10.4 5h3.1M2.5 11h.01M5.5 11h3.6M11.8 11h1.7" },
  line: { name: "line timing", d: "M2.5 5h.01M5.5 5h8M2.5 11h.01M5.5 11h8" },
  none: { name: "no timing", d: "M2.5 5h11M2.5 11h11" },
};

/** What a song has: how it is timed, then a short code for each translation. */
function Has({ timing, langs }: { timing: Timing; langs: string[] }) {
  const { name, d } = TIMING[timing];
  const label = `${name}, ${langs.length ? `translated into ${langs.map(langName).join(", ")}` : "no translation"}`.toLowerCase();
  return (
    <span className="has" role="img" aria-label={label} title={label}>
      <svg data-timing={timing} viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d={d} />
      </svg>
      {langs.slice(0, 3).map((lang) => (
        <span key={lang} className="has-lang">
          {lang === "und" ? "?" : lang.split("-")[0]}
        </span>
      ))}
      {langs.length > 3 && <span>{`+${langs.length - 3}`}</span>}
    </span>
  );
}

type Drop = { id: string; zone: "before" | "after" | "into" } | null;

export function LibraryPanel(props: Props) {
  const { songs, folders, openId, sort } = props;
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(CLOSED) || "[]") as string[];
    } catch {
      return [];
    }
  });
  const [picked, setPicked] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [over, setOver] = useState<Drop>(null);
  const [wanted, setWanted] = useState<string[]>([]);
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const dragging = useRef<Item[]>([]);
  const anchor = useRef<string | null>(null);
  const tree = useRef<HTMLDivElement | null>(null);
  const files = useRef<HTMLInputElement | null>(null);
  const folderFiles = useRef<HTMLInputElement | null>(null);
  const { menu, open } = useMenu();

  function setFolderClosed(id: string, shut: boolean) {
    setClosed((prev) => {
      const next = shut ? [...prev, id] : prev.filter((item) => item !== id);
      localStorage.setItem(CLOSED, JSON.stringify(next));
      return next;
    });
  }

  const tagFilter = wanted.filter((tag) => props.tags.includes(tag));
  const filtering = Boolean(query.trim() || tagFilter.length);
  const nodes = useMemo(() => {
    const songNode = (song: SongDoc, depth: number): Node => ({
      kind: "song",
      id: song.id,
      name: song.title || "Untitled song",
      detail: song.artist,
      tags: song.tags,
      // A song without lyrics has nothing to time or translate.
      has: song.columns[0].lines.every(isBlank) ? undefined : { timing: timingOf(song), langs: translatedInto(song) },
      depth,
      parent: song.folder,
    });
    const words = query.trim().toLowerCase();
    if (words || tagFilter.length) {
      const found = songs.filter(
        (song) =>
          tagFilter.every((tag) => song.tags.includes(tag)) &&
          `${song.title} ${song.artist} ${song.album} ${song.tags.join(" ")}`.toLowerCase().includes(words),
      );
      return sortSongs(found, sort).map((song) => songNode(song, 0));
    }
    const known = new Set(folders.map((folder) => folder.id));
    const home = (id: string | null) => (id && known.has(id) ? id : null);
    const out: Node[] = [];
    const walk = (parent: string | null, depth: number) => {
      for (const folder of sortFolders(folders.filter((item) => home(item.parent) === parent), sort)) {
        out.push({ kind: "folder", id: folder.id, name: folder.name, detail: "", tags: [], depth, parent });
        if (!closed.includes(folder.id)) walk(folder.id, depth + 1);
      }
      out.push(...sortSongs(songs.filter((song) => home(song.folder) === parent), sort).map((song) => songNode(song, depth)));
    };
    walk(null, 0);
    return out;
  }, [songs, folders, closed, query, sort, tagFilter.join()]);

  const chosen = (node: Node): Item[] => {
    const group = picked.includes(node.id) ? nodes.filter((item) => picked.includes(item.id)) : [node];
    return group.map(({ kind, id }) => ({ kind, id }));
  };

  function press(node: Node, event: MouseEvent) {
    if (event.metaKey || event.ctrlKey) {
      setPicked((prev) => (prev.includes(node.id) ? prev.filter((id) => id !== node.id) : [...prev, node.id]));
      anchor.current = node.id;
      return;
    }
    if (event.shiftKey && anchor.current) {
      const a = nodes.findIndex((item) => item.id === anchor.current);
      const b = nodes.findIndex((item) => item.id === node.id);
      if (a >= 0) setPicked(nodes.slice(Math.min(a, b), Math.max(a, b) + 1).map((item) => item.id));
      return;
    }
    anchor.current = node.id;
    setPicked([node.id]);
    if (node.kind === "song") props.onOpen(node.id);
    else setFolderClosed(node.id, !closed.includes(node.id));
  }

  function finishRename(node: Node, name: string) {
    if (renaming !== node.id) return;
    setRenaming(null);
    if (name.trim() && name.trim() !== node.name) props.onRename(node, name.trim());
  }

  /** The rows of the same kind in the same folder, which are the ones a row can trade places with. */
  const peers = (node: Node) => nodes.filter((item) => item.kind === node.kind && item.parent === node.parent);

  function step(node: Node, delta: 1 | -1) {
    const list = peers(node);
    const next = list[list.indexOf(node) + delta];
    if (next && !filtering) props.onArrange([{ kind: node.kind, id: node.id }], node.parent, { id: next.id, after: delta > 0 });
  }

  function startFolder(parent: string | null) {
    setWanted([]);
    if (parent && closed.includes(parent)) setFolderClosed(parent, false);
    setQuery("");
    setRenaming(props.onNewFolder(parent));
  }

  function actions(node: Node): MenuItem[] {
    const items = chosen(node);
    const many = items.length > 1;
    const count = many ? ` ${items.length} items` : "";
    const list: MenuItem[] = [];
    if (!many && node.kind === "folder") {
      list.push(
        { label: "Add song here", onSelect: () => props.onAdd(node.id) },
        { label: "Add album here", onSelect: () => props.onAddAlbum(node.id) },
        { label: "New folder inside", onSelect: () => startFolder(node.id) },
      );
    }
    if (!many) list.push({ label: "Rename", divider: node.kind === "folder", onSelect: () => setRenaming(node.id) });
    if (!many && node.kind === "song") list.push({ label: "Duplicate", onSelect: () => props.onDuplicate(node.id) });
    if (items.some((item) => item.kind === "song")) list.push({ label: `Tag${count}`, onSelect: () => props.onTagDialog(items) });
    if (!many && !filtering) {
      const list2 = peers(node);
      const at = list2.indexOf(node);
      list.push(
        { label: "Move up", hint: keys("Alt+Up"), divider: true, disabled: at <= 0, onSelect: () => step(node, -1) },
        { label: "Move down", hint: keys("Alt+Down"), disabled: at >= list2.length - 1, onSelect: () => step(node, 1) },
      );
    }
    list.push(
      { label: `Move${count} to folder`, onSelect: () => props.onMoveDialog(items) },
      { label: `Export${count}`, onSelect: () => props.onExport(items) },
      { label: `Delete${count}`, danger: true, divider: true, onSelect: () => props.onDelete(items) },
    );
    return list;
  }

  function onKey(node: Node, event: KeyboardEvent) {
    const go = (to: number) => {
      const next = nodes[to];
      if (next) tree.current?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.focus();
    };
    const at = nodes.indexOf(node);
    const shut = closed.includes(node.id);
    if (event.altKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) step(node, event.key === "ArrowDown" ? 1 : -1);
    else if (event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowUp") go(at - 1);
    else if (event.key === "ArrowRight" && node.kind === "folder") {
      if (shut) setFolderClosed(node.id, false);
      else go(at + 1);
    } else if (event.key === "ArrowLeft") {
      if (node.kind === "folder" && !shut) setFolderClosed(node.id, true);
      else go(nodes.findIndex((item) => item.id === node.parent));
    } else if (event.key === "F2") setRenaming(node.id);
    else if (event.key === "Delete" || (event.key === "Backspace" && event.metaKey)) props.onDelete(chosen(node));
    else return;
    event.preventDefault();
  }

  function zoneOf(node: Node, event: DragEvent): NonNullable<Drop>["zone"] {
    const box = event.currentTarget.getBoundingClientRect();
    const y = (event.clientY - box.top) / box.height;
    const folders = dragging.current.some((item) => item.kind === "folder");
    if (node.kind === "folder" && !(folders && (y < 0.25 || y > 0.75))) return "into";
    return y < 0.5 ? "before" : "after";
  }

  /** `node` is null for the empty space under the list, which means the top level. */
  const dropOn = (node: Node | null) => ({
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(DRAG)) return;
      event.preventDefault();
      event.stopPropagation();
      const next: Drop = node ? { id: node.id, zone: zoneOf(node, event) } : { id: "root", zone: "into" };
      if (filtering && next.zone !== "into") next.zone = "into";
      setOver((prev) => (prev?.id === next.id && prev.zone === next.zone ? prev : next));
    },
    onDrop: (event: DragEvent) => {
      const items = dragging.current;
      if (!items.length || !event.dataTransfer.types.includes(DRAG)) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(null);
      dragging.current = [];
      const zone = node ? zoneOf(node, event) : "into";
      if (filtering) {
        if (node?.kind === "folder") props.onMove(items, node.id);
      } else if (!node) props.onArrange(items, null, null);
      else if (zone === "into") props.onMove(items, node.id);
      else props.onArrange(items, node.parent, { id: node.id, after: zone === "after" });
    },
  });

  const sortMenu: MenuItem[] = (Object.keys(SORTS) as Sort[]).map((key) => ({
    label: SORTS[key],
    checked: key === sort,
    onSelect: () => props.onSort(key),
  }));

  const importMenu: MenuItem[] = [
    { label: "Choose files", onSelect: () => files.current?.click() },
    { label: "Choose a folder", onSelect: () => folderFiles.current?.click() },
    {
      label: props.handlineCount === 1 ? "Copy 1 song from Handline" : `Copy ${props.handlineCount} songs from Handline`,
      disabled: !props.handlineCount,
      divider: true,
      onSelect: props.onImportHandline,
    },
  ];
  const picker = (input: HTMLInputElement) => {
    if (input.files?.length) props.onImportFiles(input.files);
    input.value = "";
  };

  return (
    <nav className="library" aria-label="Songs">
      <div className="library-top">
        <Logo />
        <IconButton label="new folder" icon={<Icon name="addFolder" />} onClick={() => startFolder(null)} />
        <IconButton label="import" icon={<Icon name="import" />} aria-haspopup="menu" onClick={(event) => open(event.currentTarget, importMenu)} />
      </div>
      <div className="add-row">
        <Button variant="secondary" icon={<Icon name="plus" />} onClick={() => props.onAdd(null)}>
          Add song
        </Button>
        <Button variant="secondary" icon={<Icon name="plus" />} onClick={() => props.onAddAlbum(null)}>
          Add album
        </Button>
      </div>
      <div className="filter-row">
        <input
          className="field"
          type="search"
          placeholder="find a song"
          aria-label="find a song"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="button" className="sort" aria-haspopup="menu" title="sort songs" onClick={(event) => open(event.currentTarget, sortMenu)}>
          <span className="sr-only">Sorted by</span>
          {SORTS[sort]}
          <Icon name="down" />
        </button>
      </div>
      {props.tags.length > 0 && (
        <div className="tag-strip" role="group" aria-label="filter by tag">
          {props.tags.map((tag) =>
            renamingTag === tag ? (
              <input
                key={tag}
                className="tag-input"
                aria-label={`new name for ${tag}`}
                defaultValue={tag}
                autoFocus
                onBlur={() => setRenamingTag(null)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter") {
                    props.onRenameTag(tag, event.currentTarget.value);
                    setRenamingTag(null);
                  }
                  if (event.key === "Escape") setRenamingTag(null);
                }}
              />
            ) : (
              <button
                key={tag}
                type="button"
                className="tag"
                aria-pressed={tagFilter.includes(tag)}
                title="right-click to rename or delete"
                onClick={() => setWanted(tagFilter.includes(tag) ? tagFilter.filter((item) => item !== tag) : [...tagFilter, tag])}
                onContextMenu={(event) => {
                  event.preventDefault();
                  open(event.currentTarget, [
                    { label: "Rename tag", onSelect: () => setRenamingTag(tag) },
                    { label: "Delete tag", danger: true, onSelect: () => props.onRenameTag(tag, null) },
                  ]);
                }}
              >
                {tag}
              </button>
            ),
          )}
        </div>
      )}
      <div
        ref={tree}
        className="tree"
        role="tree"
        aria-label="Song folders"
        aria-multiselectable="true"
        data-over={over?.id === "root" || undefined}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Element | null)) setOver(null);
        }}
        onDragEnd={() => {
          setOver(null);
          dragging.current = [];
        }}
        {...dropOn(null)}
      >
        {nodes.map((node, i) => {
          const folder = node.kind === "folder";
          const shut = closed.includes(node.id);
          return (
            <div
              key={node.id}
              className="node"
              data-open={node.id === openId || undefined}
              data-picked={(picked.length > 1 && picked.includes(node.id)) || undefined}
              data-over={(over?.id === node.id && over.zone) || undefined}
              style={{ "--depth": node.depth } as React.CSSProperties}
              draggable={renaming !== node.id}
              onDragStart={(event) => {
                dragging.current = chosen(node);
                event.dataTransfer.setData(DRAG, "1");
                event.dataTransfer.effectAllowed = "move";
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                open({ x: event.clientX, y: event.clientY }, actions(node));
              }}
              {...dropOn(node)}
            >
              {renaming === node.id ? (
                <input
                  className="rename"
                  aria-label="New name"
                  defaultValue={folder ? node.name : node.name === "Untitled song" ? "" : node.name}
                  autoFocus
                  onFocus={(event) => event.target.select()}
                  onBlur={(event) => finishRename(node, event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter") finishRename(node, event.currentTarget.value);
                    if (event.key === "Escape") setRenaming(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="node-main"
                  role="treeitem"
                  data-id={node.id}
                  aria-level={node.depth + 1}
                  aria-expanded={folder ? !shut : undefined}
                  aria-selected={picked.includes(node.id) || node.id === openId}
                  aria-current={node.id === openId || undefined}
                  tabIndex={node.id === openId || (i === 0 && !nodes.some((item) => item.id === openId)) ? 0 : -1}
                  onClick={(event) => press(node, event)}
                  onKeyDown={(event) => onKey(node, event)}
                >
                  {folder && (
                    <span className="twist" data-shut={shut || undefined}>
                      <Icon name="chevron" />
                    </span>
                  )}
                  <span className="node-text">
                    <span className="node-title">
                      <span className={node.kind === "song" && node.name !== "Untitled song" ? "node-name as-is" : "node-name"}>{node.name}</span>
                      {node.has && <Has {...node.has} />}
                    </span>
                    {(node.detail || node.tags.length > 0) && (
                      <span className="node-detail as-is">
                        {node.detail}
                        {node.tags.map((tag) => (
                          <span key={tag} className="node-tag">{`#${tag}`}</span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
              )}
              {renaming !== node.id && (
                <span className="node-more">
                  <IconButton
                    size="sm"
                    tabIndex={-1}
                    label={`actions for ${node.name}`}
                    icon={<Icon name="more" />}
                    aria-haspopup="menu"
                    onClick={(event) => open(event.currentTarget, actions(node))}
                  />
                </span>
              )}
            </div>
          );
        })}
        {!nodes.length && (
          <p className="note tree-note">{filtering ? "No songs match this filter." : "Songs you add or import are listed here."}</p>
        )}
      </div>
      <div className="library-foot">
        <button type="button" onClick={props.onGeminiKey}>
          Gemini key
        </button>
        <button
          type="button"
          disabled={!songs.length}
          onClick={() =>
            props.onExport([
              ...folders.filter((item) => !item.parent).map((item) => ({ kind: "folder" as const, id: item.id })),
              ...songs.filter((item) => !item.folder).map((item) => ({ kind: "song" as const, id: item.id })),
            ])
          }
        >
          Export all songs
        </button>
      </div>
      {props.player}
      <input ref={files} type="file" hidden multiple accept=".json,.lrc,.ttml,.xml" onChange={(event) => picker(event.target)} />
      <input ref={folderFiles} type="file" hidden multiple {...{ webkitdirectory: "" }} onChange={(event) => picker(event.target)} />
      {menu}
    </nav>
  );
}

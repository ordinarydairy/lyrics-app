import { progress, type Folder, type SongDoc } from "./doc";

export const SORTS = {
  mine: "my order",
  title: "title",
  artist: "artist",
  edited: "recently edited",
  added: "recently added",
  unfinished: "least finished",
} as const;
export type Sort = keyof typeof SORTS;

const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
// Songs that were never placed by hand go to the end, oldest first.
const place = (item: { order?: number }) => item.order ?? Number.MAX_SAFE_INTEGER;
const done = (song: SongDoc) => {
  const { done: lines, total } = progress(song);
  return total ? lines / total : 0;
};

const compare: Record<Sort, (a: SongDoc, b: SongDoc) => number> = {
  mine: (a, b) => place(a) - place(b) || a.created - b.created,
  title: (a, b) => text(a.title, b.title) || text(a.artist, b.artist),
  artist: (a, b) => text(a.artist, b.artist) || text(a.title, b.title),
  edited: (a, b) => b.updated - a.updated,
  added: (a, b) => b.created - a.created,
  unfinished: (a, b) => done(a) - done(b) || text(a.title, b.title),
};

export const sortSongs = (songs: SongDoc[], sort: Sort) => [...songs].sort(compare[sort]);
export const sortFolders = (folders: Folder[], sort: Sort) =>
  [...folders].sort((a, b) => (sort === "mine" ? place(a) - place(b) : 0) || text(a.name, b.name));

export type Anchor = { id: string; after: boolean } | null;

/** Puts `moving` beside the anchor, or at the end, and numbers the whole list so the order sticks. */
export function arrange<T extends { id: string; order?: number }>(shown: T[], moving: T[], anchor: Anchor): T[] {
  const ids = new Set(moving.map((item) => item.id));
  const rest = shown.filter((item) => !ids.has(item.id));
  const at = anchor ? rest.findIndex((item) => item.id === anchor.id) : -1;
  rest.splice(at < 0 ? rest.length : at + (anchor!.after ? 1 : 0), 0, ...moving);
  return rest.map((item, i) => ({ ...item, order: i }));
}

/** Tags are kept in lowercase, so "Draft" and "draft" are one tag. */
export function cleanTags(tags: string[]): string[] {
  const clean = tags.map((tag) => tag.replace(/^[#\s]+/, "").replace(/[\s,]+/g, " ").trim().toLowerCase().slice(0, 40));
  return [...new Set(clean.filter(Boolean))];
}

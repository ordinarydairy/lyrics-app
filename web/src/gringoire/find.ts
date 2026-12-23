import type { AlbumHit, AlbumPage, TrackHit } from "../types";
import type { SongDoc } from "./doc";

/** A title or artist without case, "(Live)", "- Remastered" and the like. */
export const plain = (value: string) => value.toLowerCase().replace(/\s*(?:[([（【]|\s-\s).*$/, "").replace(/\s+/g, " ").trim();

const sameArtist = (a: string, b: string) => !a || !b || a.includes(b) || b.includes(a);

/** The song in the library with this title and artist. */
export function findSong(songs: SongDoc[], wanted: { title: string; artist: string }) {
  const title = plain(wanted.title);
  const artist = plain(wanted.artist);
  return title ? songs.find((song) => plain(song.title) === title && sameArtist(plain(song.artist), artist)) : undefined;
}

const letters = (text: string) => text.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const albumKey = (album: AlbumHit) =>
  `${letters(album.title.replace(/\s-\s(single|ep)$/i, ""))}|${letters(album.artist.split(/\s*[/,&、]\s*/)[0])}`;

/** The albums that song results belong to. Each keeps a count of how many results pointed at it. */
export function albumsOf(hits: TrackHit[]): (AlbumHit & { votes: number })[] {
  const found = new Map<string, AlbumHit & { votes: number }>();
  for (const hit of hits) {
    if (!hit.album_id || hit.album_id === "0" || !hit.album.trim()) continue;
    const id = `${hit.source}.${hit.album_id}`;
    const known = found.get(id);
    if (known) {
      known.votes += 1;
      known.cover_url ??= hit.cover_url;
    } else {
      found.set(id, { id: hit.album_id, source: hit.source, title: hit.album, artist: hit.artist, cover_url: hit.cover_url, track_count: null, votes: 1 });
    }
  }
  return [...found.values()];
}

export const albumOfPage = (page: AlbumPage): (AlbumHit & { votes: number })[] =>
  page.complete && page.tracks.length
    ? [{ id: page.id, source: page.source, title: page.title, artist: page.artist, cover_url: page.cover_url, track_count: page.tracks.length, votes: 3 }]
    : [];

/** One entry for each album, closest to the search first. Albums that match less than half of the words are left out. */
export function rankAlbums(albums: (AlbumHit & { votes?: number })[], query: string): AlbumHit[] {
  const wanted = letters(query);
  const words = wanted.split(" ").filter(Boolean);
  const merged = new Map<string, { album: AlbumHit; votes: number }>();
  for (const { votes = 0, ...album } of albums) {
    const key = albumKey(album);
    const known = merged.get(key);
    if (known) {
      known.votes += votes;
      known.album = { ...known.album, cover_url: known.album.cover_url ?? album.cover_url, track_count: known.album.track_count ?? album.track_count };
    } else merged.set(key, { album, votes });
  }
  return [...merged.values()]
    .map(({ album, votes }) => {
      const title = letters(album.title);
      const text = `${title} ${letters(album.artist)}`;
      const hit = words.filter((word) => text.includes(word)).length / Math.max(1, words.length);
      return { album, hit, score: hit * 10 + (title && ` ${wanted} `.includes(` ${title} `) ? 5 : 0) + Math.min(votes, 4) };
    })
    .filter((item) => item.hit >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 24)
    .map((item) => item.album);
}

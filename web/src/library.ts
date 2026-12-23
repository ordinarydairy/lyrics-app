import type { Playlist, SavedAlbum, SavedArtist, TrackHit } from "./types";

const SAVED_SONGS = "handline.saved.songs";
const SAVED_ALBUMS = "handline.saved.albums";
const SAVED_ARTISTS = "handline.saved.artists";
const PLAYLISTS = "handline.playlists";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function songKey(hit: { source: string; id: string }) {
  return `${hit.source}:${hit.id}`;
}

export function albumKey(album: { source: string; id?: string | null; title: string; artist: string }) {
  return album.id ? `${album.source}:${album.id}` : `${album.source}:${album.title}|${album.artist}`;
}

export function artistKey(artist: { source: string; id?: string | null; name: string }) {
  return artist.id ? `${artist.source}:${artist.id}` : `${artist.source}:${artist.name}`;
}

export function loadSavedSongs(): TrackHit[] {
  return readJson(SAVED_SONGS, []);
}

export function loadSavedAlbums(): SavedAlbum[] {
  return readJson(SAVED_ALBUMS, []);
}

export function loadSavedArtists(): SavedArtist[] {
  return readJson(SAVED_ARTISTS, []);
}

export function loadPlaylists(): Playlist[] {
  return readJson(PLAYLISTS, []);
}

export function saveSavedSongs(rows: TrackHit[]) {
  writeJson(SAVED_SONGS, rows);
}

export function saveSavedAlbums(rows: SavedAlbum[]) {
  writeJson(SAVED_ALBUMS, rows);
}

export function saveSavedArtists(rows: SavedArtist[]) {
  writeJson(SAVED_ARTISTS, rows);
}

export function savePlaylists(rows: Playlist[]) {
  writeJson(PLAYLISTS, rows);
}

export function toggleSavedSong(rows: TrackHit[], hit: TrackHit): TrackHit[] {
  const key = songKey(hit);
  if (rows.some((row) => songKey(row) === key)) {
    return rows.filter((row) => songKey(row) !== key);
  }
  return [hit, ...rows];
}

export function toggleSavedAlbum(rows: SavedAlbum[], album: SavedAlbum): SavedAlbum[] {
  const key = albumKey(album);
  if (rows.some((row) => albumKey(row) === key)) {
    return rows.filter((row) => albumKey(row) !== key);
  }
  return [album, ...rows];
}

export function toggleSavedArtist(rows: SavedArtist[], artist: SavedArtist): SavedArtist[] {
  const key = artistKey(artist);
  if (rows.some((row) => artistKey(row) === key)) {
    return rows.filter((row) => artistKey(row) !== key);
  }
  return [artist, ...rows];
}

export function newPlaylistId() {
  return `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

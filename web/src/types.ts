export type LyricWord = {
  time_ms: number;
  duration_ms: number;
  text: string;
};

export type LyricLine = {
  time_ms: number | null;
  original: string;
  translation: string | null;
  words?: LyricWord[];
};

export type Song = {
  id: string;
  source: string;
  title: string;
  artist: string;
  album: string;
  duration_secs: number | null;
  cover_url: string | null;
  preview_url: string | null;
  translator: string | null;
  translation_language: string | null;
  translation_kind: string;
  synced: boolean;
  word_synced: boolean;
  lines: LyricLine[];
  sample: boolean;
  album_id?: string | null;
  artist_id?: string | null;
  /** The saved translation these lyrics come from, when there is one */
  saved_key?: string | null;
};

export type TrackHit = {
  id: string;
  source: string;
  title: string;
  artist: string;
  album: string;
  duration_secs: number | null;
  cover_url: string | null;
  preview_url: string | null;
  has_translation: boolean;
  album_id?: string | null;
  artist_id?: string | null;
};

export type AlbumHit = {
  id: string;
  source: string;
  title: string;
  artist: string;
  artist_id?: string | null;
  cover_url: string | null;
  track_count: number | null;
};

export type ArtistHit = {
  id: string;
  source: string;
  name: string;
  cover_url: string | null;
};

export type AlbumPage = {
  id: string;
  source: string;
  title: string;
  artist: string;
  artist_id?: string | null;
  cover_url: string | null;
  tracks: TrackHit[];
  complete: boolean;
  note: string | null;
};

export type ArtistPage = {
  id: string;
  source: string;
  name: string;
  cover_url: string | null;
  albums: AlbumHit[];
  songs: TrackHit[];
  complete: boolean;
  note: string | null;
};

export type SavedAlbum = {
  id: string;
  source: string;
  title: string;
  artist: string;
  artist_id?: string | null;
  cover_url: string | null;
};

export type SavedArtist = {
  id: string;
  source: string;
  name: string;
  cover_url: string | null;
};

export type Playlist = {
  id: string;
  name: string;
  songs: TrackHit[];
};

export type BrowseView =
  | {
      kind: "album";
      source: string;
      id: string;
      title: string;
      artist: string;
      artist_id?: string | null;
      cover_url?: string | null;
    }
  | {
      kind: "artist";
      source: string;
      id: string;
      name: string;
      cover_url?: string | null;
    }
  | { kind: "playlist"; id: string };

export type SampleSong = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration_secs: number;
  cover_url: string;
  preview_url: string;
  sample: boolean;
  source: string;
};

export type SourceTiming = {
  source: string;
  available: boolean;
  synced: boolean;
  word_synced: boolean;
};

export type NowPlaying = {
  available: boolean;
  running: boolean;
  playing: boolean;
  position_secs: number;
  duration_secs: number | null;
  title: string;
  artist: string;
  album: string;
  cover_url: string | null;
  track_id: string;
};

export type Tab = "now" | "search" | "library" | "settings" | "privacy" | "terms";
export type Lang = "en" | "zh" | "ja" | "ko";

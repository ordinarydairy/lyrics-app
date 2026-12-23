import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Dialog } from "../components/ui/dialog";
import { TextField } from "../components/ui/text-field";
import { coverProxy } from "../cover-theme";
import type { AlbumHit, AlbumPage, ArtistPage, NowPlaying, Song, TrackHit } from "../types";
import { songFromPayload } from "./align";
import { newSong, type SongDoc } from "./doc";
import { api, timingName } from "./Dialogs";
import { albumOfPage, albumsOf, findSong, plain, rankAlbums } from "./find";
import { asIs, clock, Sentence } from "./ui";

const AT_ONCE = 3;
type Progress = { state: "waiting" | "loading" | "added" | "missing" | "offline"; detail?: string };

function Cover({ url, size }: { url: string | null; size: number }) {
  const [broken, setBroken] = useState(false);
  return url && !broken ? (
    <img className="cover" src={coverProxy(url)} alt="" width={size} height={size} loading="lazy" onError={() => setBroken(true)} />
  ) : (
    <span className="cover" style={{ width: size, height: size }} aria-hidden="true" />
  );
}

export function AlbumDialog({
  songs,
  onAdd,
  onDone,
  onClose,
}: {
  songs: SongDoc[];
  /** Saves one song as soon as its lyrics arrive. `folder` is the album name, or null to use no folder. */
  onAdd: (song: SongDoc, folder: string | null) => SongDoc;
  onDone: (added: SongDoc[], album: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const [found, setFound] = useState<(AlbumHit & { votes?: number })[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [album, setAlbum] = useState<AlbumHit | null>(null);
  const [page, setPage] = useState<AlbumPage | "loading" | "failed">("loading");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [folder, setFolder] = useState(true);
  const [progress, setProgress] = useState<Record<number, Progress>>({});
  const [running, setRunning] = useState(false);
  const field = useRef<HTMLInputElement | null>(null);
  const searching = useRef<AbortController | null>(null);
  const opening = useRef<AbortController | null>(null);
  const adding = useRef<AbortController | null>(null);
  const added = useRef(new Map<number, SongDoc>());

  useEffect(
    () => () => {
      searching.current?.abort();
      opening.current?.abort();
      adding.current?.abort();
    },
    [],
  );

  async function search(text: string) {
    const q = text.trim();
    if (!q) return;
    searching.current?.abort();
    const { signal } = (searching.current = new AbortController());
    setAsked(q);
    setFound([]);
    setNote(null);
    setWaiting(3);
    let failed = 0;
    // Albums reach us three ways: from songs that match, by album name and by artist name. Each shows up when it is ready.
    const look = async (load: Promise<(AlbumHit & { votes?: number })[]>) => {
      try {
        const more = await load;
        if (!signal.aborted) setFound((prev) => [...prev, ...more]);
      } catch {
        failed += 1;
      }
      if (!signal.aborted) setWaiting((n) => n - 1);
    };
    await Promise.all([
      look(api<TrackHit[]>("/api/search", { q }, signal).then(albumsOf)),
      look(api<AlbumPage>("/api/album", { title: q }, signal).then(albumOfPage)),
      look(api<ArtistPage>("/api/artist", { name: q }, signal).then((artist) => artist.albums.map((item) => ({ ...item, artist: item.artist || artist.name })))),
    ]);
    if (!signal.aborted && failed === 3) setNote("Search did not work. Check that the Handline server is running, then search again.");
  }

  async function fromSpotify() {
    setNote(null);
    try {
      const now = await api<NowPlaying>("/api/now", {});
      if (!now.album) {
        setNote("Spotify is not playing an album on this Mac.");
        return;
      }
      const text = `${now.album.slice(0, plain(now.album).length)} ${now.artist}`;
      setQuery(text);
      void search(text);
    } catch {
      setNote("Handline could not read Spotify. Check that the Handline server is running.");
    }
  }

  async function open(next: AlbumHit) {
    opening.current?.abort();
    const { signal } = (opening.current = new AbortController());
    added.current = new Map();
    setAlbum(next);
    setPage("loading");
    setProgress({});
    try {
      const got = await api<AlbumPage>("/api/album", { source: next.source, id: next.id, title: next.title, artist: next.artist }, signal);
      if (signal.aborted) return;
      const tracks = got.tracks.filter((track) => track.title.trim());
      setPage({ ...got, tracks });
      setPicked(new Set(tracks.flatMap((track, i) => (findSong(songs, track) ? [] : [i]))));
    } catch {
      if (!signal.aborted) setPage("failed");
    }
  }

  function back() {
    opening.current?.abort();
    setAlbum(null);
  }

  const tracks = album && typeof page === "object" ? page.tracks : [];
  const name = (typeof page === "object" && page.title) || album?.title || "";

  async function addAll(empty: boolean) {
    const { signal } = (adding.current = new AbortController());
    const queue = [...picked].sort((a, b) => a - b);
    const base = Date.now();
    const mark = (i: number, next: Progress) => setProgress((prev) => ({ ...prev, [i]: next }));
    const save = (i: number, doc: SongDoc, detail: string) => {
      const track = tracks[i];
      // Sources spell names in their own way, so the album's own spelling is kept. `created` keeps the album's order.
      const song = onAdd(
        { ...doc, title: track.title, artist: track.artist || album!.artist, album: track.album || name, duration_secs: track.duration_secs ?? doc.duration_secs, created: base + i },
        folder ? name : null,
      );
      added.current.set(i, song);
      mark(i, { state: "added", detail });
      setPicked((prev) => new Set([...prev].filter((item) => item !== i)));
    };
    let left = 0;
    if (empty) queue.forEach((i) => save(i, newSong({}), "No lyrics"));
    else {
      setRunning(true);
      setProgress((prev) => ({ ...prev, ...Object.fromEntries(queue.map((i) => [i, { state: "waiting" }])) }));
      const work = async () => {
        for (let i = queue.shift(); i !== undefined && !signal.aborted; i = queue.shift()) {
          const track = tracks[i];
          mark(i, { state: "loading" });
          try {
            const song = await api<Song>("/api/lyrics", { title: track.title, artist: track.artist || album!.artist, duration: track.duration_secs }, signal);
            if (signal.aborted) return;
            if (!song.lines.length) throw new Error("no lyrics");
            save(i, songFromPayload(song), `${timingName(song)}${song.lines.some((line) => line.translation) ? ", translated" : ""}`);
          } catch (err) {
            if (signal.aborted) return;
            left += 1;
            mark(i, { state: err instanceof TypeError ? "offline" : "missing" });
          }
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, work));
      if (signal.aborted) return;
      setRunning(false);
    }
    if (!left) finish();
  }

  function finish() {
    const list = [...added.current].sort(([a], [b]) => a - b).map(([, song]) => song);
    if (list.length) onDone(list, name);
    else onClose();
  }

  function stop() {
    adding.current?.abort();
    setRunning(false);
    setProgress((prev) => Object.fromEntries(Object.entries(prev).filter(([, item]) => item.state !== "waiting" && item.state !== "loading")));
  }

  // Closing keeps every song that has already arrived.
  function close() {
    adding.current?.abort();
    finish();
  }

  const albums = rankAlbums(found, asked);
  const count = picked.size;
  const unadded = tracks.filter((_, i) => progress[i]?.state !== "added").length;
  const failures = [...picked].filter((i) => progress[i]?.state === "missing" || progress[i]?.state === "offline").length;
  const retry = !running && failures > 0 && failures === count;
  const total = Object.keys(progress).length;
  const done = Object.values(progress).filter((item) => item.state !== "waiting" && item.state !== "loading").length;
  const songsWord = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

  return (
    <Dialog
      open
      onOpenChange={(on) => !on && close()}
      closeOnBackdrop={!running}
      title={album ? <Sentence text={asIs(name)} /> : "Add album"}
      size="md"
      initialFocus={field}
      footer={
        album && (
          <>
            {running ? (
              <>
                <span className="note foot-note" role="status">{`Finding lyrics, ${done} of ${total} done`}</span>
                <Button variant="secondary" onClick={stop}>
                  Stop
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={total ? finish : back}>
                  {total ? "Done" : "Back"}
                </Button>
                {retry && (
                  <Button variant="secondary" onClick={() => void addAll(true)}>
                    Add without lyrics
                  </Button>
                )}
                <Button disabled={!count} onClick={() => void addAll(false)}>
                  {retry ? "Try again" : count ? `Add ${songsWord(count)}` : "Add songs"}
                </Button>
              </>
            )}
          </>
        )
      }
    >
      {!album ? (
        <>
          <form
            className="search"
            onSubmit={(event) => {
              event.preventDefault();
              void search(query);
            }}
          >
            <TextField ref={field} aria-label="Album name and artist" placeholder="album name and artist" value={query} onChange={(event) => setQuery(event.target.value)} />
            <Button type="submit" variant="secondary" loading={waiting > 0} disabled={!query.trim()}>
              Search
            </Button>
          </form>
          <button type="button" className="text-button" onClick={() => void fromSpotify()}>
            Use the album playing in Spotify
          </button>
          {note && <p className="note">{note}</p>}
          {asked && !waiting && !note && !albums.length && <p className="note">No albums found. Add the artist, or try the name in its original script.</p>}
          <ul className="hits">
            {albums.map((item) => (
              <li key={`${item.source}.${item.id}`}>
                <button type="button" className="hit album-hit" onClick={() => void open(item)}>
                  <Cover url={item.cover_url} size={44} />
                  <span>
                    <span className="hit-title as-is">{item.title}</span>
                    <span className="note as-is">{item.artist}</span>
                  </span>
                  {item.track_count ? <span className="note">{songsWord(item.track_count)}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : page === "loading" ? (
        <p className="note">Loading the track list</p>
      ) : page === "failed" ? (
        <p className="note">
          The track list could not be loaded.{" "}
          <button type="button" className="text-button" onClick={() => void open(album)}>
            Try again
          </button>
        </p>
      ) : !tracks.length ? (
        <p className="note">No track list was found for this album. Go back and choose another version.</p>
      ) : (
        <>
          {!page.complete && <p className="note">The full track list is not available. These are the songs that were found.</p>}
          {retry && (
            <p className="note" role="status">
              {[...picked].some((i) => progress[i]?.state === "offline")
                ? "The Handline server stopped responding. Check that it is running, then try again."
                : `No lyrics were found for ${songsWord(failures)}. Instrumentals usually have none.`}
            </p>
          )}
          <label className="source track-all">
            <input
              type="checkbox"
              disabled={running || !unadded}
              checked={unadded > 0 && count === unadded}
              ref={(box) => {
                if (box) box.indeterminate = count > 0 && count < unadded;
              }}
              onChange={() => setPicked(count === unadded ? new Set() : new Set(tracks.flatMap((_, i) => (progress[i]?.state === "added" ? [] : [i]))))}
            />
            <span>All songs</span>
            <span className="note">{`${count} selected`}</span>
          </label>
          <div className="sources" role="group" aria-label="Songs on this album">
            {tracks.map((track, i) => {
              const item = progress[i];
              const status = item
                ? { waiting: "Waiting", loading: "Finding lyrics", added: item.detail ?? "Added", missing: "No lyrics found", offline: "No connection" }[item.state]
                : findSong(songs, track)
                  ? "Already in your songs"
                  : track.duration_secs
                    ? clock(track.duration_secs)
                    : "";
              return (
                <label key={i} className="source track" data-state={item?.state}>
                  <input
                    type="checkbox"
                    checked={picked.has(i) || item?.state === "added"}
                    disabled={running || item?.state === "added"}
                    onChange={() =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (!next.delete(i)) next.add(i);
                        return next;
                      })
                    }
                  />
                  <span className="track-no">{i + 1}</span>
                  <span className="track-name as-is">{track.title}</span>
                  <span className="note">{status}</span>
                </label>
              );
            })}
          </div>
          <label className="source folder-choice">
            <input type="checkbox" checked={folder} disabled={running || total > 0} onChange={(event) => setFolder(event.target.checked)} />
            <span>Put them in a folder named after the album</span>
          </label>
        </>
      )}
    </Dialog>
  );
}

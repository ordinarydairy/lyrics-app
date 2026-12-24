import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Dialog } from "../components/ui/dialog";
import { TextField } from "../components/ui/text-field";
import { downloadBlob, zipStore } from "../saved-io";
import { readGeminiKey, writeGeminiKey } from "../translate";
import type { NowPlaying, Song, SourceTiming, TrackHit } from "../types";
import { songFromPayload, takeLyrics, takeTiming, takeTranslation } from "./align";
import { fitWords, isBlank, newSong, type Folder, type SongDoc } from "./doc";
import { pathOf, writeFiles, type ExportKinds, type Imported } from "./formats";
import { SOURCE_NAMES } from "./Sheet";
import { asIs, Check, clock, langName, Sentence } from "./ui";

export async function api<T>(path: string, params: Record<string, string | number | null | undefined>, signal?: AbortSignal) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value != null && value !== "") query.set(key, String(value));
  const res = await fetch(`${path}?${query}`, { signal });
  if (!res.ok) throw new Error("request failed");
  return res.json() as Promise<T>;
}

type Asked = { title: string; artist: string; album: string; duration_secs: number | null };

/** What the lyric lookup needs to settle which song and which recording this is. */
export const about = (song: Asked) => ({
  title: song.title,
  artist: song.artist,
  album: song.album,
  duration: song.duration_secs,
});

/** Lets Verse compare every source and prefer word timing among those that fit the song. */
const BEST = "auto";

export const timingName = (row: { synced: boolean; word_synced: boolean }) =>
  row.word_synced ? "Word timing" : row.synced ? "Line timing" : "No timing";

function describe(song: Song) {
  const translated = song.lines.some((line) => line.translation);
  const count = `${song.lines.length} lines`;
  const timed = song.lines.filter((line) => fitWords(line.original, line.words)).length;
  // Blank lines between verses have no words to time.
  const sung = song.lines.filter((line) => line.original.trim()).length;
  const words = timed && timed < sung ? ` Word timing on ${timed} of ${sung} sung lines.` : "";
  const lang = song.translation_language ? `${langName(song.translation_language)} translation` : "a translation";
  return `${count}, ${translated ? `with ${lang}` : "no translation"}.${words}`;
}

/** Lists the best match, then each lyric source that has this song. */
function SourceList({
  song,
  best,
  picked,
  onPick,
}: {
  song: Asked;
  best: Song | null;
  picked: string | null;
  onPick: (source: string) => void;
}) {
  const [rows, setRows] = useState<SourceTiming[] | "loading" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    setRows("loading");
    api<SourceTiming[]>("/api/lyrics/sources", about(song), stop.signal).then(setRows, () => {
      if (!stop.signal.aborted) setRows("failed");
    });
    return () => stop.abort();
  }, [song.title, song.artist, song.album, song.duration_secs, attempt]);

  if (rows === "failed") {
    return (
      <p className="note">
        The sources could not be reached. Check that the Verse server is running.{" "}
        <button type="button" className="text-button" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </p>
    );
  }
  const found = rows === "loading" ? [] : rows.filter((row) => row.available);
  if (rows !== "loading" && !found.length && !best) return <p className="note">No source has lyrics for this song. Check the title and artist.</p>;
  return (
    <div className="sources" role="radiogroup" aria-label="Lyric source">
      <label className="source">
        <input type="radio" name="source" checked={picked === BEST} onChange={() => onPick(BEST)} />
        <span>Best match</span>
        <span className="note">{best ? `${sourceName(best)}, ${timingName(best).toLowerCase()}` : "Prefers word timing"}</span>
      </label>
      {found.map((row) => (
        <label key={row.source} className="source">
          <input type="radio" name="source" checked={picked === row.source} onChange={() => onPick(row.source)} />
          <span>{SOURCE_NAMES[row.source] ?? row.source}</span>
          <span className="note">{timingName(row)}</span>
        </label>
      ))}
      {rows === "loading" && <p className="note">Checking each source for this song</p>}
    </div>
  );
}

const sourceName = (song: Song) => SOURCE_NAMES[song.source] ?? song.source;

/** Loads the best match for a song as soon as there is one, then whichever source is picked. */
function usePayload(song: Asked | null) {
  const [source, setSource] = useState<string | null>(null);
  const [payload, setPayload] = useState<Song | null>(null);
  const [best, setBest] = useState<Song | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  function pick(next: string) {
    if (!song) return;
    request.current?.abort();
    const { signal } = (request.current = new AbortController());
    setSource(next);
    setPayload(null);
    setError(null);
    api<Song>("/api/lyrics", { ...about(song), source: next }, signal).then(
      (found) => {
        if (signal.aborted) return;
        if (!found.lines.length) {
          setError("This source returned no lyric lines. Choose another one.");
          return;
        }
        setPayload(found);
        if (next === BEST) setBest(found);
      },
      () => {
        if (signal.aborted) return;
        setError(next === BEST ? "No best match could be loaded. Choose a source, or check the title and artist." : "The lyrics could not be loaded from this source. Choose another one.");
      },
    );
  }
  useEffect(() => {
    setSource(null);
    setPayload(null);
    setBest(null);
    setError(null);
    if (song?.title) pick(BEST);
    return () => request.current?.abort();
  }, [song]);
  return { source, payload, best, error, pick };
}

function Preview({ song }: { song: Song }) {
  return (
    <div className="preview">
      <p className="note">{describe(song)}</p>
      {song.lines.slice(0, 4).map((line, i) => (
        <p key={i} dir="auto">
          {line.original}
          {line.translation && <span className="note">{line.translation}</span>}
        </p>
      ))}
    </div>
  );
}

const fromNow = (now: NowPlaying): TrackHit => ({
  id: now.track_id,
  source: "spotify",
  title: now.title,
  artist: now.artist,
  album: now.album,
  duration_secs: now.duration_secs,
  cover_url: null,
  preview_url: null,
  has_translation: false,
});

export function AddSongDialog({
  open,
  start,
  onClose,
  onAdd,
}: {
  open: boolean;
  /** The song playing in Spotify, when the dialog was opened from the player. */
  start?: NowPlaying;
  onClose: () => void;
  onAdd: (song: SongDoc) => void;
}) {
  const [query, setQuery] = useState(start ? `${start.title} ${start.artist}` : "");
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [hits, setHits] = useState<TrackHit[] | null>(null);
  const [chosen, setChosen] = useState<TrackHit | null>(() => (start ? fromNow(start) : null));
  const field = useRef<HTMLInputElement | null>(null);
  const turn = useRef(0);
  const { source, payload, best, error, pick } = usePayload(chosen);
  const [note, setNote] = useState<string | null>(null);

  async function search(text: string) {
    if (!text.trim()) return;
    const mine = (turn.current += 1);
    setState("loading");
    setNote(null);
    setChosen(null);
    try {
      const found = await api<TrackHit[]>("/api/search", { q: text.trim() });
      if (mine !== turn.current) return;
      setHits(found);
      setState("idle");
    } catch {
      if (mine === turn.current) setState("failed");
    }
  }

  async function fromSpotify() {
    setNote(null);
    try {
      const now = await api<NowPlaying>("/api/now", {});
      if (!now.title) {
        setNote("Spotify is not playing a song on this Mac.");
        return;
      }
      setQuery(`${now.title} ${now.artist}`);
      setHits(null);
      setChosen(fromNow(now));
    } catch {
      setNote("Verse could not read Spotify. Check that the Verse server is running.");
    }
  }

  const list = chosen && !hits?.includes(chosen) ? [chosen, ...(hits ?? [])] : hits;
  return (
    <Dialog
      open={open}
      onOpenChange={(on) => !on && onClose()}
      title="Add song"
      size="md"
      initialFocus={field}
      footer={
        <>
          <Button variant="ghost" onClick={() => onAdd(newSong({ title: query.trim() }))}>
            Start empty
          </Button>
          <Button
            disabled={!payload}
            onClick={() => {
              const doc = songFromPayload(payload!);
              onAdd({ ...doc, title: doc.title || chosen!.title, artist: doc.artist || chosen!.artist, album: doc.album || chosen!.album });
            }}
          >
            Add song
          </Button>
        </>
      }
    >
      <form
        className="search"
        onSubmit={(event) => {
          event.preventDefault();
          void search(query);
        }}
      >
        <TextField ref={field} aria-label="Song title and artist" placeholder="song title and artist" value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button type="submit" variant="secondary" loading={state === "loading"} disabled={!query.trim()}>
          Search
        </Button>
      </form>
      <button type="button" className="text-button" onClick={() => void fromSpotify()}>
        Use the song playing in Spotify
      </button>
      {note && <p className="note">{note}</p>}
      {state === "failed" && <p className="note">Search did not work. Check that the Verse server is running, then search again.</p>}
      {list && !list.length && <p className="note">No songs found. Try the title in its original script.</p>}
      {list && list.length > 0 && (
        <ul className="hits">
          {list.map((hit) => (
            <li key={`${hit.source}.${hit.id}`}>
              <button type="button" className="hit" aria-expanded={hit === chosen} onClick={() => setChosen(hit === chosen ? null : hit)}>
                <span>
                  <span className="hit-title as-is">{hit.title}</span>
                  <span className="note as-is">{[hit.artist, hit.album !== hit.title && hit.album].filter(Boolean).join(", ")}</span>
                </span>
                {hit.duration_secs != null && (
                  <span className="note">{clock(hit.duration_secs)}</span>
                )}
              </button>
              {hit === chosen && (
                <div className="hit-more">
                  <SourceList song={hit} best={best} picked={source} onPick={pick} />
                  {source && !payload && !error && <p className="note">Loading lyrics</p>}
                  {error && <p className="note">{error}</p>}
                  {payload && <Preview song={payload} />}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

export function SourceDialog({
  doc,
  open,
  onClose,
  onApply,
}: {
  doc: SongDoc;
  open: boolean;
  onClose: () => void;
  onApply: (change: (doc: SongDoc) => SongDoc, message: string) => void;
}) {
  const [asked, setAsked] = useState({ title: doc.title, artist: doc.artist, album: doc.album, duration_secs: doc.duration_secs });
  const [title, setTitle] = useState(doc.title);
  const [artist, setArtist] = useState(doc.artist);
  const { source, payload, best, error, pick } = usePayload(asked);
  const empty = doc.columns[0].lines.every(isBlank);
  const translated = payload?.lines.some((line) => line.translation);
  // Verse answers from another source when the picked one fails, so the reply names it.
  const name = payload ? sourceName(payload) : "";
  const apply = (change: (doc: SongDoc) => SongDoc, message: string) => {
    onApply(change, message);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(on) => !on && onClose()}
      title="Lyrics and timing"
      description={empty ? "Fetch lyrics for this song." : "Fetch timing or a translation for this song. Your edits to the text stay."}
      size="md"
    >
      <form
        className="search"
        onSubmit={(event) => {
          event.preventDefault();
          setAsked({ title: title.trim(), artist: artist.trim(), album: doc.album, duration_secs: doc.duration_secs });
        }}
      >
        <TextField label="Title" value={title} onChange={(event) => setTitle(event.target.value)} />
        <TextField label="Artist" value={artist} onChange={(event) => setArtist(event.target.value)} />
        <Button type="submit" variant="secondary" disabled={!title.trim()}>
          Search
        </Button>
      </form>
      {asked.title ? <SourceList song={asked} best={best} picked={source} onPick={pick} /> : <p className="note">Enter a title to search the sources.</p>}
      {source && !payload && !error && <p className="note">Loading lyrics</p>}
      {error && <p className="note">{error}</p>}
      {payload && (
        <>
          <Preview song={payload} />
          <div className="choices">
            {!empty && (
              <Button
                disabled={!payload.synced && !payload.word_synced}
                onClick={() => {
                  const { matched } = takeTiming(doc, payload);
                  apply((d) => takeTiming(d, payload).doc, `Updated the timing of ${matched} of ${doc.rows.length} lines from ${name}.`);
                }}
              >
                Update timing
              </Button>
            )}
            {!empty && translated && (
              <Button variant="secondary" onClick={() => apply((d) => takeTranslation(d, payload), `Added the translation from ${name}.`)}>
                Add its translation
              </Button>
            )}
            <Button
              variant={empty ? "primary" : "secondary"}
              onClick={() =>
                apply((d) => {
                  const next = takeLyrics(d, payload);
                  return empty && translated && next.columns.slice(1).every((c) => c.lines.every(isBlank))
                    ? takeTranslation({ ...next, columns: next.columns.slice(0, 1) }, payload)
                    : next;
                }, `${empty ? "Added" : "Replaced"} the original lyrics from ${name}.`)
              }
            >
              {empty ? "Use these lyrics" : "Replace original lyrics"}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

const KINDS = "gringoire.exportKinds";

export function ExportDialog({ songs, name, onClose }: { songs: Imported[]; name: string; onClose: () => void }) {
  const [kinds, setKinds] = useState<ExportKinds>(() => {
    try {
      return { json: false, lrc: true, tr: true, ttml: false, ...(JSON.parse(localStorage.getItem(KINDS) || "{}") as Partial<ExportKinds>) };
    } catch {
      return { json: false, lrc: true, tr: true, ttml: false };
    }
  });
  const set = (patch: Partial<ExportKinds>) => {
    const next = { ...kinds, ...patch };
    setKinds(next);
    localStorage.setItem(KINDS, JSON.stringify(next));
  };
  const files = writeFiles(songs, kinds, name);
  const untimed = songs.reduce(
    (sum, { doc }) => sum + (doc.rows.some((row) => row.time_ms != null) ? doc.rows.filter((row, i) => row.time_ms == null && doc.columns.some((c) => !isBlank(c.lines[i]))).length : 0),
    0,
  );
  const alone = songs.reduce((sum, { doc }) => sum + doc.rows.filter((_, i) => isBlank(doc.columns[0].lines[i]) && doc.columns.some((c) => !isBlank(c.lines[i]))).length, 0);

  function save() {
    if (files.length === 1) {
      const [file] = files;
      downloadBlob(file.name.split("/").at(-1)!, new Blob([file.text], { type: "text/plain;charset=utf-8" }));
    } else downloadBlob(`${name}.zip`, zipStore(files));
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={<Sentence text={songs.length === 1 ? `Export ${songs[0].doc.title ? asIs(songs[0].doc.title) : "song"}` : `Export ${songs.length} songs`} />}
      size="sm"
      footer={
        <Button disabled={!files.length} onClick={save}>
          {files.length > 1 ? `Export ${files.length} files as .zip` : "Export"}
        </Button>
      }
    >
      <div className="checks">
        <Check title="Original .lrc" checked={kinds.lrc} onChange={(lrc) => set({ lrc })}>
          Original lyrics with line times
        </Check>
        <Check title="Translation .tr.lrc" checked={kinds.tr} onChange={(tr) => set({ tr })}>
          One file for each translation
        </Check>
        <Check title=".ttml" checked={kinds.ttml} onChange={(ttml) => set({ ttml })}>
          Original, translations and word times in one file
        </Check>
        <Check title=".json" checked={kinds.json} onChange={(json) => set({ json })}>
          Everything, including folders. Opens in Gringoire and Verse
        </Check>
      </div>
      {untimed > 0 && (kinds.lrc || kinds.tr || kinds.ttml) && (
        <p className="note">{untimed === 1 ? "1 line has no time" : `${untimed} lines have no time`}, so some players will skip {untimed === 1 ? "it" : "them"}.</p>
      )}
      {alone > 0 && kinds.ttml && (
        <p className="note">{alone === 1 ? "1 translation line has" : `${alone} translation lines have`} no lyric beside {alone === 1 ? "it" : "them"} and will be left out of the .ttml.</p>
      )}
    </Dialog>
  );
}

export function MoveDialog({ folders, blocked, count, onMove, onClose }: { folders: Folder[]; blocked: Set<string>; count: number; onMove: (folder: string | null) => void; onClose: () => void }) {
  const [target, setTarget] = useState("");
  const choices = folders
    .filter((folder) => !pathIds(folders, folder.id).some((id) => blocked.has(id)))
    .map((folder) => ({ id: folder.id, label: pathOf(folders, folder.id).join(" / ") }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={count === 1 ? "Move to folder" : `Move ${count} items to folder`}
      size="sm"
      footer={<Button onClick={() => onMove(target || null)}>Move</Button>}
    >
      <select className="wide-select" aria-label="Folder" value={target} onChange={(event) => setTarget(event.target.value)}>
        <option value="">Top level</option>
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.label}
          </option>
        ))}
      </select>
    </Dialog>
  );
}

export function pathIds(folders: Folder[], id: string | null): string[] {
  const ids: string[] = [];
  for (let at = id; at && !ids.includes(at); at = folders.find((folder) => folder.id === at)?.parent ?? null) ids.push(at);
  return ids;
}

export function GeminiDialog({ onClose }: { onClose: () => void }) {
  const [value, setValue] = useState(readGeminiKey);
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title="Gemini key"
      description="Match lines sends the original and your translation to Gemini, which decides which lines belong together. It does not translate or reword."
      size="sm"
      footer={
        <Button
          onClick={() => {
            writeGeminiKey(value);
            onClose();
          }}
        >
          Save key
        </Button>
      }
    >
      <TextField
        label="Gemini API key"
        type="password"
        autoComplete="off"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        hint="Saved in this browser and shared with Verse."
      />
    </Dialog>
  );
}

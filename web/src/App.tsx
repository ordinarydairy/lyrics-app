import { useLayoutEffect, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Button } from "./components/ui/button";
import { Dialog } from "./components/ui/dialog";
import { EmptyState } from "./components/ui/empty-state";
import { IconButton } from "./components/ui/icon-button";
import { SegmentedControl } from "./components/ui/segmented-control";
import { Loading, Skeleton } from "./components/ui/skeleton";
import { TextArea } from "./components/ui/text-area";
import {
  applyMatchedLines,
  applySavedTranslation,
  songForLanguage,
  chooseLibrary,
  clearSavedOverride,
  hasSavedTiming,
  savedCheckpoint,
  usesLibrary,
  findSavedTranslationForSong,
  listSavedTranslations,
  completeMatchedLines,
  matchPastedTranslation,
  readGeminiKey,
  readSavedTranslationByKey,
  rememberSavedMeta,
  rememberSavedTiming,
  rememberSavedTrack,
  songFromSaved,
  translationKey,
  withLineTranslation,
  writeGeminiKey,
  writeSavedOverride,
  writeSavedTranslation,
  languageName,
  timingName,
  type SavedTranslationSummary,
} from "./translate";
import {
  LineField,
  SavedTranslationDetail,
  SavedTranslationsPage,
  searchSaved,
  readSavedView,
  writeSavedView,
  type SavedView,
} from "./SavedTranslations";
import { TextField } from "./components/ui/text-field";
import { FALLBACK, coverProxy, themeFromCover, type PlayerTheme } from "./cover-theme";
import {
  formatOffset,
  readPrefs,
  readSongOffset,
  readSongSource,
  writePrefs,
  writeSongOffset,
  writeSongSource,
  type Appearance,
  type Prefs,
} from "./prefs";
import { FONT_GROUPS, availableFonts, fontInfo, fontStack, type LyricFont } from "./fonts";
import { MenuRadioList, MenuNavRow, useSheetPages } from "./Menu";
import { Visualizer } from "./Visualizer";
import { Switch } from "./components/ui/switch";
import { displayLyricLines, isInstrumentalLyric } from "./instrumental";
import type { Lang, LyricLine, NowPlaying, Song, SourceTiming } from "./types";

const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "zh", label: "Chinese" },
  { id: "ja", label: "Japanese" },
  { id: "ko", label: "Korean" },
];

const MAX_OFFSET_MS = 15000;

const SOURCES: { id: string; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "netease", label: "NetEase" },
  { id: "qq", label: "QQ Music" },
  { id: "kugou", label: "Kugou" },
  { id: "lrclib", label: "LRCLIB" },
];

function langName(code: string) {
  return LANGS.find((l) => l.id === code)?.label || (code === "und" ? "another language" : languageName(code));
}

function sourceName(source: string) {
  if (source === "upload") return "Upload";
  return SOURCES.find((item) => item.id === source)?.label || source;
}

/** Which song was asked for. The title counts too, in case Spotify answered with a new id and an old title. */
function trackKey(now: NowPlaying) {
  return [now.track_id, now.title, now.artist].join("\n");
}

const RETRY_MS = 1500;

function savedMatchesNow(
  saved: { title?: string | null; artist?: string | null },
  now: { title?: string | null; artist?: string | null },
) {
  const title = (saved.title || "").trim().toLowerCase();
  const nowTitle = (now.title || "").trim().toLowerCase();
  if (!title || !nowTitle || title !== nowTitle) return false;
  const artist = (saved.artist || "").trim().toLowerCase();
  const nowArtist = (now.artist || "").trim().toLowerCase();
  if (!artist || !nowArtist) return true;
  return artist === nowArtist || artist.includes(nowArtist) || nowArtist.includes(artist);
}

function songFitsNow(
  song: { title?: string | null; artist?: string | null; duration_secs?: number | null },
  now: { title?: string | null; artist?: string | null; duration_secs?: number | null },
) {
  if (song.duration_secs && now.duration_secs) {
    const delta = Math.abs(song.duration_secs - now.duration_secs);
    if (delta > 3 && delta / Math.max(song.duration_secs, now.duration_secs) > 0.12) return false;
  }
  const artist = (song.artist || "").trim().toLowerCase();
  const nowArtist = (now.artist || "").trim().toLowerCase();
  if (artist && nowArtist && artist !== nowArtist && !artist.includes(nowArtist) && !nowArtist.includes(artist)) {
    const parts = artist.split(/[/,&]/).map((part) => part.trim()).filter(Boolean);
    if (!parts.some((part) => nowArtist.includes(part) || part.includes(nowArtist))) return false;
  }
  const title = normalizeLookupText(song.title);
  const nowTitle = normalizeLookupText(now.title);
  if (title && nowTitle && title !== nowTitle && !title.includes(nowTitle) && !nowTitle.includes(title)) {
    if (!song.duration_secs || !now.duration_secs || Math.abs(song.duration_secs - now.duration_secs) > 1) {
      return false;
    }
  }
  return true;
}

function normalizeLookupText(value: string | null | undefined) {
  return (value || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function fmt(secs: number) {
  const s = Math.max(0, Math.floor(secs || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function lastTime(song: Song) {
  const t = [...song.lines].reverse().find((l) => l.time_ms != null);
  return t?.time_ms != null ? t.time_ms / 1000 + 4 : 30;
}

function savedCount(count: number) {
  return count ? `${count} ${count === 1 ? "song" : "songs"}` : "None yet";
}

function timingLabel(info: SourceTiming | undefined, loading: boolean) {
  if (loading && !info) return "Checking";
  if (!info || !info.available) return "No lyrics";
  if (info.word_synced) return "Word timing";
  if (info.synced) return "Line timing";
  return "No timing";
}

const DARK_THEME: PlayerTheme = {
  surface: "#1c1c1f",
  ink: "#f2f2f4",
  muted: "#b7b7c0",
  action: "#f2f2f4",
  onAction: "#111113",
  line: "#3a3a40",
  from: "#141416",
  to: "#1c1c20",
  screenInk: "#ececf0",
  screenStrong: "#f7f7f8",
  screenMuted: "#b7b7c0",
  screenFaint: "#9c9ca6",
  screenIdle: "#a4a4ae",
  chip: "#2a2a2e",
  visualizer: "#3a3a40",
  visualizerDark: "#3a3a40",
};

function applyPlayerTheme(theme: PlayerTheme | null) {
  const root = document.documentElement;
  const keys = [
    "--player-surface",
    "--player-ink",
    "--player-muted",
    "--player-action",
    "--player-on-action",
    "--player-line",
    "--screen-from",
    "--screen-to",
    "--screen-ink",
    "--screen-strong",
    "--screen-muted",
    "--screen-faint",
    "--screen-idle",
    "--screen-chip",
    "--visualizer",
  ];
  if (!theme) {
    keys.forEach((key) => root.style.removeProperty(key));
    return;
  }
  root.style.setProperty("--player-surface", theme.surface);
  root.style.setProperty("--player-ink", theme.ink);
  root.style.setProperty("--player-muted", theme.muted);
  root.style.setProperty("--player-action", theme.action);
  root.style.setProperty("--player-on-action", theme.onAction);
  root.style.setProperty("--player-line", theme.line);
  root.style.setProperty("--screen-from", theme.from);
  root.style.setProperty("--screen-to", theme.to);
  root.style.setProperty("--screen-ink", theme.screenInk);
  root.style.setProperty("--screen-strong", theme.screenStrong);
  root.style.setProperty("--screen-muted", theme.screenMuted);
  root.style.setProperty("--screen-faint", theme.screenFaint);
  root.style.setProperty("--screen-idle", theme.screenIdle);
  root.style.setProperty("--screen-chip", theme.chip);
  root.style.setProperty("--visualizer", theme.visualizer);
}

function applyLook(appearance: Appearance, cover: PlayerTheme) {
  if (appearance === "dark") applyPlayerTheme(DARK_THEME);
  else if (appearance === "light") applyPlayerTheme(FALLBACK);
  else applyPlayerTheme(cover);
  document.documentElement.style.setProperty(
    "--visualizer",
    appearance === "dark" ? cover.visualizerDark : cover.visualizer,
  );
}

async function api<T>(path: string, init?: RequestInit, timeoutMs = 20000): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(path, { ...init, signal: init?.signal ?? ctrl.signal });
    if (!res.ok) throw new Error("request failed");
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

function Cover({ src, size }: { src: string | null; size: "sm" | "md" | "lg" | "player" }) {
  if (!src) {
    return <div className={`cover cover-${size} cover-fallback`} aria-hidden="true" />;
  }
  return <img className={`cover cover-${size}`} src={coverProxy(src)} alt="" />;
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
      <path d="M8.2 5.4v13.2L19 12 8.2 5.4Z" />
    </svg>
  );
}

function PrevIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
      <path d="M6.2 6.2h2.2v11.6H6.2zm3.4 5.8 8.2 5.2V6.8z" />
    </svg>
  );
}

function NextIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
      <path d="M15.6 6.2h2.2v11.6h-2.2zM6.2 6.8v10.4L14.4 12z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
      <path d="M7 5.5h3.2v13H7zm6.8 0H17v13h-3.2z" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.6 12s3.4-6.4 9.4-6.4S21.4 12 21.4 12 18 18.4 12 18.4 2.6 12 2.6 12Z" />
      <circle cx="12" cy="12" r="2.4" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 3.5 21 20.5" />
      <path d="M9.4 6.2A9.6 9.6 0 0 1 12 5.6c6 0 9.4 6.4 9.4 6.4a16 16 0 0 1-3.2 3.7" />
      <path d="M6.4 8.1A15.4 15.4 0 0 0 2.6 12S6 18.4 12 18.4c1.3 0 2.5-.3 3.6-.8" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 19.5h4L19.2 8.8a2.1 2.1 0 0 0 0-3L18.2 4.8a2.1 2.1 0 0 0-3 0L4.5 15.5v4Z" />
      <path d="M13.8 6.2 17.8 10.2" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <circle cx="6" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18" cy="12" r="1.6" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 14.5V4.8" />
      <path d="M8.4 8.2 12 4.6l3.6 3.6" />
      <path d="M6.2 12.2v5.2A1.8 1.8 0 0 0 8 19.2h8a1.8 1.8 0 0 0 1.8-1.8v-5.2" />
    </svg>
  );
}

function ReloadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19.2 12a7.2 7.2 0 1 1-2.1-5.1l2.1 2.1" />
      <path d="M19.2 4.6V9h-4.4" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 5.5 8.5 12 15 18.5" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h8.6M17.4 8H20M4 16h2.6M11.4 16H20" />
      <circle cx="15" cy="8" r="2.4" />
      <circle cx="9" cy="16" r="2.4" />
    </svg>
  );
}

function PlayButton({
  playing,
  disabled,
  onClick,
}: {
  playing: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="play-btn"
      aria-label={playing ? "Pause song" : "Play song"}
      disabled={disabled}
      onClick={onClick}
    >
      <span className={`play-icon${playing ? " is-hidden" : ""}`}>
        <PlayIcon />
      </span>
      <span className={`play-icon${playing ? "" : " is-hidden"}`}>
        <PauseIcon />
      </span>
    </button>
  );
}

function LyricWords({ line, positionMs, active }: { line: LyricLine; positionMs: number; active: boolean }) {
  const words = line.words || [];
  const motionRef = useRef({ active: false, landed: [] as boolean[], skip: [] as boolean[] });
  const motion = motionRef.current;
  if (motion.landed.length !== words.length) {
    motion.landed = words.map(() => false);
    motion.skip = words.map(() => false);
    motion.active = false;
  }
  if (active && !motion.active) {
    motion.skip = words.map((word) => positionMs >= word.time_ms + word.duration_ms);
    motion.landed = motion.skip.slice();
  }
  if (!active) {
    motion.landed = words.map(() => false);
    motion.skip = words.map(() => false);
  }
  motion.active = active;

  if (!words.length) {
    return (
      <p className="orig" dir="auto">
        {line.original}
      </p>
    );
  }
  return (
    <p className="orig" dir="auto">
      {words.map((word, i) => {
        const end = word.time_ms + word.duration_ms;
        const sung = positionMs >= end;
        const singing = active && positionMs >= word.time_ms && positionMs < end;
        const reached = positionMs >= word.time_ms;
        if (!reached) {
          motion.landed[i] = false;
          motion.skip[i] = false;
        } else if (active) {
          motion.landed[i] = true;
        }
        const landed = active && motion.landed[i] && !motion.skip[i];
        const lead = word.text.match(/^\s+/)?.[0] ?? "";
        const trail = word.text.match(/\s+$/)?.[0] ?? "";
        const core = word.text.slice(lead.length, word.text.length - trail.length) || word.text;
        return (
          <span
            key={`${word.time_ms}-${i}`}
            className={`word${sung ? " is-sung" : ""}${singing ? " is-singing" : ""}${landed ? " is-landed" : ""}`}
          >
            {lead}
            <span className="word-shift">{core}</span>
            {trail}
          </span>
        );
      })}
    </p>
  );
}

/** What Spotify knows about a song, to keep with its saved lyrics */
function songMeta(song: Song) {
  return { duration_secs: song.duration_secs, album: song.album, cover_url: song.cover_url };
}

/** Names the translator when there is one. A credit that already says it is a translation stays as written. */
function translationCredit(song: Song) {
  const credit = song.translator?.trim();
  if (!credit) return "Human translation";
  if (song.sample || /translat|翻译|翻譯|訳|번역/i.test(credit)) return credit;
  return `Translated by ${credit}`;
}

function SavedLyricsMenu({
  items,
  query,
  onQueryChange,
  sourceName,
  current,
  disabled,
  note,
  onChoose,
}: {
  items: SavedTranslationSummary[];
  query: string;
  onQueryChange: (value: string) => void;
  sourceName: (source: string) => string;
  current: Song | null;
  disabled: boolean;
  note: string;
  onChoose: (item: SavedTranslationSummary) => void;
}) {
  const visible = searchSaved(items, query);
  return (
    <div className="saved-page">
      {items.length > 0 && (
        <>
          <TextField
            type="search"
            aria-label="Search saved songs"
            placeholder="Search by title or artist"
            clearable
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onClear={() => onQueryChange("")}
            autoComplete="off"
            spellCheck={false}
          />
          <p className="menu-note">{note}</p>
        </>
      )}
      {visible.length ? (
        <div className="menu-list">
          {visible.map((item) => {
            const on = current?.saved_key === item.key;
            return (
              <button
                key={item.key}
                type="button"
                className={`menu-row is-stacked${on ? " is-on" : ""}`}
                aria-current={on || undefined}
                disabled={disabled}
                onClick={() => onChoose(item)}
              >
                <span className="menu-row-label">{item.title}</span>
                <span className="menu-row-meta">
                  {[
                    on ? "In use" : "",
                    item.artist,
                    sourceName(item.source),
                    timingName(item.timing),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="menu-note">
          {items.length
            ? "No saved songs match that search."
            : "No saved lyrics yet. Edit a translation, or upload files from Saved translations in Settings."}
        </p>
      )}
    </div>
  );
}

/** Every font is written in itself, under a line of the song in the one that is picked. */
function FontMenu({
  value,
  line,
  onChange,
}: {
  value: LyricFont;
  line: LyricLine | null;
  onChange: (font: LyricFont) => void;
}) {
  const [fonts] = useState(availableFonts);
  const sung = line && !isInstrumentalLyric(line.original) ? line : null;
  return (
    <>
      <div className="font-preview" aria-hidden="true">
        <p dir="auto">{sung?.original || "Lyrics look like this"}</p>
        <p dir="auto">{sung ? sung.translation : "Translations look like this"}</p>
      </div>
      {FONT_GROUPS.map((group) => (
        <section key={group} className="menu-block font-list">
          <h2>{group}</h2>
          <MenuRadioList
            label={group}
            value={value}
            onChange={(font) => onChange(font as LyricFont)}
            options={fonts
              .filter((font) => font.group === group)
              .map((font) => ({
                value: font.id,
                label: font.name,
                detail: font.id === "sans" ? "Default" : "",
                font: fontStack(font.id as LyricFont),
              }))}
          />
        </section>
      ))}
    </>
  );
}

export function App() {
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem("handline.onboarded") === "1");
  const [onboardStep, setOnboardStep] = useState(0);
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem("handline.lang") as Lang) || "en");
  const [preferredSource, setPreferredSource] = useState("auto");
  const [song, setSong] = useState<Song | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [now, setNow] = useState<NowPlaying | null>(null);
  /** The saved song opened on its own, instead of following Spotify */
  const [solo, setSolo] = useState<SavedTranslationSummary | null>(null);
  const [showTranslation, setShowTranslation] = useState(true);
  const [followLyrics, setFollowLyrics] = useState(true);
  const [editLyrics, setEditLyrics] = useState(false);
  const [editMode, setEditMode] = useState<"lines" | "paste">("lines");
  const [pasteText, setPasteText] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [matchNote, setMatchNote] = useState<string | null>(null);
  const [matching, setMatching] = useState(false);
  // The track being edited. Spotify may move on to another one while the listener types.
  const [editTrack, setEditTrack] = useState<string | null>(null);
  const [editChanged, setEditChanged] = useState(false);
  const editStart = useRef<{ song: Song; restore: (made: string | null | undefined) => void } | null>(null);
  const editLineAt = useRef(-1);
  const editToggle = useRef<HTMLButtonElement | null>(null);
  const wasEditing = useRef(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [optionsPage, setOptionsPage] = useState<"main" | "saved">("main");
  const [savedQuery, setSavedQuery] = useState("");
  const [translationsQuery, setTranslationsQuery] = useState("");
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs());
  const [offsetMs, setOffsetMs] = useState(0);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const coverTheme = useRef<PlayerTheme>(FALLBACK);
  const [savedTranslations, setSavedTranslations] = useState<SavedTranslationSummary[]>([]);
  const [settingsPage, setSettingsPage] = useState<"main" | "font" | "saved" | "saved-detail">("main");
  const [savedItem, setSavedItem] = useState<SavedTranslationSummary | null>(null);
  const [savedView, setSavedView] = useState<SavedView>(() => readSavedView());
  const [geminiKey, setGeminiKey] = useState(() => readGeminiKey());
  const [sourceTimings, setSourceTimings] = useState<SourceTiming[]>([]);
  const [timingLoading, setTimingLoading] = useState(false);
  const [timingFailed, setTimingFailed] = useState(false);
  const optionsSheet = useSheetPages(optionsOpen, optionsPage);
  const settingsSheet = useSheetPages(settingsOpen, settingsPage);
  const workRef = useRef<HTMLElement | null>(null);
  const nowRef = useRef<NowPlaying | null>(null);
  const soloRef = useRef<SavedTranslationSummary | null>(null);
  const sourceRef = useRef(preferredSource);
  const langRef = useRef(lang);
  const loadingTrack = useRef("");
  const loadSeq = useRef(0);
  const clockRef = useRef({ position: 0, at: 0, playing: false });
  const lineRefs = useRef<(HTMLElement | null)[]>([]);
  const lastLine = useRef(-1);
  const followRef = useRef(true);
  const editRef = useRef(false);

  const live = solo ? null : now;
  /** No Spotify song drives the lyrics, so Handline keeps its own playhead. */
  const local = Boolean(song) && !live?.track_id;
  const hasTiming = Boolean(song?.lines.some((line) => line.time_ms != null));
  const playDur =
    live?.duration_secs || (solo ? 0 : audioDuration) || (song ? song.duration_secs || lastTime(song) : 0);

  useEffect(() => {
    document.title = "Handline";
    setSavedTranslations(listSavedTranslations());
  }, []);

  useEffect(() => {
    nowRef.current = now;
  }, [now]);

  useEffect(() => {
    sourceRef.current = preferredSource;
  }, [preferredSource]);

  useEffect(() => {
    followRef.current = followLyrics;
  }, [followLyrics]);

  useEffect(() => {
    editRef.current = editLyrics;
  }, [editLyrics]);

  useEffect(() => {
    if (!onboarded) return;
    let cancelled = false;
    let polling = false;
    let missed = 0;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const next = await api<NowPlaying>("/api/now", undefined, 8000);
        if (cancelled) return;
        missed = 0;
        setPlaybackError(null);
        const had = Boolean(nowRef.current?.track_id);
        setNow(next);
        if (soloRef.current) return;
        if (!next.track_id) {
          if (had) holdPlayhead();
          return;
        }
        setPlaying(next.playing);
        clockRef.current = { position: next.position_secs, at: performance.now(), playing: next.playing };
        setPosition((prev) => {
          if (!next.playing) return next.position_secs;
          return Math.abs(prev - next.position_secs) > 0.45 ? next.position_secs : prev;
        });
        if (next.duration_secs) setAudioDuration(next.duration_secs);
        // An open editor keeps its song. The next reading after it closes loads the new one.
        if (next.track_id && next.title && !editRef.current && trackKey(next) !== loadingTrack.current) {
          loadingTrack.current = trackKey(next);
          const source = readSongSource(next.track_id);
          setPreferredSource(source);
          sourceRef.current = source;
          void loadSpotifyTrack(next, source);
        }
      } catch {
        if (cancelled) return;
        missed += 1;
        setPlaybackError("Spotify could not be read. Open Spotify and try again.");
        // One missed answer is a hiccup. After a few, stop waiting for Spotify.
        if (missed === 3 && nowRef.current) {
          if (nowRef.current.track_id && !soloRef.current) holdPlayhead();
          setNow(null);
        }
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [onboarded]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const clock = clockRef.current;
      if (clock.playing) {
        const at = clock.position + (performance.now() - clock.at) / 1000;
        if (local && at >= playDur) {
          moveLocal(playDur, false);
          return;
        }
        setPosition(at);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, local, playDur]);

  const elsewhere = editLyrics && Boolean(live?.track_id) && live?.track_id !== editTrack;
  const following = Boolean(song) && !elsewhere && (Boolean(live?.track_id) || hasTiming);
  const lyricPosition = following ? position : 0;
  const lyricMs = lyricPosition * 1000 - offsetMs;

  const lyricLines = useMemo(
    () => (song ? displayLyricLines(song.lines, song.duration_secs || live?.duration_secs) : []),
    [song, live?.duration_secs],
  );

  const currentLine = useMemo(() => {
    if (!song || !following) return -1;
    let current = -1;
    lyricLines.forEach((line, i) => {
      if (line.time_ms != null && line.time_ms <= lyricMs) current = i;
    });
    return current;
  }, [song, lyricLines, lyricMs, following]);

  useEffect(() => {
    if (editLyrics || !followLyrics || currentLine < 0 || currentLine === lastLine.current) return;
    lastLine.current = currentLine;
    const el = lineRefs.current[currentLine];
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }, [currentLine, followLyrics, editLyrics]);

  useEffect(() => {
    const cover = (elsewhere ? null : live?.cover_url) || song?.cover_url || null;
    let cancelled = false;
    void themeFromCover(cover).then((theme) => {
      if (cancelled) return;
      coverTheme.current = theme;
      applyLook(prefs.appearance, theme);
    });
    return () => {
      cancelled = true;
    };
  }, [song?.cover_url, live?.cover_url, elsewhere]);

  useEffect(() => {
    applyLook(prefs.appearance, coverTheme.current);
    writePrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    setOffsetMs(readSongOffset(song));
    setShareNote(null);
  }, [song?.source, song?.id]);

  useEffect(() => {
    if (!settingsOpen) return;
    let cancelled = false;
    const listed = listSavedTranslations();
    setSavedTranslations(listed);
    void Promise.all(
      listed.map(async (row) => {
        if (row.title !== "Saved translation" || !row.source || !row.id) return row;
        try {
          const params = new URLSearchParams({ source: row.source, id: row.id });
          const songMeta = await api<Song>(`/api/lyrics?${params}`);
          if (!songMeta.title.trim()) return row;
          rememberSavedMeta(row.key, songMeta.title, songMeta.artist, songMeta.source, songMeta.id);
          return { ...row, title: songMeta.title, artist: songMeta.artist || row.artist };
        } catch {
          return row;
        }
      }),
    ).then((rows) => {
      if (!cancelled) {
        setSavedTranslations(rows.sort((a, b) => a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [settingsOpen, song]);

  useEffect(() => {
    if (!optionsOpen) return;
    setSavedTranslations(listSavedTranslations());
  }, [optionsOpen]);

  useEffect(() => {
    if (!optionsOpen || !live?.title) return;
    let cancelled = false;
    setTimingLoading(true);
    setTimingFailed(false);
    const params = new URLSearchParams({
      title: live.title,
      artist: live.artist,
      album: live.album || "",
    });
    if (live.duration_secs) params.set("duration", String(live.duration_secs));
    api<SourceTiming[]>(`/api/lyrics/sources?${params}`)
      .then((rows) => {
        if (!cancelled) setSourceTimings(rows);
      })
      .catch(() => {
        if (cancelled) return;
        setSourceTimings([]);
        setTimingFailed(true);
      })
      .finally(() => {
        if (!cancelled) setTimingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [optionsOpen, live?.title, live?.artist, live?.duration_secs]);

  useEffect(() => {
    setSourceTimings([]);
  }, [now?.track_id]);

  // The fields change how tall the lines are, so the place in the song is kept by hand.
  useLayoutEffect(() => {
    if (editLyrics === wasEditing.current) return;
    wasEditing.current = editLyrics;
    editToggle.current?.focus({ preventScroll: true });
    if (currentLine >= 0) lineRefs.current[currentLine]?.scrollIntoView({ block: "center" });
  }, [editLyrics]);

  function currentLineInView() {
    const work = workRef.current;
    const el = currentLine >= 0 ? lineRefs.current[currentLine] : null;
    if (!work || !el) return false;
    const frame = work.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return box.bottom > frame.top + 28 && box.top < frame.bottom - 28;
  }

  function pauseFollow() {
    followRef.current = false;
    setFollowLyrics(false);
  }

  function resumeFollow() {
    if (editRef.current) return;
    followRef.current = true;
    setFollowLyrics(true);
    lastLine.current = -1;
  }

  function resumeFollowIfCurrentVisible() {
    if (editRef.current) return;
    if (!followRef.current && currentLineInView()) resumeFollow();
  }

  useEffect(() => {
    if (editLyrics) return;
    if (!followLyrics && currentLineInView()) resumeFollow();
  }, [currentLine, followLyrics, editLyrics]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) {
        const work = workRef.current;
        if (work && (work === document.activeElement || work.contains(document.activeElement) || document.activeElement === document.body)) {
          pauseFollow();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [currentLine]);

  async function loadSpotifyTrack(next: NowPlaying, source = sourceRef.current, { fresh = false, retry = true } = {}) {
    if (!next.title) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        title: next.title,
        artist: next.artist,
        album: next.album || "",
      });
      if (next.duration_secs) params.set("duration", String(next.duration_secs));
      params.set("lang", langRef.current);
      if (source && source !== "auto") params.set("source", source);
      const saved = findSavedTranslationForSong({
        title: next.title,
        artist: next.artist,
        track_id: next.track_id,
      });
      const own = saved && hasSavedTiming(saved) ? songFromSaved(saved, next) : null;
      if (saved && own) {
        if (savedMatchesNow(saved, next)) rememberSavedTrack(saved, next.track_id);
        showLoaded(songForLanguage(own, langRef.current));
        if (fresh || !own.word_synced) void addWordTimes(seq, own, next, params);
        return;
      }
      let fetched: Song | null = null;
      if (saved?.source === "upload") {
        fetched = songFromSaved(saved, next);
      }
      if (!fetched) {
        try {
          fetched = await api<Song>(`/api/lyrics?${params}`, undefined, 30000);
        } catch (err) {
          if (!(saved?.source && saved.id)) throw err;
          try {
            fetched = await api<Song>(
              `/api/lyrics?${new URLSearchParams({ source: saved.source, id: saved.id })}`,
              undefined,
              30000,
            );
          } catch {
            fetched =
              (saved.track_id && saved.track_id === next.track_id) || savedMatchesNow(saved, next)
                ? songFromSaved(saved, next)
                : null;
          }
          if (fetched && saved.source !== "upload" && !songFitsNow(fetched, next)) {
            fetched = null;
          }
        }
      }
      if (!fetched) throw new Error("lyrics missing");
      if (seq !== loadSeq.current) return;
      const songNext = songForLanguage(applySavedTranslation(fetched, saved), langRef.current);
      const savedFits = Boolean(saved && savedMatchesNow(saved, next));
      if (saved && savedFits) rememberSavedTrack(saved, next.track_id);
      if (next.title) songNext.title = next.title;
      if (next.artist) songNext.artist = next.artist;
      if (next.cover_url) songNext.cover_url = next.cover_url;
      if (!songNext.duration_secs && next.duration_secs) songNext.duration_secs = next.duration_secs;
      if (!songNext.album && next.album) songNext.album = next.album;
      if (savedFits && songNext.saved_key) rememberSavedTiming(songNext.saved_key, { ...fetched, ...songMeta(songNext) });
      showLoaded(songNext);
    } catch {
      if (seq !== loadSeq.current) return;
      if (retry) {
        // Libraries drop a request now and then. Try once more before saying so.
        await new Promise((done) => window.setTimeout(done, RETRY_MS));
        if (seq === loadSeq.current) void loadSpotifyTrack(next, source, { fresh, retry: false });
        return;
      }
      setError(
        source && source !== "auto"
          ? `Lyrics could not be loaded from ${sourceName(source)}.`
          : "Lyrics could not be loaded for the song in Spotify.",
      );
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }

  /** Drops what is loading, reads the song from Spotify again and looks its lyrics up from the start. */
  async function reloadLyrics() {
    const seq = ++loadSeq.current;
    setOptionsOpen(false);
    setError(null);
    setLoading(true);
    let current = nowRef.current;
    try {
      const next = await api<NowPlaying>("/api/now", undefined, 8000);
      if (seq !== loadSeq.current) return;
      if (next.track_id && next.title) {
        current = next;
        takeSpotify(next);
      }
    } catch {
      // The last answer from Spotify will do.
    }
    if (seq !== loadSeq.current) return;
    if (!current?.track_id || !current.title) {
      setLoading(false);
      return;
    }
    loadingTrack.current = trackKey(current);
    const source = readSongSource(current.track_id);
    setPreferredSource(source);
    sourceRef.current = source;
    void loadSpotifyTrack(current, source, { fresh: true });
  }

  function showLoaded(next: Song) {
    setSong(next);
    setEditLyrics(false);
    editRef.current = false;
    setPasteText("");
    setPasteError(null);
    setMatchNote(null);
    resumeFollow();
  }

  /** Looks for word times that fit saved lines. The saved lyrics are already on screen and keep their line times. */
  async function addWordTimes(seq: number, own: Song, next: NowPlaying, params: URLSearchParams) {
    const key = own.saved_key;
    if (!key) return;
    try {
      const fetched = await api<Song>(`/api/lyrics?${params}`, undefined, 30000);
      const fits = savedMatchesNow(own, next);
      rememberSavedTiming(key, {
        ...fetched,
        duration_secs: fits ? next.duration_secs : null,
        album: fits ? next.album : "",
        cover_url: fits ? next.cover_url : null,
      });
      const saved = readSavedTranslationByKey(key);
      if (seq !== loadSeq.current || editRef.current || !saved?.words) return;
      const timed = songFromSaved({ ...saved, source: own.source, id: own.id }, next);
      if (timed) setSong(songForLanguage(timed, langRef.current));
    } catch {
      // Line times are enough to follow the song.
    }
  }

  /** Takes Spotify's answer to a control, unless a saved song was opened in the meantime. */
  function takeSpotify(next: NowPlaying) {
    setNow(next);
    if (soloRef.current) return;
    setPlaying(next.playing);
    clockRef.current = { position: next.position_secs, at: performance.now(), playing: next.playing };
    setPosition(next.position_secs);
  }

  /** Stops the playhead where it is, for when Spotify goes away mid-song. */
  function holdPlayhead() {
    const clock = clockRef.current;
    const at = clock.playing ? clock.position + (performance.now() - clock.at) / 1000 : clock.position;
    moveLocal(at, false);
  }

  function moveLocal(secs: number, play: boolean) {
    clockRef.current = { position: secs, at: performance.now(), playing: play };
    setPosition(secs);
    setPlaying(play);
  }

  async function skipTrack(direction: "previous" | "next") {
    try {
      setPlaybackError(null);
      takeSpotify(await api<NowPlaying>(`/api/now/${direction}`, { method: "POST" }));
    } catch {
      setPlaybackError(
        direction === "next"
          ? "Spotify could not skip to the next song."
          : "Spotify could not go to the previous song.",
      );
    }
  }

  async function togglePlay() {
    if (local) {
      moveLocal(!playing && position >= playDur - 0.2 ? 0 : position, !playing);
      if (!playing) resumeFollow();
      return;
    }
    try {
      setPlaybackError(null);
      takeSpotify(await api<NowPlaying>(playing ? "/api/now/pause" : "/api/now/play", { method: "POST" }));
    } catch {
      setPlaybackError("Spotify could not be controlled. Open Spotify and try again.");
    }
  }

  function seek(secs: number) {
    const next = Math.max(0, Math.min(playDur || secs, secs));
    if (local) {
      moveLocal(next, playing);
      resumeFollow();
      return;
    }
    setPosition(next);
    resumeFollow();
    void api<NowPlaying>(`/api/now/seek?position=${encodeURIComponent(String(next))}`, { method: "POST" })
      .then(takeSpotify)
      .catch(() => {
        setPlaybackError("Spotify could not seek. Open Spotify and try again.");
      });
  }

  function showSaved(key: string) {
    const saved = readSavedTranslationByKey(key);
    const item = soloRef.current;
    const next = saved && item ? songFromSaved({ ...saved, source: item.source, id: item.id }) : null;
    if (next) setSong(next);
    return next;
  }

  /** Opens a saved song from this browser, with its own playhead. Nothing here needs Spotify or a connection. */
  async function openSavedSong(item: SavedTranslationSummary, play = false) {
    const seq = ++loadSeq.current;
    const inLibrary = item.source !== "upload" && item.source !== "sample";
    const lookUp = async () => {
      const song = await api<Song>(`/api/lyrics?${new URLSearchParams({ source: item.source, id: item.id })}`);
      rememberSavedTiming(item.key, song);
    };
    setOptionsOpen(false);
    setSettingsOpen(false);
    setError(null);
    const readable = () => Boolean(readSavedTranslationByKey(item.key)?.originals?.some(Boolean));
    if (!readable() && inLibrary) {
      // Saves from early versions hold only the translation.
      setLoading(true);
      try {
        await lookUp();
      } catch {
        // Handled below: the original lyrics are still missing.
      }
      if (seq !== loadSeq.current) return;
    }
    setLoading(false);
    if (!readable()) {
      setError("This song was saved without its original lyrics, and they could not be loaded. Try again when you are online.");
      return;
    }
    soloRef.current = item;
    setSolo(item);
    setEditLyrics(false);
    editRef.current = false;
    setPasteText("");
    setPasteError(null);
    setMatchNote(null);
    setShowTranslation(true);
    const shown = showSaved(item.key);
    moveLocal(0, play && Boolean(shown?.synced));
    resumeFollow();
    workRef.current?.scrollTo({ top: 0 });
    if (!shown || shown.word_synced || !inLibrary) return;
    // Older saves have no word times. Pick them up now if the library can be reached.
    try {
      await lookUp();
      if (seq === loadSeq.current && soloRef.current?.key === item.key) showSaved(item.key);
    } catch {
      // The saved lines and their times are already on screen.
    }
  }

  function followSpotify() {
    loadSeq.current += 1;
    soloRef.current = null;
    setSolo(null);
    setSong(null);
    setError(null);
    setLoading(false);
    setEditLyrics(false);
    editRef.current = false;
    setAudioDuration(0);
    moveLocal(0, false);
    // The next reading from Spotify loads its song again.
    loadingTrack.current = "";
  }

  function savedDeleted(keys: string[]) {
    setSavedTranslations(listSavedTranslations());
    if (soloRef.current) {
      if (keys.includes(soloRef.current.key)) followSpotify();
      return;
    }
    if (!song || !keys.includes(song.saved_key || translationKey(song))) return;
    const current = nowRef.current;
    if (current?.track_id) {
      loadingTrack.current = trackKey(current);
      void loadSpotifyTrack(current, readSongSource(current.track_id));
    } else {
      setSong({ ...song, saved_key: null });
    }
  }

  async function openSpotify() {
    try {
      const next = await api<NowPlaying>("/api/now/open", { method: "POST" });
      setNow(next);
      setPlaybackError(null);
    } catch {
      setPlaybackError("Spotify could not be opened.");
    }
  }

  function finishOnboarding() {
    localStorage.setItem("handline.onboarded", "1");
    setOnboarded(true);
  }

  function startEdit() {
    if (!song) return;
    const track = solo ? null : loadingTrack.current.split("\n")[0] || null;
    editStart.current = { song, restore: savedCheckpoint(song.saved_key, track) };
    editLineAt.current = -1;
    // A saved translation that is hidden for its language must not be written over. This one is saved beside it.
    if (song.saved_key && song.translation_kind !== "human" && readSavedTranslationByKey(song.saved_key)?.lines.some(Boolean)) {
      setSong({ ...song, saved_key: null });
    }
    setEditTrack(track);
    setEditChanged(false);
    setPasteError(null);
    setMatchNote(null);
    setEditMode("lines");
    pauseFollow();
    editRef.current = true;
    setEditLyrics(true);
    setShowTranslation(true);
  }

  function finishEdit() {
    setPasteError(null);
    if (!editChanged && editStart.current) setSong(editStart.current.song);
    setEditLyrics(false);
    editRef.current = false;
    resumeFollow();
  }

  function undoEdits() {
    const start = editStart.current;
    if (!start) return;
    start.restore(song?.saved_key);
    const { song: was } = start;
    setSong(was.saved_key && was.translation_kind !== "human" ? { ...was, saved_key: null } : was);
    setSavedTranslations(listSavedTranslations());
    setEditChanged(false);
    setMatchNote("Your changes were undone.");
  }

  function focusField(field: HTMLTextAreaElement | undefined) {
    if (!field) return;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "center" });
  }

  function editFields() {
    return Array.from(workRef.current?.querySelectorAll<HTMLTextAreaElement>(".line-field") || []);
  }

  /** Enter goes to the next line. Shift and Enter still breaks a line, and so does choosing a word in an IME. */
  function onEditKey(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const fields = editFields();
    focusField(fields[fields.indexOf(event.currentTarget) + 1]);
  }

  function nextEmpty() {
    const empty = editFields().filter((field) => !field.value.trim());
    focusField(empty.find((field) => Number(field.dataset.line) > editLineAt.current) ?? empty[0]);
  }

  /** Plays the line being translated from its start, or the current line when none has been touched. */
  function replayLine() {
    const time = (song?.lines[editLineAt.current] ?? lyricLines[currentLine])?.time_ms;
    if (time == null) return;
    const secs = Math.max(0, (time + offsetMs) / 1000);
    if (local) {
      moveLocal(secs, true);
      return;
    }
    seek(secs);
    if (!playing) void togglePlay();
  }

  function keepTranslation(next: Song) {
    const track = editTrack;
    const key = writeSavedTranslation(next, lang, track);
    if (track && !next.saved_key) writeSavedOverride(track, key);
    const credit = readSavedTranslationByKey(key)?.translator?.trim();
    setSong({ ...next, saved_key: key, translator: next.translation_kind === "human" ? credit || "Your translation" : null });
    setSavedTranslations(listSavedTranslations());
    setShowTranslation(true);
    setEditChanged(true);
  }

  function editLine(index: number, text: string) {
    if (!song) return;
    keepTranslation(withLineTranslation(song, index, text, lang));
  }

  async function matchPaste() {
    if (!song || matching) return;
    if (!pasteText.trim()) {
      setPasteError("Paste a translation first.");
      setMatchNote(null);
      return;
    }
    setMatching(true);
    setPasteError(null);
    try {
      const remote = await api<{ lines: (string | null)[]; engine: string }>("/api/lyrics/align", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originals: song.lines.map((line) => line.original),
          paste: pasteText,
          title: song.title,
          artist: song.artist,
          api_key: geminiKey || undefined,
        }),
      });
      if (!editRef.current) return;
      const filled = completeMatchedLines(song.lines, pasteText, remote.lines, {
        title: song.title,
        artist: song.artist,
      });
      const matched = filled.filter(Boolean).length;
      keepTranslation(applyMatchedLines(song, filled, lang));
      setMatchNote(`Matched ${matched} of ${song.lines.length} lines. Edit any line that landed in the wrong place.`);
      setEditMode("lines");
    } catch {
      if (!editRef.current) return;
      const result = matchPastedTranslation(song.lines, pasteText, {
        title: song.title,
        artist: song.artist,
      });
      if (result.error) {
        setPasteError(result.error);
        setMatchNote(null);
        return;
      }
      const matched = result.lines.filter(Boolean).length;
      keepTranslation(applyMatchedLines(song, result.lines, lang));
      setMatchNote(
        geminiKey
          ? `Gemini could not match those lines, so they were paired locally. Matched ${matched} of ${song.lines.length} lines.`
          : `Add a Gemini API key in Settings to assign pasted lines more accurately. Matched ${matched} of ${song.lines.length} lines locally.`,
      );
      setEditMode("lines");
    } finally {
      setMatching(false);
    }
  }

  function changeLanguage(next: Lang) {
    setLang(next);
    langRef.current = next;
    localStorage.setItem("handline.lang", next);
    const current = nowRef.current;
    if (current?.title && !soloRef.current) {
      loadingTrack.current = trackKey(current);
      void loadSpotifyTrack(current, sourceRef.current);
    }
  }

  function changePrefs(next: Partial<Prefs>) {
    setPrefs((prev) => ({ ...prev, ...next }));
  }

  function changeOffset(next: number) {
    if (!song) return;
    const clamped = Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.round(next)));
    setOffsetMs(clamped);
    writeSongOffset(song, clamped);
    lastLine.current = -1;
  }

  async function shareSong() {
    const title = song?.title || live?.title;
    const artist = song?.artist || live?.artist;
    if (!title) {
      setShareNote("Play a song in Spotify to share it.");
      return;
    }
    const track = live?.track_id?.startsWith("spotify:track:")
      ? live.track_id.slice("spotify:track:".length)
      : "";
    const url = track ? `https://open.spotify.com/track/${track}` : undefined;
    const text = artist ? `${title} — ${artist}` : title;
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url });
        setShareNote(null);
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url ? `${text}\n${url}` : text);
      setShareNote("Copied song details");
    } catch {
      setShareNote("Song details could not be copied.");
    }
  }

  function changeSource(next: string) {
    setPreferredSource(next);
    sourceRef.current = next;
    const current = nowRef.current;
    if (current?.track_id) {
      if (song?.saved_key) chooseLibrary(current.track_id);
      else if (!usesLibrary(current.track_id)) clearSavedOverride(current.track_id);
      writeSongSource(current.track_id, next);
      loadingTrack.current = trackKey(current);
      void loadSpotifyTrack(current, next);
    }
  }

  async function useSavedLyrics(item: SavedTranslationSummary) {
    const current = nowRef.current;
    if (soloRef.current || !current?.track_id) {
      void openSavedSong(item);
      return;
    }
    const saved = readSavedTranslationByKey(item.key);
    if (!saved?.source || !saved.id) return;
    writeSavedOverride(current.track_id, item.key);
    if (savedMatchesNow(saved, current)) rememberSavedTrack(saved, current.track_id);
    if (hasSavedTiming(saved)) {
      setOptionsOpen(false);
      setShowTranslation(true);
      void loadSpotifyTrack(current, sourceRef.current);
      return;
    }
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      let fetched: Song | null = null;
      try {
        fetched =
          saved.source === "upload"
            ? songFromSaved(saved, current)
            : await api<Song>(
                `/api/lyrics?${new URLSearchParams({ source: saved.source, id: saved.id })}`,
                undefined,
                30000,
              );
      } catch {
        fetched = songFromSaved(saved, current);
      }
      if (seq !== loadSeq.current) return;
      if (!fetched) throw new Error("saved lyrics missing");
      const songNext = songForLanguage(applySavedTranslation(fetched, saved), langRef.current);
      if (current.title) songNext.title = current.title;
      if (current.artist) songNext.artist = current.artist;
      if (current.cover_url) songNext.cover_url = current.cover_url;
      if (!songNext.duration_secs && current.duration_secs) songNext.duration_secs = current.duration_secs;
      if (!songNext.album && current.album) songNext.album = current.album;
      if (songNext.saved_key && savedMatchesNow(saved, current)) {
        rememberSavedTiming(songNext.saved_key, { ...fetched, ...songMeta(songNext) });
      }
      setSong(songNext);
      setEditLyrics(false);
      editRef.current = false;
      setPasteText("");
      setPasteError(null);
      setMatchNote(null);
      setShowTranslation(true);
      resumeFollow();
      setOptionsOpen(false);
    } catch {
      if (seq !== loadSeq.current) return;
      setError("Those saved lyrics could not be loaded.");
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }

  const sungLines = song?.lines.filter((line) => line.original.trim() && !isInstrumentalLyric(line.original)) || [];
  const fillable = sungLines.length;
  const toFill = sungLines.filter((line) => !line.translation);

  const translationNote = !song
    ? ""
    : song.translation_kind !== "human"
      ? `No ${langName(lang)} translation was found for this song.`
      : translationCredit(song);

  const positionMs = lyricMs;
  const savedInUse = song?.saved_key ? savedTranslations.find((item) => item.key === song.saved_key) : undefined;

  if (!onboarded) {
    const step = onboardStep;
    return (
      <div className="stage">
        <div className="phone">
          <section className="screen">
            <div className="onboard">
              <p className="wordmark">Handline</p>
              <h1>{step === 0 ? "Human translations only" : "Translation language"}</h1>
              <p className="lede">
                {step === 0
                  ? "If a lyric library has a translation a person wrote, Handline shows it. If not, the original stays."
                  : "Handline prefers a human translation in this language. It will not machine-translate to fill a gap."}
              </p>
              {step === 1 && (
                <SegmentedControl
                  aria-label="Translation language"
                  value={lang}
                  onChange={(value) => changeLanguage(value as Lang)}
                  options={LANGS.map((item) => ({ value: item.id, label: item.label }))}
                />
              )}
              <div className="onboard-actions">
                <Button
                  size="lg"
                  onClick={() => {
                    if (step === 0) setOnboardStep(1);
                    else finishOnboarding();
                  }}
                >
                  {step === 0 ? "Choose a language" : "Follow Spotify"}
                </Button>
                <Button variant="ghost" size="lg" onClick={finishOnboarding}>
                  Skip
                </Button>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="stage">
      <div
        className="phone"
        data-theme={prefs.appearance === "dark" ? "dark" : undefined}
        style={{ ["--font-lyric" as string]: fontStack(prefs.font) }}
      >
        <section
          className={`screen${editLyrics ? " is-editing" : ""}${local ? " is-local" : ""}`}
          data-lyric-align={prefs.align}
          data-look={prefs.appearance}
          onKeyDown={(event) => {
            if (editLyrics && event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) finishEdit();
          }}
        >
          {prefs.visualizer && <Visualizer playing={playing && !local} />}
          {editLyrics ? (
            <header className="top is-edit">
              <div className="edit-title">
                <h1>Edit translation</h1>
                <p>{toFill.length ? `${fillable - toFill.length} of ${fillable} lines` : "Every line is translated"}</p>
              </div>
              <div className="top-end">
                {editChanged && (
                  <Button variant="ghost" onClick={undoEdits}>
                    Undo all
                  </Button>
                )}
                <Button ref={editToggle} variant="primary" onClick={finishEdit}>
                  Done
                </Button>
              </div>
            </header>
          ) : (
            <header className="top">
              <IconButton
                label="Settings"
                icon={<SettingsIcon />}
                variant="ghost"
                aria-haspopup="dialog"
                aria-expanded={settingsOpen}
                onClick={() => {
                  setSettingsPage("main");
                  setSavedItem(null);
                  setSettingsOpen(true);
                }}
              />
              <div className="top-end">
                {local && hasTiming && !loading && !error && (
                  <IconButton
                    icon={playing ? <PauseIcon /> : <PlayIcon />}
                    label={playing ? "Pause lyrics" : "Play lyrics"}
                    variant="ghost"
                    onClick={() => void togglePlay()}
                  />
                )}
                {song?.translation_kind === "human" && (
                  <IconButton
                    icon={showTranslation ? <EyeIcon /> : <EyeOffIcon />}
                    label={showTranslation ? "Hide translation" : "Show translation"}
                    pressed={showTranslation}
                    onClick={() => setShowTranslation((on) => !on)}
                  />
                )}
                {song && (
                  <IconButton
                    ref={editToggle}
                    icon={<PencilIcon />}
                    label="Edit translation"
                    onClick={startEdit}
                  />
                )}
                <IconButton
                  label="Lyrics options"
                  icon={<MoreIcon />}
                  variant="ghost"
                  aria-haspopup="dialog"
                  aria-expanded={optionsOpen}
                  onClick={() => {
                    setOptionsPage("main");
                    setSavedQuery("");
                    setOptionsOpen(true);
                  }}
                />
              </div>
            </header>
          )}
          {editLyrics && (
            <div className="edit-bar">
              <SegmentedControl
                aria-label="Translation editing"
                variant="tray"
                fullWidth
                value={editMode}
                onChange={(value) => {
                  setEditMode(value as "lines" | "paste");
                  setPasteError(null);
                  setMatchNote(null);
                  // The paste field is above the first line.
                  if (value === "paste") workRef.current?.scrollTo(0, 0);
                }}
                options={[
                  { value: "lines", label: "Line by line" },
                  { value: "paste", label: "Paste all" },
                ]}
              />
              {matchNote && (
                <p className="match-note" role="status">
                  {matchNote}
                </p>
              )}
            </div>
          )}

          <main
            className="work is-lyrics"
            id="work"
            ref={workRef}
            onWheel={pauseFollow}
            onTouchMove={pauseFollow}
            onScroll={resumeFollowIfCurrentVisible}
            tabIndex={0}
          >
            {loading && (
              <Loading label="Loading lyrics" className="load-stack">
                <Skeleton line width="88%" height={18} />
                <Skeleton line width="70%" height={18} />
                <Skeleton line width="80%" height={18} />
                <Skeleton line width="64%" height={18} />
              </Loading>
            )}

            {!loading && error && (
              <div className="error" role="alert">
                <p>{error}</p>
                <Button
                  onClick={() => void reloadLyrics()}
                >
                  Try again
                </Button>
                {savedTranslations.length > 0 && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setOptionsPage("saved");
                      setSavedQuery("");
                      setOptionsOpen(true);
                    }}
                  >
                    Use saved lyrics
                  </Button>
                )}
              </div>
            )}

            {!loading && !error && !song && (
              <EmptyState
                bare
                tall
                title={
                  !now
                    ? "Looking for Spotify"
                    : !now.available
                      ? "Spotify is not installed"
                      : !now.running
                        ? "Spotify is closed"
                        : now.track_id
                          ? "Loading the song in Spotify"
                          : "No song in Spotify"
                }
                text={
                  !now
                    ? "Handline is checking the Spotify app on this Mac."
                    : !now.available
                      ? "Install Spotify on this Mac. Handline follows the song playing there."
                      : !now.running
                        ? "Open Spotify and play a song. Handline follows that playhead."
                        : now.track_id
                          ? "Handline is looking up lyrics for the current Spotify song."
                          : "Play a song in Spotify to see its lyrics."
                }
                action={
                  <>
                    {!now?.running && now?.available && (
                      <Button onClick={() => void openSpotify()}>Open Spotify</Button>
                    )}
                    {!now?.track_id && savedTranslations.length > 0 && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setOptionsPage("saved");
                          setSavedQuery("");
                          setOptionsOpen(true);
                        }}
                      >
                        Browse saved songs
                      </Button>
                    )}
                  </>
                }
              />
            )}

            {!loading && !error && song && (
              <div className="now">
                {local && (
                  <div className="song-head">
                    <div className="song-copy">
                      <h1>{song.title}</h1>
                      {song.artist && (
                        <p>
                          <bdi>{song.artist}</bdi>
                        </p>
                      )}
                    </div>
                    {solo && now?.track_id && !editLyrics && (
                      <Button variant="secondary" onClick={followSpotify}>
                        Follow Spotify
                      </Button>
                    )}
                  </div>
                )}
                {editLyrics && editMode === "paste" && (
                  <div className="edit-panel">
                    <form
                      className="paste-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        matchPaste();
                      }}
                    >
                      <TextArea
                        label="Full translation"
                        hint={
                          geminiKey
                            ? "Gemini matches each pasted line to a lyric line. It does not rewrite the translation."
                            : "Each pasted line is matched to a lyric line. It replaces the translation below."
                        }
                        value={pasteText}
                        onChange={(e) => {
                          setPasteText(e.target.value);
                          if (pasteError) setPasteError(null);
                        }}
                        error={pasteError}
                        minRows={5}
                        maxRows={10}
                        expandable
                        onSubmitShortcut={() => matchPaste()}
                      />
                      <Button type="submit" disabled={matching}>
                        {matching ? "Matching lines" : "Match lines"}
                      </Button>
                    </form>
                  </div>
                )}
                <div
                  className="lines"
                  onFocus={(event) => {
                    const { line } = (event.target as HTMLElement).dataset;
                    if (line != null) editLineAt.current = Number(line);
                  }}
                >
                  {lyricLines.map((line, i) => {
                    const instrumental = isInstrumentalLyric(line.original);
                    const songIndex = line.songIndex;
                    return (
                    <div
                      key={`${line.time_ms}-${i}`}
                      className={`line${i === currentLine ? " is-now" : ""}${i < currentLine ? " is-past" : ""}${i > currentLine ? " is-upcoming" : ""}${instrumental ? " is-instrumental" : ""}`}
                      style={{
                        ["--away" as string]:
                          editLyrics || currentLine < 0 ? 0 : Math.abs(i - currentLine),
                      }}
                      ref={(el) => {
                        lineRefs.current[i] = el;
                      }}
                    >
                      <button
                        type="button"
                        className="line-seek"
                        aria-label={instrumental ? "Instrumental" : undefined}
                        onClick={() => {
                          if (following && line.time_ms != null) seek((line.time_ms + offsetMs) / 1000);
                        }}
                      >
                        <LyricWords line={line} positionMs={following ? positionMs : -1} active={i === currentLine} />
                      </button>
                      {editLyrics && editMode === "lines" && songIndex != null && !instrumental ? (
                        <LineField
                          kind="tr"
                          className="line-field"
                          index={songIndex}
                          label={`Translation for line ${songIndex + 1}`}
                          placeholder="Add a translation"
                          value={song.lines[songIndex]?.translation || ""}
                          onChange={(text) => editLine(songIndex, text)}
                          onKeyDown={onEditKey}
                        />
                      ) : (
                        (showTranslation || editLyrics) &&
                        !instrumental &&
                        line.translation &&
                        song.translation_kind === "human" && (
                          <p className="tr" dir="auto">
                            {line.translation}
                          </p>
                        )
                      )}
                    </div>
                    );
                  })}
                </div>
                <p className="credit" dir="auto">
                  {translationNote}
                </p>
              </div>
            )}
          </main>

          {(song || live?.track_id) && !loading && !local && playbackError && (
            <p className="playback-error" role="alert">
              {playbackError}
            </p>
          )}
          {(song || live?.track_id) && !loading && !local && !editLyrics && (
            <div className="player">
              <div className="player-main">
                <Cover src={live?.cover_url || song?.cover_url || null} size="player" />
                <div className="player-copy">
                  <div className="player-title">
                    <h1 title={song?.title || live?.title || undefined}>{song?.title || live?.title}</h1>
                    <IconButton
                      label="Share song"
                      icon={<ShareIcon />}
                      variant="ghost"
                      disabled={!song && !live?.title}
                      onClick={() => void shareSong()}
                    />
                  </div>
                  <p title={song?.artist || live?.artist || undefined}>
                    <bdi>{song?.artist || live?.artist}</bdi>
                  </p>
                  {shareNote && (
                    <p className="share-note" role="status">
                      {shareNote}
                    </p>
                  )}
                  <input
                    className="scrub"
                    type="range"
                    min={0}
                    max={playDur || 1}
                    step={0.1}
                    value={Math.min(position, playDur || 0)}
                    aria-label="Playback position"
                    disabled={!live?.track_id}
                    onChange={(e) => seek(Number(e.target.value))}
                  />
                  <div className="player-times">
                    <span className="time">{fmt(position)}</span>
                    <span className="time">{`- ${fmt(Math.max(0, (playDur || 0) - position))}`}</span>
                  </div>
                </div>
              </div>
              <div className="player-controls">
                <button
                  type="button"
                  className="skip-btn"
                  aria-label="Previous song"
                  disabled={!live?.available}
                  onClick={() => void skipTrack("previous")}
                >
                  <PrevIcon />
                </button>
                <PlayButton
                  playing={playing}
                  disabled={!live?.available}
                  onClick={() => void togglePlay()}
                />
                <button
                  type="button"
                  className="skip-btn"
                  aria-label="Next song"
                  disabled={!live?.available}
                  onClick={() => void skipTrack("next")}
                >
                  <NextIcon />
                </button>
              </div>
            </div>
          )}
          {editLyrics && editMode === "lines" && song && (elsewhere || hasTiming || toFill.length > 0) && (
            <div className="edit-dock">
              {elsewhere ? (
                <p role="status">Spotify moved on to {live?.title}. Its lyrics open when you press Done.</p>
              ) : (
                hasTiming && (
                  <>
                    <IconButton
                      icon={playing ? <PauseIcon /> : <PlayIcon />}
                      label={playing ? "Pause" : "Play"}
                      onClick={() => void togglePlay()}
                    />
                    <Button variant="ghost" onClick={replayLine}>
                      Replay line
                    </Button>
                  </>
                )
              )}
              {toFill.length > 0 && (
                <Button variant="ghost" className="edit-next" onClick={nextEmpty}>
                  Next empty
                </Button>
              )}
            </div>
          )}
        </section>

        <Dialog
          contained
          open={optionsOpen}
          onOpenChange={setOptionsOpen}
          title={optionsPage === "saved" ? "Saved lyrics" : "Lyrics options"}
          description={
            optionsPage === "main" && (song || live?.title)
              ? [song?.title || live?.title, song?.artist || live?.artist].filter(Boolean).join(" · ")
              : undefined
          }
          actions={
            optionsPage === "main" && !solo && live?.track_id ? (
              <IconButton label="Reload lyrics" icon={<ReloadIcon />} variant="ghost" onClick={() => void reloadLyrics()} />
            ) : undefined
          }
          leading={
            optionsPage === "saved" ? (
              <IconButton
                label="Back"
                icon={<BackIcon />}
                variant="ghost"
                onClick={() => {
                  setOptionsPage("main");
                  setSavedQuery("");
                }}
              />
            ) : undefined
          }
        >
          <div className="menu-sheet" {...optionsSheet}>
            {optionsPage === "saved" ? (
              <SavedLyricsMenu
                items={savedTranslations}
                query={savedQuery}
                onQueryChange={setSavedQuery}
                sourceName={sourceName}
                current={song}
                disabled={loading}
                note={
                  !live?.track_id
                    ? "Open a saved song to read it or play through its timing. This works without Spotify or a connection."
                    : error
                      ? "Lyrics did not load. Choose a saved song to use for this track."
                      : "Use a saved song's lyrics for this track."
                }
                onChoose={(item) => void useSavedLyrics(item)}
              />
            ) : (
              <>
                {solo && now?.track_id && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setOptionsOpen(false);
                      followSpotify();
                    }}
                  >
                    Follow Spotify
                  </Button>
                )}
                <section className="menu-block">
                  <div className="menu-block-head">
                    <h2>Lyric timing</h2>
                    <Button variant="ghost" disabled={!song || offsetMs === 0} onClick={() => changeOffset(0)}>
                      Reset
                    </Button>
                  </div>
                  <div className="offset-row" role="group" aria-label="Lyric timing">
                    <Button
                      variant="secondary"
                      disabled={!song || offsetMs <= -MAX_OFFSET_MS}
                      onClick={() => changeOffset(offsetMs - 100)}
                    >
                      Earlier
                    </Button>
                    <output className="offset-value">{formatOffset(offsetMs)}</output>
                    <Button
                      variant="secondary"
                      disabled={!song || offsetMs >= MAX_OFFSET_MS}
                      onClick={() => changeOffset(offsetMs + 100)}
                    >
                      Later
                    </Button>
                  </div>
                  <p className="menu-note">
                    {song
                      ? "If lines appear before they are sung, choose Later. Saved for this song."
                      : "Play a song to shift its lyric timing."}
                  </p>
                </section>
                <section className="menu-block">
                  <MenuNavRow
                    nav="saved"
                    label="Saved lyrics"
                    meta={savedInUse ? "In use for this song" : savedCount(savedTranslations.length)}
                    on={Boolean(savedInUse)}
                    onOpen={() => setOptionsPage("saved")}
                  />
                  {savedInUse && song?.translation_kind !== "human" && (
                    <p className="menu-note">
                      {savedInUse.language && savedInUse.language !== lang
                        ? `The saved translation is in ${langName(savedInUse.language)}, so it is hidden while the translation language is ${langName(lang)}.`
                        : "The saved translation could not be shown with these lyrics."}
                    </p>
                  )}
                </section>
                {!solo && (
                  <section className="menu-block">
                    <h2>Lyric source</h2>
                    <MenuRadioList
                      label="Lyric source"
                      value={savedInUse ? "" : preferredSource}
                      onChange={changeSource}
                      options={SOURCES.map((item) => {
                        if (item.id === "auto") {
                          return {
                            value: item.id,
                            label: item.label,
                            detail: song && !savedInUse
                              ? `${sourceName(song.source)} · ${timingLabel({ ...song, available: true }, false)}`
                              : "Prefers word timing",
                          };
                        }
                        const info = sourceTimings.find((row) => row.source === item.id);
                        return {
                          value: item.id,
                          label: item.label,
                          detail: !live?.title
                            ? ""
                            : timingFailed
                              ? "Could not check"
                              : timingLabel(info, timingLoading),
                          muted: Boolean(live?.title) && !timingLoading && !timingFailed && !info?.available,
                        };
                      })}
                    />
                    {song && (
                      <p className="menu-note">
                        {savedInUse
                          ? "Choose a source to use its lyrics instead. Your saved lyrics are kept."
                          : preferredSource !== "auto" && song.source !== preferredSource
                          ? `Showing ${sourceName(song.source)}. This choice is saved for this song.`
                          : "This choice is saved for this song."}
                      </p>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        </Dialog>

        <Dialog
          contained
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          title={
            settingsPage === "saved-detail"
              ? savedItem?.title || "Saved translation"
              : settingsPage === "saved"
                ? "Saved translations"
                : settingsPage === "font"
                  ? "Font"
                  : "Settings"
          }
          description={settingsPage === "saved-detail" ? savedItem?.artist || undefined : undefined}
          leading={
            settingsPage !== "main" ? (
              <IconButton
                label="Back"
                icon={<BackIcon />}
                variant="ghost"
                onClick={() => {
                  if (settingsPage === "saved-detail") {
                    setSettingsPage("saved");
                    setSavedItem(null);
                    setSavedTranslations(listSavedTranslations());
                    return;
                  }
                  setSettingsPage("main");
                }}
              />
            ) : undefined
          }
        >
          <div className="menu-sheet" {...settingsSheet}>
            {settingsPage === "saved" && (
              <SavedTranslationsPage
                items={savedTranslations}
                sourceName={sourceName}
                langName={langName}
                currentSong={song}
                query={translationsQuery}
                onQueryChange={setTranslationsQuery}
                onOpen={(item) => {
                  setSavedItem(item);
                  setSettingsPage("saved-detail");
                }}
                onImported={() => {
                  setSavedTranslations(listSavedTranslations());
                  if (soloRef.current) {
                    showSaved(soloRef.current.key);
                    return;
                  }
                  if (!song) return;
                  const saved = findSavedTranslationForSong({
                    ...song,
                    title: nowRef.current?.title || song.title,
                    artist: nowRef.current?.artist || song.artist,
                    track_id: nowRef.current?.track_id,
                  });
                  if (!saved) return;
                  setSong(songForLanguage(applySavedTranslation(song, saved), langRef.current));
                }}
                onDeleted={savedDeleted}
              />
            )}
            {settingsPage === "saved-detail" && savedItem && (
              <SavedTranslationDetail
                item={savedItem}
                view={savedView}
                onViewChange={(view) => {
                  setSavedView(view);
                  writeSavedView(view);
                }}
                onOpenLyrics={() => void openSavedSong(savedItem)}
                onEdited={(source, id) => {
                  setSavedTranslations(listSavedTranslations());
                  if (soloRef.current) {
                    if (soloRef.current.key === translationKey({ source, id })) showSaved(soloRef.current.key);
                    return;
                  }
                  const key = translationKey({ source, id });
                  if (!song || song.saved_key !== key) return;
                  const saved = readSavedTranslationByKey(key);
                  if (saved) setSong(songForLanguage(applySavedTranslation(song, saved), langRef.current));
                }}
                onDeleted={() => {
                  setSavedItem(null);
                  setSettingsPage("saved");
                  savedDeleted([savedItem.key]);
                }}
              />
            )}
            {settingsPage === "font" && (
              <FontMenu
                value={prefs.font}
                line={lyricLines[currentLine] ?? lyricLines.find((line) => line.translation) ?? null}
                onChange={(font) => changePrefs({ font })}
              />
            )}
            {settingsPage === "main" && (
              <>
                <section className="menu-block">
                  <h2>Translation language</h2>
                  <SegmentedControl
                    aria-label="Translation language"
                    variant="tray"
                    fullWidth
                    value={lang}
                    onChange={(value) => changeLanguage(value as Lang)}
                    options={LANGS.map((item) => ({ value: item.id, label: item.label }))}
                  />
                </section>
                <MenuNavRow
                  nav="saved"
                  label="Saved translations"
                  meta={savedCount(savedTranslations.length)}
                  onOpen={() => {
                    setSavedTranslations(listSavedTranslations());
                    setTranslationsQuery("");
                    setSettingsPage("saved");
                  }}
                />
                <section className="menu-block">
                  <h2>Display</h2>
                  <MenuNavRow
                    nav="font"
                    label="Font"
                    meta={fontInfo(prefs.font).name}
                    onOpen={() => setSettingsPage("font")}
                  />
                  <div className="menu-setting">
                    <span className="menu-setting-label">Alignment</span>
                    <SegmentedControl
                      aria-label="Lyric alignment"
                      variant="tray"
                      fullWidth
                      value={prefs.align}
                      onChange={(value) => changePrefs({ align: value as Prefs["align"] })}
                      options={[
                        { value: "start", label: "Left" },
                        { value: "center", label: "Center" },
                        { value: "end", label: "Right" },
                      ]}
                    />
                  </div>
                  <div className="menu-setting">
                    <span className="menu-setting-label">Appearance</span>
                    <SegmentedControl
                      aria-label="Appearance"
                      variant="tray"
                      fullWidth
                      value={prefs.appearance}
                      onChange={(value) => changePrefs({ appearance: value as Prefs["appearance"] })}
                      options={[
                        { value: "cover", label: "Cover" },
                        { value: "light", label: "Light" },
                        { value: "dark", label: "Dark" },
                      ]}
                    />
                  </div>
                  <Switch
                    placement="end"
                    label="Background visualizer"
                    description="Follows the song playing in Spotify."
                    checked={prefs.visualizer}
                    onChange={(e) => changePrefs({ visualizer: e.target.checked })}
                  />
                </section>
                <section className="menu-block">
                  <h2>Gemini matching</h2>
                  <TextField
                    label="Gemini API key"
                    hint="Used only to assign pasted lines to lyric lines. Handline does not machine-translate."
                    type="password"
                    autoComplete="off"
                    value={geminiKey}
                    onChange={(e) => {
                      setGeminiKey(e.target.value);
                      writeGeminiKey(e.target.value);
                    }}
                  />
                </section>
              </>
            )}
          </div>
        </Dialog>
      </div>
    </div>
  );
}

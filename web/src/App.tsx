import { useEffect, useMemo, useRef, useState } from "react";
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
  clearSavedOverride,
  findSavedTranslationForSong,
  listSavedTranslations,
  completeMatchedLines,
  matchPastedTranslation,
  readGeminiKey,
  readSavedTranslationByKey,
  rememberSavedMeta,
  rememberSavedTrack,
  songFromSaved,
  translationKey,
  withLineTranslation,
  writeGeminiKey,
  writeSavedOverride,
  writeSavedTranslation,
  type SavedTranslationSummary,
} from "./translate";
import {
  SavedSettingsRow,
  SavedTranslationDetail,
  SavedTranslationsPage,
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
import { Visualizer } from "./Visualizer";
import { Switch } from "./components/ui/switch";
import type { Lang, LyricLine, NowPlaying, Song, SourceTiming } from "./types";

const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "zh", label: "Chinese" },
  { id: "ja", label: "Japanese" },
  { id: "ko", label: "Korean" },
];

const SOURCES: { id: string; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "netease", label: "NetEase" },
  { id: "qq", label: "QQ Music" },
  { id: "kugou", label: "Kugou" },
  { id: "lrclib", label: "LRCLIB" },
];

function langName(code: string) {
  return LANGS.find((l) => l.id === code)?.label || (code === "und" ? "another language" : code);
}

function sourceName(source: string) {
  if (source === "upload") return "Upload";
  return SOURCES.find((item) => item.id === source)?.label || source;
}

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

function fmt(secs: number) {
  const s = Math.max(0, Math.floor(secs || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function lastTime(song: Song) {
  const t = [...song.lines].reverse().find((l) => l.time_ms != null);
  return t?.time_ms != null ? t.time_ms / 1000 + 4 : 30;
}

function timingLabel(info: SourceTiming | undefined, loading: boolean) {
  if (loading && !info) return "Checking timing";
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

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5 9.5 17 19 7" />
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
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.6v2.1M12 18.3v2.1M4.9 7.1l1.8 1.1M17.3 15.8l1.8 1.1M4.9 16.9l1.8-1.1M17.3 8.2l1.8-1.1" />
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
  const [showTranslation, setShowTranslation] = useState(true);
  const [followLyrics, setFollowLyrics] = useState(true);
  const [editLyrics, setEditLyrics] = useState(false);
  const [editMode, setEditMode] = useState<"lines" | "paste">("lines");
  const [pasteText, setPasteText] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [matchNote, setMatchNote] = useState<string | null>(null);
  const [matching, setMatching] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs());
  const [offsetMs, setOffsetMs] = useState(0);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const coverTheme = useRef<PlayerTheme>(FALLBACK);
  const [savedTranslations, setSavedTranslations] = useState<SavedTranslationSummary[]>([]);
  const [settingsPage, setSettingsPage] = useState<"main" | "saved" | "saved-detail">("main");
  const [savedItem, setSavedItem] = useState<SavedTranslationSummary | null>(null);
  const [savedView, setSavedView] = useState<SavedView>(() => readSavedView());
  const [geminiKey, setGeminiKey] = useState(() => readGeminiKey());
  const [sourceTimings, setSourceTimings] = useState<SourceTiming[]>([]);
  const [timingLoading, setTimingLoading] = useState(false);
  const workRef = useRef<HTMLElement | null>(null);
  const nowRef = useRef<NowPlaying | null>(null);
  const sourceRef = useRef(preferredSource);
  const loadingTrack = useRef("");
  const loadSeq = useRef(0);
  const clockRef = useRef({ position: 0, at: 0, playing: false });
  const lineRefs = useRef<(HTMLElement | null)[]>([]);
  const lastLine = useRef(-1);
  const followRef = useRef(true);
  const editRef = useRef(false);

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
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const next = await api<NowPlaying>("/api/now", undefined, 8000);
        if (cancelled) return;
        setNow(next);
        setPlaying(next.playing);
        clockRef.current = { position: next.position_secs, at: performance.now(), playing: next.playing };
        setPosition((prev) => {
          if (!next.playing) return next.position_secs;
          return Math.abs(prev - next.position_secs) > 0.45 ? next.position_secs : prev;
        });
        if (next.duration_secs) setAudioDuration(next.duration_secs);
        if (next.track_id && next.title && next.track_id !== loadingTrack.current) {
          loadingTrack.current = next.track_id;
          const source = readSongSource(next.track_id);
          setPreferredSource(source);
          sourceRef.current = source;
          void loadSpotifyTrack(next, source);
        }
      } catch {
        if (!cancelled) setPlaybackError("Spotify could not be read. Open Spotify and try again.");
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
        setPosition(clock.position + (performance.now() - clock.at) / 1000);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const syncedToSpotify = Boolean(song && now?.track_id);
  const lyricPosition = syncedToSpotify ? position : 0;
  const lyricMs = lyricPosition * 1000 - offsetMs;

  const currentLine = useMemo(() => {
    if (!song || !syncedToSpotify) return -1;
    let current = -1;
    song.lines.forEach((line, i) => {
      if (line.time_ms != null && line.time_ms <= lyricMs) current = i;
    });
    return current;
  }, [song, lyricMs, syncedToSpotify]);

  useEffect(() => {
    if (editLyrics || !followLyrics || currentLine < 0 || currentLine === lastLine.current) return;
    lastLine.current = currentLine;
    const el = lineRefs.current[currentLine];
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }, [currentLine, followLyrics, editLyrics]);

  useEffect(() => {
    const cover = now?.cover_url || song?.cover_url || null;
    let cancelled = false;
    void themeFromCover(cover).then((theme) => {
      if (cancelled) return;
      coverTheme.current = theme;
      applyLook(prefs.appearance, theme);
    });
    return () => {
      cancelled = true;
    };
  }, [song?.cover_url, now?.cover_url]);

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
    if (!optionsOpen || !now?.title) return;
    let cancelled = false;
    setTimingLoading(true);
    const params = new URLSearchParams({
      title: now.title,
      artist: now.artist,
    });
    if (now.duration_secs) params.set("duration", String(now.duration_secs));
    api<SourceTiming[]>(`/api/lyrics/sources?${params}`)
      .then((rows) => {
        if (!cancelled) setSourceTimings(rows);
      })
      .catch(() => {
        if (!cancelled) setSourceTimings([]);
      })
      .finally(() => {
        if (!cancelled) setTimingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [optionsOpen, now?.title, now?.artist, now?.duration_secs]);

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

  async function loadSpotifyTrack(next: NowPlaying, source = sourceRef.current) {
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
      if (source && source !== "auto") params.set("source", source);
      const saved = findSavedTranslationForSong({
        title: next.title,
        artist: next.artist,
        track_id: next.track_id,
      });
      let fetched: Song | null = null;
      if (saved?.source && saved.id) {
        try {
          fetched =
            saved.source === "upload"
              ? songFromSaved(saved, next)
              : await api<Song>(
                  `/api/lyrics?${new URLSearchParams({ source: saved.source, id: saved.id })}`,
                  undefined,
                  30000,
                );
        } catch {
          fetched = songFromSaved(saved, next);
        }
        if (fetched && saved.source !== "upload") {
          setPreferredSource(saved.source);
          sourceRef.current = saved.source;
        }
      }
      if (!fetched) fetched = await api<Song>(`/api/lyrics?${params}`, undefined, 30000);
      if (seq !== loadSeq.current) return;
      const songNext = applySavedTranslation(fetched, saved);
      if (saved && savedMatchesNow(saved, next)) rememberSavedTrack(saved, next.track_id);
      if (next.title) songNext.title = next.title;
      if (next.artist) songNext.artist = next.artist;
      if (next.cover_url) songNext.cover_url = next.cover_url;
      if (!songNext.duration_secs && next.duration_secs) songNext.duration_secs = next.duration_secs;
      if (!songNext.album && next.album) songNext.album = next.album;
      setSong(songNext);
      setEditLyrics(false);
      editRef.current = false;
      setPasteText("");
      setPasteError(null);
      setMatchNote(null);
      resumeFollow();
    } catch {
      if (seq !== loadSeq.current) return;
      setError(
        source && source !== "auto"
          ? `Lyrics could not be loaded from ${sourceName(source)}.`
          : "Lyrics could not be loaded for the song in Spotify.",
      );
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }

  async function skipTrack(direction: "previous" | "next") {
    try {
      setPlaybackError(null);
      const next = await api<NowPlaying>(`/api/now/${direction}`, { method: "POST" });
      setNow(next);
      setPlaying(next.playing);
      clockRef.current = { position: next.position_secs, at: performance.now(), playing: next.playing };
      setPosition(next.position_secs);
    } catch {
      setPlaybackError(
        direction === "next"
          ? "Spotify could not skip to the next song."
          : "Spotify could not go to the previous song.",
      );
    }
  }

  async function togglePlay() {
    try {
      setPlaybackError(null);
      const next = await api<NowPlaying>(playing ? "/api/now/pause" : "/api/now/play", { method: "POST" });
      setNow(next);
      setPlaying(next.playing);
      clockRef.current = { position: next.position_secs, at: performance.now(), playing: next.playing };
      setPosition(next.position_secs);
    } catch {
      setPlaybackError("Spotify could not be controlled. Open Spotify and try again.");
    }
  }

  function seek(secs: number) {
    const dur = audioDuration || song?.duration_secs || 0;
    const next = Math.max(0, Math.min(dur || secs, secs));
    setPosition(next);
    resumeFollow();
    void api<NowPlaying>(`/api/now/seek?position=${encodeURIComponent(String(next))}`, { method: "POST" })
      .then((state) => {
        setNow(state);
        setPlaying(state.playing);
        clockRef.current = { position: state.position_secs, at: performance.now(), playing: state.playing };
        setPosition(state.position_secs);
      })
      .catch(() => {
        setPlaybackError("Spotify could not seek. Open Spotify and try again.");
      });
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

  function keepTranslation(next: Song) {
    setSong(next);
    writeSavedTranslation(next, lang, nowRef.current?.track_id);
    setSavedTranslations(listSavedTranslations());
    setShowTranslation(true);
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
      const filled = completeMatchedLines(song.lines, pasteText, remote.lines, {
        title: song.title,
        artist: song.artist,
      });
      const matched = filled.filter(Boolean).length;
      keepTranslation(applyMatchedLines(song, filled, lang));
      setMatchNote(`Matched ${matched} of ${song.lines.length} lines. Edit any line that landed in the wrong place.`);
      setEditMode("lines");
    } catch {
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
    localStorage.setItem("handline.lang", next);
  }

  function changePrefs(next: Partial<Prefs>) {
    setPrefs((prev) => ({ ...prev, ...next }));
  }

  function changeOffset(next: number) {
    if (!song) return;
    const clamped = Math.max(-15000, Math.min(15000, Math.round(next)));
    setOffsetMs(clamped);
    writeSongOffset(song, clamped);
    lastLine.current = -1;
  }

  async function shareSong() {
    const title = song?.title || now?.title;
    const artist = song?.artist || now?.artist;
    if (!title) {
      setShareNote("Play a song in Spotify to share it.");
      return;
    }
    const track = now?.track_id?.startsWith("spotify:track:")
      ? now.track_id.slice("spotify:track:".length)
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
      clearSavedOverride(current.track_id);
      writeSongSource(current.track_id, next);
      loadingTrack.current = current.track_id;
      void loadSpotifyTrack(current, next);
    }
  }

  async function useSavedLyrics(item: SavedTranslationSummary) {
    const current = nowRef.current;
    if (!current?.track_id) return;
    const saved = readSavedTranslationByKey(item.key);
    if (!saved?.source || !saved.id) return;
    writeSavedOverride(current.track_id, item.key);
    if (savedMatchesNow(saved, current)) rememberSavedTrack(saved, current.track_id);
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
      const songNext = applySavedTranslation(fetched, saved);
      if (current.title) songNext.title = current.title;
      if (current.artist) songNext.artist = current.artist;
      if (current.cover_url) songNext.cover_url = current.cover_url;
      if (!songNext.duration_secs && current.duration_secs) songNext.duration_secs = current.duration_secs;
      if (!songNext.album && current.album) songNext.album = current.album;
      if (saved.source !== "upload") {
        setPreferredSource(saved.source);
        sourceRef.current = saved.source;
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

  const translationNote = !song
    ? ""
    : song.translation_kind !== "human"
      ? "No human translation was found for this song."
      : song.translator === "Your translation"
        ? "Your translation"
        : song.translation_language && song.translation_language !== lang && song.translation_language !== "und"
          ? `Human translation found in ${langName(song.translation_language)}, not ${langName(lang)}.`
          : song.translator || "Human translation";

  const playDur = now?.duration_secs || audioDuration || (song ? song.duration_secs || lastTime(song) : 0);
  const positionMs = lyricMs;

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
      <div className="phone">
        <section
          className={`screen${editLyrics ? " is-editing" : ""}`}
          data-lyric-font={prefs.font}
          data-lyric-align={prefs.align}
          data-look={prefs.appearance}
        >
          {prefs.visualizer && <Visualizer playing={playing} />}
          <header className="top">
            <IconButton label="Settings" icon={<SettingsIcon />} variant="ghost" onClick={() => setSettingsOpen(true)} />
            <div className="top-end">
              {song?.translation_kind === "human" && !editLyrics && (
                <IconButton
                  icon={showTranslation ? <EyeIcon /> : <EyeOffIcon />}
                  label={showTranslation ? "Hide translation" : "Show translation"}
                  pressed={showTranslation}
                  onClick={() => setShowTranslation((on) => !on)}
                />
              )}
              {song && (
                <IconButton
                  icon={editLyrics ? <CheckIcon /> : <PencilIcon />}
                  label={editLyrics ? "Done editing" : "Edit translation"}
                  pressed={editLyrics}
                  onClick={() => {
                    setPasteError(null);
                    if (editLyrics) {
                      setEditLyrics(false);
                      editRef.current = false;
                      resumeFollow();
                    } else {
                      pauseFollow();
                      editRef.current = true;
                      setEditLyrics(true);
                      setShowTranslation(true);
                    }
                  }}
                />
              )}
              <IconButton label="Lyrics options" icon={<MoreIcon />} variant="ghost" onClick={() => setOptionsOpen(true)} />
            </div>
          </header>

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
                  onClick={() => {
                    setError(null);
                    const current = nowRef.current;
                    if (current?.track_id) {
                      loadingTrack.current = current.track_id;
                      void loadSpotifyTrack(current, readSongSource(current.track_id));
                    }
                  }}
                >
                  Try again
                </Button>
                {savedTranslations.length > 0 && (
                  <Button variant="secondary" onClick={() => setOptionsOpen(true)}>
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
                action={!now?.running && now?.available ? <Button onClick={() => void openSpotify()}>Open Spotify</Button> : undefined}
              />
            )}

            {!loading && !error && song && (
              <div className="now">
                {editLyrics && (
                  <div className="edit-panel">
                    <SegmentedControl
                      aria-label="Translation editing"
                      value={editMode}
                      onChange={(value) => {
                        setEditMode(value as "lines" | "paste");
                        setPasteError(null);
                      }}
                      options={[
                        { value: "lines", label: "Line by line" },
                        { value: "paste", label: "Paste" },
                      ]}
                    />
                    {editMode === "paste" && (
                      <form
                        className="paste-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          matchPaste();
                        }}
                      >
                        <TextArea
                          label="Full translation"
                          hint="Paste the translation. Gemini assigns each pasted line to a lyric line and does not rewrite the translation."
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
                    )}
                    {matchNote && (
                      <p className="match-note" role="status">
                        {matchNote}
                      </p>
                    )}
                  </div>
                )}
                <div className="lines">
                  {song.lines.map((line, i) => (
                    <div
                      key={`${line.time_ms}-${i}`}
                      className={`line${i === currentLine ? " is-now" : ""}${i < currentLine ? " is-past" : ""}${i > currentLine ? " is-upcoming" : ""}`}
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
                        onClick={() => {
                          if (syncedToSpotify && line.time_ms != null) seek((line.time_ms + offsetMs) / 1000);
                        }}
                      >
                        <LyricWords line={line} positionMs={syncedToSpotify ? positionMs : -1} active={i === currentLine} />
                      </button>
                      {editLyrics && editMode === "lines" ? (
                        <label className="line-edit">
                          <span className="sr-only">{`Translation for line ${i + 1}`}</span>
                          <textarea
                            value={line.translation || ""}
                            onChange={(e) => editLine(i, e.target.value)}
                            dir="auto"
                            autoComplete="off"
                            spellCheck={false}
                            rows={2}
                          />
                        </label>
                      ) : (
                        (showTranslation || editLyrics) &&
                        line.translation &&
                        song.translation_kind === "human" && (
                          <p className="tr" dir="auto">
                            {line.translation}
                          </p>
                        )
                      )}
                    </div>
                  ))}
                </div>
                <p className="credit">{translationNote}</p>
              </div>
            )}
          </main>

          {(song || now?.track_id) && !loading && playbackError && (
            <p className="playback-error" role="alert">
              {playbackError}
            </p>
          )}
          {(song || now?.track_id) && !loading && (
            <div className="player">
              <div className="player-main">
                <Cover src={now?.cover_url || song?.cover_url || null} size="player" />
                <div className="player-copy">
                  <h1 title={song?.title || now?.title || undefined}>{song?.title || now?.title}</h1>
                  <p title={song?.artist || now?.artist || undefined}>
                    <bdi>{song?.artist || now?.artist}</bdi>
                  </p>
                  <input
                    className="scrub"
                    type="range"
                    min={0}
                    max={playDur || 1}
                    step={0.1}
                    value={Math.min(position, playDur || 0)}
                    aria-label="Playback position"
                    disabled={!now?.track_id}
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
                  disabled={!now?.available}
                  onClick={() => void skipTrack("previous")}
                >
                  <PrevIcon />
                </button>
                <PlayButton playing={playing} disabled={!now?.available} onClick={togglePlay} />
                <button
                  type="button"
                  className="skip-btn"
                  aria-label="Next song"
                  disabled={!now?.available}
                  onClick={() => void skipTrack("next")}
                >
                  <NextIcon />
                </button>
              </div>
            </div>
          )}
        </section>

        <Dialog
          contained
          open={optionsOpen}
          onOpenChange={setOptionsOpen}
          title="Lyrics options"
          description="Choose a lyric source, use saved lyrics, shift timing, or share this song"
        >
          <div className="menu-sheet">
            {(song || now) && (
              <div className="menu-song">
                <Cover src={now?.cover_url || song?.cover_url || null} size="md" />
                <div className="song-copy">
                  <strong>{song?.title || now?.title}</strong>
                  <span>{song?.artist || now?.artist}</span>
                </div>
              </div>
            )}
            <section className="menu-block">
              <h2>Lyric source</h2>
              <div className="menu-choices" role="radiogroup" aria-label="Lyric source">
                {SOURCES.map((item) => {
                  const info =
                    item.id === "auto"
                      ? song
                        ? {
                            source: song.source,
                            available: true,
                            synced: song.synced,
                            word_synced: song.word_synced,
                          }
                        : undefined
                      : sourceTimings.find((row) => row.source === item.id);
                  const detail =
                    item.id === "auto"
                      ? song
                        ? `${sourceName(song.source)} · ${timingLabel(info, false)}`
                        : "Picks a source with a human translation"
                      : timingLabel(info, timingLoading);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`menu-choice${preferredSource === item.id ? " is-on" : ""}`}
                      role="radio"
                      aria-checked={preferredSource === item.id}
                      onClick={() => changeSource(item.id)}
                    >
                      <span>{item.label}</span>
                      <span className="menu-choice-meta">{detail}</span>
                    </button>
                  );
                })}
              </div>
              {song && (
                <p className="menu-note">
                  This choice is saved for this song. Showing {sourceName(song.source)}
                </p>
              )}
            </section>
            <section className="menu-block">
              <h2>Saved lyrics</h2>
              <p className="menu-note">
                {!now?.track_id
                  ? "Play a song to use saved lyrics for it."
                  : error
                    ? "Lyrics did not load. Choose a saved song to use for this track."
                    : "Use a saved song's lyrics for this track."}
              </p>
              {savedTranslations.length ? (
                <div className="menu-choices">
                  {savedTranslations.map((item) => {
                    const on = Boolean(song && song.source === item.source && song.id === item.id);
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className={`menu-choice${on ? " is-on" : ""}`}
                        disabled={!now?.track_id || loading}
                        onClick={() => void useSavedLyrics(item)}
                      >
                        <span>{item.title}</span>
                        <span className="menu-choice-meta">
                          {[
                            item.artist,
                            sourceName(item.source),
                            `${item.lineCount} ${item.lineCount === 1 ? "line" : "lines"}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="menu-note">No saved lyrics yet.</p>
              )}
            </section>
            <section className="menu-block">
              <h2>Lyric timing</h2>
              <p className="menu-note">
                {song
                  ? `This song is shifted by ${formatOffset(offsetMs)}. Positive values delay the lyrics.`
                  : "Play a song to shift its lyric timing."}
              </p>
              <div className="offset-row">
                <Button variant="secondary" disabled={!song} onClick={() => changeOffset(offsetMs - 100)}>
                  Earlier
                </Button>
                <span className="offset-value">{formatOffset(offsetMs)}</span>
                <Button variant="secondary" disabled={!song} onClick={() => changeOffset(offsetMs + 100)}>
                  Later
                </Button>
              </div>
              <Button variant="ghost" disabled={!song || offsetMs === 0} onClick={() => changeOffset(0)}>
                Reset timing
              </Button>
            </section>
            <section className="menu-block">
              <h2>Share</h2>
              <Button onClick={() => void shareSong()} disabled={!song && !now?.title}>
                Share song
              </Button>
              {shareNote && (
                <p className="menu-note" role="status">
                  {shareNote}
                </p>
              )}
            </section>
          </div>
        </Dialog>

        <Dialog
          contained
          open={settingsOpen}
          onOpenChange={(open) => {
            setSettingsOpen(open);
            if (!open) {
              setSettingsPage("main");
              setSavedItem(null);
            }
          }}
          title={
            settingsPage === "saved-detail"
              ? savedItem?.title || "Saved translation"
              : settingsPage === "saved"
                ? "Saved translations"
                : "Settings"
          }
          description={
            settingsPage === "saved" || settingsPage === "saved-detail"
              ? undefined
              : "Choose language, type, appearance, saved translations, and Gemini matching"
          }
          leading={
            settingsPage === "saved" || settingsPage === "saved-detail" ? (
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
          <div className="menu-sheet">
            {settingsPage === "saved" && (
              <SavedTranslationsPage
                items={savedTranslations}
                sourceName={sourceName}
                langName={langName}
                currentSong={song}
                onOpen={(item) => {
                  setSavedItem(item);
                  setSettingsPage("saved-detail");
                }}
                onImported={() => {
                  setSavedTranslations(listSavedTranslations());
                  if (!song) return;
                  const saved = findSavedTranslationForSong({
                    ...song,
                    title: nowRef.current?.title || song.title,
                    artist: nowRef.current?.artist || song.artist,
                    track_id: nowRef.current?.track_id,
                  });
                  if (!saved) return;
                  setSong(applySavedTranslation(song, saved));
                }}
                onDeleted={(keys) => {
                  setSavedTranslations(listSavedTranslations());
                  if (!song) return;
                  if (!keys.includes(translationKey(song))) return;
                  const current = nowRef.current;
                  if (current?.track_id) {
                    loadingTrack.current = current.track_id;
                    void loadSpotifyTrack(current, readSongSource(current.track_id));
                  }
                }}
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
                onEdited={(source, id) => {
                  setSavedTranslations(listSavedTranslations());
                  if (!song) return;
                  const saved = findSavedTranslationForSong({
                    source,
                    id,
                    title: nowRef.current?.title || song.title,
                    artist: nowRef.current?.artist || song.artist,
                    track_id: nowRef.current?.track_id,
                  });
                  if (!saved) return;
                  if (song.source !== source || song.id !== id) {
                    const current = nowRef.current;
                    if (current?.track_id) {
                      loadingTrack.current = current.track_id;
                      void loadSpotifyTrack(current, readSongSource(current.track_id));
                    }
                    return;
                  }
                  setSong(applySavedTranslation(song, saved));
                }}
                onDeleted={() => {
                  const deleted = savedItem;
                  setSavedItem(null);
                  setSettingsPage("saved");
                  setSavedTranslations(listSavedTranslations());
                  if (!song || !deleted || song.source !== deleted.source || song.id !== deleted.id) return;
                  const current = nowRef.current;
                  if (current?.track_id) {
                    loadingTrack.current = current.track_id;
                    void loadSpotifyTrack(current, readSongSource(current.track_id));
                  }
                }}
              />
            )}
            {settingsPage === "main" && (
              <>
            <section className="menu-block">
              <h2>Translation language</h2>
              <SegmentedControl
                aria-label="Translation language"
                value={lang}
                onChange={(value) => changeLanguage(value as Lang)}
                options={LANGS.map((item) => ({ value: item.id, label: item.label }))}
              />
            </section>
            <section className="menu-block">
              <h2>Font</h2>
              <SegmentedControl
                aria-label="Lyric font"
                value={prefs.font}
                onChange={(value) => changePrefs({ font: value as Prefs["font"] })}
                options={[
                  { value: "sans", label: "Sans" },
                  { value: "serif", label: "Serif" },
                  { value: "rounded", label: "Rounded" },
                ]}
              />
            </section>
            <section className="menu-block">
              <h2>Lyric alignment</h2>
              <SegmentedControl
                aria-label="Lyric alignment"
                value={prefs.align}
                onChange={(value) => changePrefs({ align: value as Prefs["align"] })}
                options={[
                  { value: "start", label: "Left" },
                  { value: "center", label: "Center" },
                  { value: "end", label: "Right" },
                ]}
              />
            </section>
            <section className="menu-block">
              <h2>Appearance</h2>
              <SegmentedControl
                aria-label="Appearance"
                value={prefs.appearance}
                onChange={(value) => changePrefs({ appearance: value as Prefs["appearance"] })}
                options={[
                  { value: "cover", label: "Cover" },
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ]}
              />
              <Switch
                placement="end"
                label="Background visualizer"
                description="Follows the song playing in Spotify."
                checked={prefs.visualizer}
                onChange={(e) => changePrefs({ visualizer: e.target.checked })}
              />
            </section>
            <section className="menu-block">
              <SavedSettingsRow
                count={savedTranslations.length}
                onOpen={() => {
                  setSavedTranslations(listSavedTranslations());
                  setSettingsPage("saved");
                }}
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

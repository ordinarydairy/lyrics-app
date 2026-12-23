import { useEffect, useRef, useState, type CSSProperties } from "react";
import { coverProxy } from "../cover-theme";
import type { NowPlaying } from "../types";
import { useAlbumTheme } from "./album";
import { clock } from "./ui";

// The top few of the 24 bands are nearly always silent, so they are left out.
const BARS = 18;

async function call(path: string, method = "GET") {
  const res = await fetch(path, { method });
  if (!res.ok) throw new Error("player failed");
  return res.json() as Promise<NowPlaying>;
}

/** Spotify on this Mac, through Handline. Its visualizer fills the sidebar behind the songs; the box takes its colors from the album. */
export function Player({ onOpenSong }: { onOpenSong: (now: NowPlaying) => void }) {
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [position, setPosition] = useState(0);
  const [problem, setProblem] = useState(false);
  const theme = useAlbumTheme(now?.cover_url);
  const base = useRef({ position: 0, at: 0, playing: false });
  const turn = useRef(0);
  const seekTimer = useRef(0);

  const place = () => {
    const { position: from, at, playing } = base.current;
    return from + (playing ? (performance.now() - at) / 1000 : 0);
  };

  function take(next: NowPlaying) {
    base.current = { position: next.position_secs, at: performance.now(), playing: next.playing };
    setNow(next);
    setPosition(next.position_secs);
    setProblem(false);
  }

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    const poll = async () => {
      window.clearTimeout(timer);
      if (stopped || document.hidden) return;
      const mine = turn.current;
      try {
        const next = await call("/api/now");
        // A press made while this was loading knows better.
        if (!stopped && mine === turn.current) take(next);
      } catch {
        if (!stopped) setProblem(true);
      }
      if (!stopped) timer = window.setTimeout(poll, 2000);
    };
    void poll();
    document.addEventListener("visibilitychange", poll);
    const tick = window.setInterval(() => base.current.playing && !document.hidden && setPosition(place()), 500);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", poll);
    };
  }, []);

  async function press(path: string) {
    const mine = (turn.current += 1);
    try {
      const next = await call(path, "POST");
      if (mine === turn.current) take(next);
    } catch {
      if (mine === turn.current) setProblem(true);
    }
  }

  function seek(to: number) {
    turn.current += 1;
    base.current = { ...base.current, position: to, at: performance.now() };
    setPosition(to);
    window.clearTimeout(seekTimer.current);
    seekTimer.current = window.setTimeout(() => void press(`/api/now/seek?position=${to}`), 180);
  }

  if (!now?.available) return null;
  const { playing } = now;
  const length = now.duration_secs ?? 0;
  const at = Math.min(position, length);

  if (!now.title) {
    return (
      <section className="player" aria-label="player">
        <p className="player-empty">
          {now.running ? "Nothing is playing in Spotify." : "Spotify is closed."}
          {!now.running && (
            <button type="button" className="text-button" onClick={() => void press("/api/now/open")}>
              Open Spotify
            </button>
          )}
        </p>
      </section>
    );
  }

  return (
    <>
      <Windows playing={playing && !problem} />
      <section className="player" aria-label="player" style={{ "--album": theme.accent, "--box": theme.box } as CSSProperties}>
        <div className="player-row">
          <button type="button" className="player-song" title="open this song in gringoire" onClick={() => onOpenSong(now)}>
            {now.cover_url && <img src={coverProxy(now.cover_url)} alt="" width="36" height="36" />}
            <span>
              <span className="player-title as-is">{now.title}</span>
              <span className={problem ? "player-artist" : "player-artist as-is"}>{problem ? "Handline is not responding" : now.artist}</span>
            </span>
          </button>
          <div className="player-keys">
            <button type="button" aria-label="previous song" title="previous song" onClick={() => void press("/api/now/previous")}>
              <Glyph d="M4.2 3.5v9M12.4 3.9v8.2L6.2 8z" />
            </button>
            <button
              type="button"
              aria-label={playing ? "pause" : "play"}
              title={playing ? "pause" : "play"}
              onClick={() => {
                const path = playing ? "/api/now/pause" : "/api/now/play";
                base.current = { position: place(), at: performance.now(), playing: !playing };
                setNow({ ...now, playing: !playing });
                void press(path);
              }}
            >
              <Glyph d={playing ? "M5.4 3.6v8.8M10.6 3.6v8.8" : "M5 3.4v9.2L12.4 8z"} />
            </button>
            <button type="button" aria-label="next song" title="next song" onClick={() => void press("/api/now/next")}>
              <Glyph d="M11.8 3.5v9M3.6 3.9v8.2L9.8 8z" />
            </button>
          </div>
        </div>
        <div className="player-progress">
          <time>{clock(at)}</time>
          <input
            type="range"
            min={0}
            max={length || 1}
            step={1}
            value={at}
            disabled={!length}
            style={{ "--done": `${length ? (at / length) * 100 : 0}%` } as CSSProperties}
            aria-label="playback position"
            aria-valuetext={`${clock(at)} of ${clock(length)}`}
            onChange={(event) => seek(Number(event.target.value))}
          />
          <time>{clock(length)}</time>
        </div>
      </section>
    </>
  );
}

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** A row of church windows, from low notes on the left to high notes on the right. */
function Windows({ playing }: { playing: boolean }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const state = useRef({ playing, bands: Array<number>(BARS).fill(0), shown: Array<number>(BARS).fill(0), peak: 0.5 });
  const wake = useRef(() => {});
  state.current.playing = playing;

  useEffect(() => {
    if (!playing) return;
    let stopped = false;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const listen = async () => {
      while (!stopped && !still) {
        if (!document.hidden) {
          try {
            const next = (await (await fetch("/api/now/spectrum")).json()) as { ok: boolean; bands: number[] };
            state.current.bands = state.current.bands.map((_, i) => (next.ok ? Math.min(1, Math.max(0, next.bands[i] || 0)) : 0));
            if (!next.ok) await new Promise((done) => setTimeout(done, 1000));
          } catch {
            await new Promise((done) => setTimeout(done, 2000));
          }
        }
        await new Promise((done) => setTimeout(done, document.hidden ? 500 : 45));
      }
    };
    void listen();
    return () => {
      stopped = true;
    };
  }, [playing]);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const blue = getComputedStyle(el).color;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const s = state.current;
      const width = el.clientWidth;
      const height = el.clientHeight;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      if (el.width !== Math.round(width * dpr) || el.height !== Math.round(height * dpr)) {
        el.width = Math.round(width * dpr);
        el.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = blue;

      let moving = false;
      // The loudest recent note reaches the top, whatever the volume of the recording.
      s.peak = Math.max(0.35, ...s.bands, s.peak * 0.998);
      const step = width / BARS;
      const w = step - 3;
      for (let band = 0; band < BARS; band += 1) {
        const rest = 0.06;
        const target = s.playing ? Math.max(rest, s.bands[band] / s.peak) : rest;
        s.shown[band] += (target - s.shown[band]) * (target > s.shown[band] ? 0.4 : 0.12);
        if (Math.abs(target - s.shown[band]) > 0.002) moving = true;
        const top = height - height * 0.94 * s.shown[band];
        // Song names are read on top of these, so the bars never get brighter than this.
        ctx.globalAlpha = 0.12 + s.shown[band] * 0.1;
        const left = band * step + 1.5;
        ctx.beginPath();
        ctx.moveTo(left, height);
        ctx.lineTo(left, top + w * 1.5);
        ctx.quadraticCurveTo(left, top + w * 0.6, left + w / 2, top);
        ctx.quadraticCurveTo(left + w, top + w * 0.6, left + w, top + w * 1.5);
        ctx.lineTo(left + w, height);
        ctx.fill();
      }
      if (moving || s.playing) frame = requestAnimationFrame(draw);
    };
    wake.current = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const watch = new ResizeObserver(() => wake.current());
    watch.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      wake.current = () => {};
    };
  }, []);

  useEffect(() => wake.current(), [playing]);
  return <canvas ref={canvas} className="windows-bg" aria-hidden="true" />;
}

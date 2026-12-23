import { useEffect, useRef } from "react";

type Spectrum = {
  ok: boolean;
  bands: number[];
  level: number;
};

type VisualizerProps = {
  playing: boolean;
};

const BANDS = 24;

export function Visualizer({ playing }: VisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spectrumRef = useRef<Spectrum>({ ok: false, bands: Array(BANDS).fill(0), level: 0 });
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/now/spectrum");
        if (!res.ok) return;
        const next = (await res.json()) as Spectrum;
        if (!cancelled && Array.isArray(next.bands)) spectrumRef.current = next;
      } catch {
        /* keep the last spectrum */
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 33);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let running = true;
    const shown = Array(BANDS).fill(0);

    const draw = () => {
      if (!running) return;
      const parent = canvas.parentElement;
      const width = parent?.clientWidth || canvas.clientWidth;
      const height = parent?.clientHeight || canvas.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const styles = getComputedStyle(canvas);
      const wash = styles.getPropertyValue("--visualizer").trim() || "#d8d8dc";
      const spectrum = spectrumRef.current;
      const bands = spectrum.bands.length ? spectrum.bands : shown;
      const live = playingRef.current && spectrum.ok;
      const bars = Math.min(BANDS, Math.max(bands.length, BANDS));
      const gap = 4;
      const inset = 16;
      const barW = Math.max(4, (width - inset * 2 - gap * (bars - 1)) / bars);
      const baseY = height - 208;
      const maxH = Math.min(height * 0.4, 280);

      ctx.beginPath();
      for (let i = 0; i < bars; i += 1) {
        const target = live ? Math.max(0.05, bands[i] || 0) : 0.04;
        shown[i] += (target - shown[i]) * (reduce ? 1 : 0.32);
        const h = Math.max(10, maxH * shown[i]);
        const x = inset + i * (barW + gap) + barW / 2;
        const y = baseY - h;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(inset + (bars - 1) * (barW + gap) + barW / 2, baseY);
      ctx.lineTo(inset + barW / 2, baseY);
      ctx.closePath();
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = wash;
      ctx.fill();

      for (let i = 0; i < bars; i += 1) {
        const h = Math.max(10, maxH * shown[i]);
        const x = inset + i * (barW + gap);
        ctx.globalAlpha = 0.38 + shown[i] * 0.16;
        ctx.fillStyle = wash;
        roundRect(ctx, x, baseY - h, barW, h, Math.min(7, barW / 2));
        ctx.fill();
      }

      const mask = ctx.createLinearGradient(0, baseY - maxH, 0, baseY);
      mask.addColorStop(0, "rgb(0 0 0 / 0.12)");
      mask.addColorStop(0.42, "rgb(0 0 0 / 0.48)");
      mask.addColorStop(1, "rgb(0 0 0 / 0.72)");
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "destination-in";
      ctx.fillStyle = mask;
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = "source-over";
      frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    return () => {
      running = false;
      cancelAnimationFrame(frame);
    };
  }, []);

  return <canvas className="visualizer" ref={canvasRef} aria-hidden="true" />;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

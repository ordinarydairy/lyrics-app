import { useEffect, useState } from "react";
import { coverProxy } from "../cover-theme";

/** The player box and its accent, from the album cover. Lightness is fixed so text stays readable. */
export type AlbumTheme = { box: string; accent: string };

const PLAIN: AlbumTheme = { box: "#1a2338", accent: "#efe3bd" };

/** sRGB bytes to OKLab. */
function lab(r: number, g: number, b: number) {
  const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459945 * z);
  const m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
  const s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7825926664 * m - 0.808675766 * s,
  };
}

/** Finds the cover's strongest hue from RGBA pixels. */
export function albumTheme(pixels: ArrayLike<number>): AlbumTheme {
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, a: 0, b: 0 }));
  for (let i = 0; i < pixels.length; i += 4) {
    const { l, a, b } = lab(pixels[i], pixels[i + 1], pixels[i + 2]);
    const chroma = Math.hypot(a, b);
    // Near black and near white carry no color anyone would call the album's.
    if (chroma < 0.03 || l < 0.15 || l > 0.97) continue;
    const bin = bins[Math.floor(((Math.atan2(b, a) / Math.PI + 1) / 2) * 24) % 24];
    bin.weight += chroma;
    bin.a += a * chroma;
    bin.b += b * chroma;
  }
  const main = bins.reduce((best, bin) => (bin.weight > best.weight ? bin : best));
  if (main.weight < pixels.length / 4 / 400) return { box: "#2a2d35", accent: "#e3e6ee" };
  const chroma = Math.hypot(main.a, main.b) / main.weight;
  const hue = ((Math.atan2(main.b, main.a) * 180) / Math.PI + 360) % 360;
  const color = (l: number, c: number) => `oklch(${l} ${c.toFixed(3)} ${hue.toFixed(1)})`;
  return { box: color(0.31, Math.min(0.08, chroma * 0.7)), accent: color(0.84, Math.min(0.12, chroma)) };
}

export function useAlbumTheme(cover: string | null | undefined): AlbumTheme {
  const [theme, setTheme] = useState(PLAIN);
  useEffect(() => {
    let stopped = false;
    if (!cover) {
      setTheme(PLAIN);
      return;
    }
    const img = new Image();
    img.src = coverProxy(cover);
    img.decode().then(
      () => {
        if (stopped) return;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 48;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 48, 48);
        setTheme(albumTheme(ctx.getImageData(0, 0, 48, 48).data));
      },
      () => !stopped && setTheme(PLAIN),
    );
    return () => {
      stopped = true;
    };
  }, [cover]);
  return theme;
}

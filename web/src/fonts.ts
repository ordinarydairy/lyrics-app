/**
 * Fonts for the lyrics. The bundled ones are in public/fonts. The others come with iPhone and Mac, so
 * they cost no download and work offline; a device without one does not list it.
 */
export type LyricFontGroup = "Sans serif" | "Serif" | "Rounded" | "Typewriter";

type LyricFontInfo = {
  id: string;
  name: string;
  group: LyricFontGroup;
  family: string;
  bundled?: boolean;
};

const FALLBACKS: Record<LyricFontGroup, string> = {
  "Sans serif": 'Geist, ui-sans-serif, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif',
  Serif: '"Hiragino Mincho ProN", "Songti SC", AppleMyungjo, serif',
  Rounded: '"Hiragino Maru Gothic ProN", ui-rounded, sans-serif',
  Typewriter: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
};

export const LYRIC_FONTS = [
  { id: "sans", name: "Geist", group: "Sans serif", family: "Geist", bundled: true },
  { id: "avenir", name: "Avenir Next", group: "Sans serif", family: '"Avenir Next"' },
  { id: "futura", name: "Futura", group: "Sans serif", family: "Futura" },
  { id: "gill", name: "Gill Sans", group: "Sans serif", family: '"Gill Sans"' },
  { id: "optima", name: "Optima", group: "Sans serif", family: "Optima" },
  { id: "serif", name: "Source Serif", group: "Serif", family: '"Source Serif 4"', bundled: true },
  { id: "newyork", name: "New York", group: "Serif", family: "ui-serif" },
  { id: "georgia", name: "Georgia", group: "Serif", family: "Georgia" },
  { id: "iowan", name: "Iowan Old Style", group: "Serif", family: '"Iowan Old Style"' },
  { id: "palatino", name: "Palatino", group: "Serif", family: "Palatino" },
  { id: "baskerville", name: "Baskerville", group: "Serif", family: "Baskerville" },
  { id: "rounded", name: "Nunito", group: "Rounded", family: "Nunito", bundled: true },
  { id: "sfrounded", name: "SF Rounded", group: "Rounded", family: "ui-rounded" },
  { id: "mono", name: "Geist Mono", group: "Typewriter", family: '"Geist Mono"', bundled: true },
  { id: "typewriter", name: "American Typewriter", group: "Typewriter", family: '"American Typewriter"' },
] as const satisfies readonly LyricFontInfo[];

export type LyricFont = (typeof LYRIC_FONTS)[number]["id"];

export const FONT_GROUPS: LyricFontGroup[] = ["Sans serif", "Serif", "Rounded", "Typewriter"];

export function isLyricFont(value: unknown): value is LyricFont {
  return LYRIC_FONTS.some((font) => font.id === value);
}

export function fontInfo(id: LyricFont): LyricFontInfo {
  return LYRIC_FONTS.find((font) => font.id === id) ?? LYRIC_FONTS[0];
}

export function fontStack(id: LyricFont) {
  const { family, group } = fontInfo(id);
  return `${family}, ${FALLBACKS[group]}`;
}

/** The fonts this device can show. A missing font measures the same as whatever stands in for it. */
export function availableFonts(): LyricFontInfo[] {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return LYRIC_FONTS.filter((font) => "bundled" in font);
  const width = (family: string) => {
    ctx.font = `72px ${family}`;
    return ctx.measureText("mmwwliIJ1@&Qg").width;
  };
  const bases = ["monospace", "serif", "sans-serif"].map((base) => ({ base, plain: width(base) }));
  return LYRIC_FONTS.filter(
    (font) => "bundled" in font || bases.some(({ base, plain }) => width(`${font.family}, ${base}`) !== plain),
  );
}

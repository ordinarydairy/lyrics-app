import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const PATHS = {
  plus: "M8 3.2v9.6M3.2 8h9.6",
  folder: "M2.2 4.4c0-.6.4-1 1-1h3l1.5 1.7h5.1c.6 0 1 .4 1 1v5.5c0 .6-.4 1-1 1H3.2c-.6 0-1-.4-1-1z",
  addFolder: "M2.2 4.4c0-.6.4-1 1-1h3l1.5 1.7h5.1c.6 0 1 .4 1 1v5.5c0 .6-.4 1-1 1H3.2c-.6 0-1-.4-1-1zM8 7.2v3.4M6.3 8.9h3.4",
  chevron: "M6.2 4.2 10 8l-3.8 3.8",
  down: "M4.2 6.2 8 10l3.8-3.8",
  more: "M3.6 8h.01M8 8h.01M12.4 8h.01",
  undo: "M5.6 3.4 2.8 6.2 5.6 9M3 6.2h6.4a3.3 3.3 0 0 1 0 6.6H6.4",
  redo: "M10.4 3.4l2.8 2.8L10.4 9M13 6.2H6.6a3.3 3.3 0 0 0 0 6.6h3",
  sidebar: "M3.2 3h9.6c.6 0 1 .4 1 1v8c0 .6-.4 1-1 1H3.2c-.6 0-1-.4-1-1V4c0-.6.4-1 1-1zM6.2 3v10",
  import: "M8 2.8v7M5.2 7.2 8 10l2.8-2.8M3 12.8h10",
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 2 : 1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
/** "Mod+Alt+Down" as the keys printed on this computer. */
export function keys(combo: string) {
  const names: Record<string, string> = isMac
    ? { Mod: "⌘", Alt: "⌥", Shift: "⇧", Enter: "↩", Up: "↑", Down: "↓" }
    : { Mod: "Ctrl", Enter: "Enter", Up: "↑", Down: "↓" };
  return combo.split("+").map((part) => names[part] ?? part).join(isMac ? "" : "+");
}

export type MenuItem = {
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  /** Set on every item of a menu that picks one option. */
  checked?: boolean;
  onSelect: () => void;
};
type Anchor = { x: number; y: number; right?: number; top?: number };

/** One popup menu for a component. `open` takes the button that was pressed, or a pointer position. */
export function useMenu() {
  const [state, setState] = useState<{ at: Anchor; items: MenuItem[]; owner: Element | null } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const closed = useRef<{ owner: Element | null; when: number }>({ owner: null, when: 0 });

  function open(from: Element | { x: number; y: number }, items: MenuItem[]) {
    if (from instanceof Element) {
      // The same press already closed this menu.
      if (closed.current.owner === from && performance.now() - closed.current.when < 250) return;
      const rect = from.getBoundingClientRect();
      setState({ at: { x: rect.left, y: rect.bottom + 4, right: rect.right, top: rect.top - 4 }, items, owner: from });
    } else setState({ at: from, items, owner: null });
  }

  useLayoutEffect(() => {
    const el = box.current;
    if (!state || !el) return;
    el.showPopover();
    const { width, height } = el.getBoundingClientRect();
    const { x, y, right, top } = state.at;
    const left = x + width > innerWidth - 8 ? (right ?? x) - width : x;
    const under = y + height <= innerHeight - 8;
    el.style.left = `${Math.max(8, left)}px`;
    el.style.top = `${under ? y : Math.max(8, (top ?? innerHeight - 8) - height)}px`;
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [state]);

  const menu = state && (
    <div
      ref={box}
      popover="auto"
      role="menu"
      className="menu"
      onToggle={(event) => {
        if (event.newState !== "closed") return;
        closed.current = { owner: state.owner, when: performance.now() };
        setState(null);
      }}
      onKeyDown={(event) => {
        const list = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const at = list.indexOf(document.activeElement as HTMLButtonElement);
        const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[event.key];
        if (to !== undefined) {
          event.preventDefault();
          list[(to + list.length) % list.length]?.focus();
        }
        if (event.key === "Tab") box.current?.hidePopover();
      }}
    >
      {state.items.map((item) => (
        <button
          key={item.label}
          type="button"
          role={item.checked === undefined ? "menuitem" : "menuitemradio"}
          aria-checked={item.checked}
          disabled={item.disabled}
          data-danger={item.danger || undefined}
          data-divider={item.divider || undefined}
          onClick={() => {
            box.current?.hidePopover();
            item.onSelect();
          }}
        >
          <span>{item.label}</span>
          {item.hint && <kbd>{item.hint}</kbd>}
        </button>
      ))}
    </div>
  );
  return { menu, open };
}

export const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, "0")}`;

/** Marks a song title inside a sentence, so it keeps its capitals. These characters also isolate right-to-left titles. */
export const asIs = (text: string) => `\u2068${text}\u2069`;

/** A sentence shown in lowercase except for the parts marked by `asIs`. */
export function Sentence({ text }: { text: string }) {
  return text.split(/\u2068(.*?)\u2069/s).map((part, i) => (i % 2 ? <bdi key={i} className="as-is">{part}</bdi> : part));
}

export type ToastState = { id: number; text: string; action?: { label: string; run: () => void } } | null;

export function Toast({ toast, onClose }: { toast: ToastState; onClose: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onClose, toast.action ? 10_000 : 5_000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return (
    <div className="toast-area" role="status">
      {toast && (
        <div key={toast.id} className="toast">
          <span><Sentence text={toast.text} /></span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action!.run();
                onClose();
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Check({ checked, onChange, title, children }: { checked: boolean; onChange: (on: boolean) => void; title: string; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <span className="check-title">{title}</span>
        <span className="note">{children}</span>
      </span>
    </label>
  );
}

const CODES = [
  "en", "ja", "ko", "zh", "zh-Hant", "yue", "es", "fr", "de", "pt", "it", "ru", "uk", "pl", "nl", "sv", "tr", "el",
  "ar", "he", "fa", "hi", "bn", "ta", "ur", "id", "ms", "tl", "vi", "th", "ja-Latn", "ko-Latn", "zh-Latn",
];
const names = new Intl.DisplayNames(["en"], { type: "language" });

export function langName(code: string) {
  if (code === "und") return "Language not set";
  const base = code.split("-")[0];
  try {
    if (/-latn$/i.test(code)) return `${names.of(base)} (romanized)`;
    if (code === "zh-Hant") return "Chinese (Traditional)";
    return names.of(code) || code;
  } catch {
    return code;
  }
}

export function LangSelect({ value, label, onChange }: { value: string; label: string; onChange: (code: string) => void }) {
  const codes = CODES.includes(value) || value === "und" ? CODES : [value, ...CODES];
  return (
    <select className="lang" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {value === "und" && <option value="und">Set language</option>}
      {codes.map((code) => (
        <option key={code} value={code}>
          {langName(code)}
        </option>
      ))}
    </select>
  );
}

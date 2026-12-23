import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";

function ChevronIcon() {
  return (
    <svg className="menu-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5.5 15.5 12 9 18.5" />
    </svg>
  );
}

function TickIcon() {
  return (
    <svg className="menu-tick" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5 9.5 17 19 7" />
    </svg>
  );
}

/** A row that opens another page of the same sheet. `nav` is how focus finds it again on the way back. */
export function MenuNavRow({
  nav,
  label,
  meta,
  on = false,
  onOpen,
}: {
  nav: string;
  label: string;
  meta: string;
  /** Marks the row as what the song is using now */
  on?: boolean;
  onOpen: () => void;
}) {
  return (
    <div className="menu-list">
      <button type="button" className={`menu-row${on ? " is-on" : ""}`} data-nav={nav} onClick={onOpen}>
        {on && <TickIcon />}
        <span className="menu-row-label">{label}</span>
        <span className="menu-row-meta">{meta}</span>
        <ChevronIcon />
      </button>
    </div>
  );
}

export type MenuOption = { value: string; label: string; detail: string; muted?: boolean; font?: string };

/**
 * One choice from a list. Arrow keys move the focus and Enter or Space picks, so looking through
 * the options does not load each one.
 */
export function MenuRadioList({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: MenuOption[];
  /** Empty when none of the options is in use */
  value: string;
  onChange: (value: string) => void;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'));
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    let next: number;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (at + 1) % rows.length;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (at - 1 + rows.length) % rows.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = rows.length - 1;
    else return;
    event.preventDefault();
    rows[next].focus();
  }

  return (
    <div className="menu-list" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((item, i) => {
        const on = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on || (i === 0 && !options.some((other) => other.value === value)) ? 0 : -1}
            className={`menu-row${on ? " is-on" : ""}${item.muted ? " is-muted" : ""}`}
            onClick={() => onChange(item.value)}
          >
            <span className="menu-row-label" style={item.font ? { fontFamily: item.font } : undefined}>
              {item.label}
            </span>
            <span className="menu-row-meta">{item.detail}</span>
            {on ? <TickIcon /> : <span className="menu-tick" />}
          </button>
        );
      })}
    </div>
  );
}

const DEPTH = { main: 0, font: 1, saved: 1, "saved-detail": 2 };
export type SheetPage = keyof typeof DEPTH;

/**
 * Moving between pages of a sheet removes the row that was pressed. This keeps the focus in the
 * sheet: at the top of a new page, and back on the row that opened it when returning.
 */
export function useSheetPages(open: boolean, page: SheetPage) {
  const ref = useRef<HTMLDivElement | null>(null);
  const last = useRef({ open, page });
  const opened = useRef<Partial<Record<SheetPage, string>>>({});

  useLayoutEffect(() => {
    const was = last.current;
    last.current = { open, page };
    if (!open || !was.open || was.page === page) return;
    const panel = ref.current?.closest<HTMLElement>(".ui-dlgc__panel");
    panel?.querySelector(".ui-dlgc__body")?.scrollTo({ top: 0 });
    const nav = DEPTH[page] < DEPTH[was.page] ? opened.current[page] : undefined;
    const row = nav ? panel?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(nav)}"]`) : null;
    if (row) row.focus();
    else panel?.focus({ preventScroll: true });
  }, [open, page]);

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    const nav = (event.target as HTMLElement).closest<HTMLElement>("[data-nav]")?.dataset.nav;
    if (nav) opened.current[page] = nav;
  }

  return { ref, onClickCapture };
}

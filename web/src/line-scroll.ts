export function revealHiddenLyric(
  scroller: HTMLElement,
  target: HTMLElement | null,
  progress: number,
  reduce: boolean,
) {
  const max = scroller.scrollWidth - scroller.clientWidth;
  if (max <= 1) {
    if (scroller.scrollLeft) scroller.scrollLeft = 0;
    return;
  }

  let left = 0;
  let right = 0;
  if (target) {
    const box = scroller.getBoundingClientRect();
    const mark = target.getBoundingClientRect();
    left = mark.left - box.left + scroller.scrollLeft;
    right = left + mark.width;
  } else {
    const x = Math.max(0, Math.min(1, progress)) * scroller.scrollWidth;
    left = x;
    right = x;
  }

  const pad = 28;
  const viewLeft = scroller.scrollLeft;
  const viewRight = viewLeft + scroller.clientWidth;
  let next = viewLeft;
  if (right > viewRight - pad) {
    next = Math.min(max, right - scroller.clientWidth + pad);
  } else if (left < viewLeft + pad) {
    next = Math.max(0, left - pad);
  }
  if (Math.abs(next - viewLeft) < 1) return;
  scroller.scrollTo({ left: next, behavior: reduce ? "auto" : "smooth" });
}

export function resetLyricScroll(root: ParentNode | null) {
  root?.querySelectorAll<HTMLElement>(".line-scroll, .line-seek").forEach((el) => {
    if (el.scrollLeft) el.scrollLeft = 0;
  });
}

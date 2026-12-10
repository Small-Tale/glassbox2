import {
  clampWindow,
  covers,
  type DiffWindow,
  ESTIMATED_ROW_HEIGHT,
  initialWindow,
  pinRows,
  REVEAL_EVENT,
  type RowHeight,
  rowTop,
  visibleRows,
  widen,
  windowOf,
} from './diff-window.js';
import type { TextDiffState } from './text-diff.js';

/** Which long diff one window wiring keeps, and the element that scrolls it (GB2-2N5PPJ). */
export type DiffWindowOptions = {
  /** The diff, when it renders a window; by default the first long diff under `root`. */
  select?: () => HTMLElement | null;
  /** The element whose viewport the rows follow; by default the diff itself, which then scrolls on its own. */
  scroller?: (diff: HTMLElement) => HTMLElement | null;
};

/**
 * GB2-SS93CC: keeps a long diff's rendered rows on the viewport. It measures each row once it renders, moves the
 * window when scrolling or resizing leaves it, keeps the first visible row in place when the rows change, and
 * renders a row on request (`REVEAL_EVENT`) for Find or a definition. Without options `root` must hold one such
 * diff; a multi-file card names its own diff and follows the pane that scrolls the cards (GB2-2N5PPJ).
 */
export function wireDiffWindow(root: HTMLElement, state: TextDiffState, options: DiffWindowOptions = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  const measured = new Map<number, number>();
  let measuredKey: string | undefined;
  let estimate = ESTIMATED_ROW_HEIGHT;
  let frame = 0;
  let observed: HTMLElement | null = null;
  const height: RowHeight = (row) => measured.get(row) ?? estimate;
  const resizes = new ResizeObserver(() => {
    schedule();
  });
  const diff = options.select ?? (() => root.querySelector<HTMLElement>('.text-diff[data-virtual]'));
  const port = (element: HTMLElement) => options.scroller?.(element) ?? element;
  let observedPort: HTMLElement | null = null;
  // GB2-CZRG57: the row a pointer selection started on, while the pointer is down.
  let dragRow: number | undefined;
  /** The row holding `node`: the nearest row start at or before its child of the line grid. */
  const rowOf = (element: HTMLElement, node: Node | null) => {
    const lines = element.querySelector('.text-diff__lines');
    let child = node instanceof Element ? node : (node?.parentElement ?? null);
    while (child !== null && child.parentElement !== lines) child = child.parentElement;
    while (child instanceof HTMLElement && child.dataset.diffRow === undefined) child = child.previousElementSibling;
    return child instanceof HTMLElement ? Number(child.dataset.diffRow) : undefined;
  };
  /** The rows a pointer drag, a standing text selection or the focused line cursor covers, to keep them rendered. */
  const selectedRows = (element: HTMLElement) => {
    if (dragRow !== undefined) return { start: dragRow, end: dragRow + 1 };
    // GB2-3M3676: scrolling away from the focused cursor line must not unmount it and drop focus.
    const focused = document.activeElement;
    const cursor =
      focused instanceof HTMLElement && focused.dataset.cursor !== undefined && element.contains(focused)
        ? rowOf(element, focused)
        : undefined;
    const selection = document.getSelection();
    const selected = selection !== null && !selection.isCollapsed;
    const anchor =
      selected && element.contains(selection.anchorNode) ? rowOf(element, selection.anchorNode) : undefined;
    const focus = selected && element.contains(selection.focusNode) ? rowOf(element, selection.focusNode) : undefined;
    const rows = [anchor, focus, cursor].filter((row) => row !== undefined);
    return rows.length === 0 ? null : { start: Math.min(...rows), end: Math.max(...rows) + 1 };
  };
  /** How far the top of the rows sits below the top of the viewport that scrolls them. */
  const rowsOffset = (element: HTMLElement, viewport: HTMLElement) => {
    const spacer = element.querySelector('[data-diff-spacer="before"]');
    const top = viewport.getBoundingClientRect().top;
    if (spacer === null) return element.getBoundingClientRect().top - top;
    return spacer.getBoundingClientRect().top - top;
  };

  /** Records each rendered row's height: from its first cell to the next row's, or to the closing spacer. */
  function measure(element: HTMLElement) {
    const count = Number(element.dataset.virtual);
    const key = [element.dataset.path, element.dataset.layout, element.dataset.wrap, count].join('|');
    if (key !== measuredKey) {
      measured.clear();
      estimate = ESTIMATED_ROW_HEIGHT;
      measuredKey = key;
    }
    const cells = Array.from(element.querySelectorAll<HTMLElement>('[data-diff-row]'));
    const end = element.querySelector('[data-diff-spacer="after"]')?.getBoundingClientRect().top;
    let shortest = Infinity;
    cells.forEach((cell, index) => {
      const top = cell.getBoundingClientRect().top;
      const next = index + 1 < cells.length ? cells[index + 1]?.getBoundingClientRect().top : end;
      if (next === undefined || next <= top) return;
      measured.set(Number(cell.dataset.diffRow), next - top);
      if (cell.classList.contains('diff-cell')) shortest = Math.min(shortest, next - top);
    });
    if (Number.isFinite(shortest)) estimate = shortest;
    return count;
  }

  /** Renders `next`, then scrolls so the row that was at the top of the viewport stays where it was. */
  function move(element: HTMLElement, next: DiffWindow, path: string) {
    const scroller = port(element);
    const viewport = scroller.getBoundingClientRect();
    const anchor = Array.from(element.querySelectorAll<HTMLElement>('[data-diff-row]')).find((cell) => {
      const box = cell.getBoundingClientRect();
      return box.bottom > viewport.top && box.top < viewport.bottom;
    });
    const anchorRow = anchor?.dataset.diffRow;
    const anchorTop = anchor?.getBoundingClientRect().top;
    const top = scroller.scrollTop;
    state.window.value = { ...next, path };
    // The spacers keep the content's height, but WebKit clamps the scroll position while the rows are swapped.
    const rendered = diff();
    const renderedPort = rendered === null ? null : port(rendered);
    if (renderedPort !== null && Math.abs(renderedPort.scrollTop - top) >= 1) renderedPort.scrollTop = top;
    requestAnimationFrame(() => {
      const current = diff();
      if (current === null || anchorRow === undefined || anchorTop === undefined) return;
      const target = current.querySelector<HTMLElement>(`[data-diff-row="${anchorRow}"]`);
      if (target !== null) port(current).scrollTop += target.getBoundingClientRect().top - anchorTop;
      schedule();
    });
  }

  function update() {
    frame = 0;
    const element = diff();
    if (element !== observed) {
      if (observed !== null) resizes.unobserve(observed);
      if (element !== null) resizes.observe(element);
      observed = element;
    }
    const scroller = element === null ? null : port(element);
    if (scroller !== observedPort) {
      if (observedPort !== null && observedPort !== observed) resizes.unobserve(observedPort);
      if (scroller !== null && scroller !== element) resizes.observe(scroller);
      observedPort = scroller;
    }
    if (element === null || scroller === null) return;
    const count = measure(element);
    const path = element.dataset.path ?? '';
    const saved = state.window.peek();
    const shown = saved?.path === path ? clampWindow(saved, count) : initialWindow(count);
    const visible = pinRows(
      visibleRows(-rowsOffset(element, scroller), scroller.clientHeight, count, height),
      selectedRows(element),
    );
    if (saved?.path === path && covers(shown, visible)) {
      // The rendered rows still cover the viewport; only the spacers change, once rows have been measured.
      const spacers = windowOf(shown.start, shown.end, count, height);
      if (Math.abs(spacers.before - shown.before) >= 1 || Math.abs(spacers.after - shown.after) >= 1) {
        state.window.value = { ...shown, ...spacers, path };
      }
      return;
    }
    move(element, widen(visible, Math.max(40, Math.ceil(scroller.clientHeight / estimate)), count, height), path);
  }

  function schedule() {
    if (frame === 0) frame = requestAnimationFrame(update);
  }

  root.addEventListener(
    'scroll',
    (event) => {
      const element = diff();
      if (element !== null && event.target instanceof HTMLElement && event.target === port(element)) schedule();
    },
    { capture: true, passive: true, signal },
  );
  root.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const element = event.target.closest<HTMLElement>('.text-diff[data-virtual]');
      dragRow = element === null || element !== diff() ? undefined : rowOf(element, event.target);
    },
    { signal },
  );
  const endDrag = () => {
    if (dragRow === undefined) return;
    dragRow = undefined;
    schedule();
  };
  document.addEventListener('pointerup', endDrag, { signal });
  document.addEventListener('pointercancel', endDrag, { signal });
  document.addEventListener(
    'selectionchange',
    () => {
      if (diff() !== null) schedule();
    },
    { signal },
  );
  root.addEventListener(
    REVEAL_EVENT,
    (event) => {
      const element = event.target;
      if (!(event instanceof CustomEvent) || !(element instanceof HTMLElement) || element !== diff()) return;
      const row = Number(event.detail);
      const count = measure(element);
      if (!Number.isInteger(row) || row < 0 || row >= count) return;
      const scroller = port(element);
      const rows = Math.ceil(scroller.clientHeight / estimate);
      const offset = rowsOffset(element, scroller);
      state.window.value = {
        ...widen({ start: row, end: row + 1 }, Math.max(40, rows), count, height),
        path: element.dataset.path ?? '',
      };
      scroller.scrollTop += offset + rowTop(row, height) - scroller.clientHeight / 3;
      schedule();
    },
    { signal },
  );
  const mutations = new MutationObserver(schedule);
  mutations.observe(root, { childList: true, subtree: true });
  schedule();
  return () => {
    controller.abort();
    mutations.disconnect();
    resizes.disconnect();
    if (frame !== 0) cancelAnimationFrame(frame);
  };
}

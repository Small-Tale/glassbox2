import type { Thread } from './discussion-state.js';

/** Each line thread keyed by `side:line`, in the order given, for showing threads under their lines. */
export function threadsByLine(threads: readonly Thread[]) {
  const lines = new Map<string, Thread[]>();
  for (const thread of threads) {
    if (thread.anchor.target.kind !== 'line') continue;
    const key = `${thread.anchor.side}:${String(thread.anchor.target.start)}`;
    const existing = lines.get(key);
    if (existing === undefined) lines.set(key, [thread]);
    else existing.push(thread);
  }
  return lines;
}

/** The threads under one diff row: its before line's, then its after line's. */
export function rowThreads(lines: ReadonlyMap<string, Thread[]>, before?: number | null, after?: number | null) {
  return [...(lines.get(`before:${String(before)}`) ?? []), ...(lines.get(`after:${String(after)}`) ?? [])];
}

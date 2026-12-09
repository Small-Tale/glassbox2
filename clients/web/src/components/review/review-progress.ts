import { effect, signal } from 'kerfjs';

import { selectedFiles } from './file-selection.ts';
import type { ReviewSource, ReviewSourceState } from './review-source.js';

/** HS2-FTEQVQ: `reviewed` while the marked content is current, `changed` once the file moved on after the mark. */
export type FileProgress = 'reviewed' | 'changed';

type Selection = { source: ReviewSource; index: number; path: string };
type Content = {
  kind: string;
  revision?: string;
  before?: { revision?: string } | null;
  after?: { revision?: string } | null;
};
type Fetchers = {
  list: (source: ReviewSource, abort: AbortSignal) => Promise<{ path: string; state: FileProgress }[]>;
  mark: (selection: Selection, revision: string, reviewed: boolean) => Promise<void>;
  /** GB2-CT90CY: several files marked at their current revisions, or cleared, in one host write. */
  markMany: (
    source: ReviewSource,
    files: readonly { index: number; path: string }[],
    reviewed: boolean,
  ) => Promise<void>;
};

/**
 * The revision of the content a person is looking at, in the form the host derives: the text revision, both media
 * revisions, or a fixed marker for content with no revision of its own. Null while nothing is loaded.
 */
export function fileRevision(content: Content | null): string | null {
  if (content === null) return null;
  switch (content.kind) {
    case 'text':
      return content.revision ?? null;
    case 'media':
      return `media:${content.before?.revision ?? ''}:${content.after?.revision ?? ''}`;
    case 'unavailable_lfs':
      return 'lfs-unavailable';
    case 'binary':
      return 'binary';
    default:
      return null;
  }
}

async function post(endpoint: string, body: unknown, abort?: AbortSignal) {
  const response = await fetch(`/api/v1/review/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: abort,
  });
  if (!response.ok) throw new Error(await response.text());
  return response;
}

const host: Fetchers = {
  async list(source, abort) {
    const response = await post('progress', { source }, abort);
    return ((await response.json()) as { files: { path: string; state: FileProgress }[] }).files;
  },
  async mark(selection, revision, reviewed) {
    await post('progress/mark', { ...selection, revision, reviewed });
  },
  async markMany(source, files, reviewed) {
    await post('progress/mark-batch', { source, files, reviewed });
  },
};

/** Which files of the open comparison are reviewed; the marks live on the host with the comparison's identity. */
export function createReviewProgress(
  source: ReviewSourceState,
  content: { readonly value: Content | null },
  fetchers: Fetchers = host,
) {
  const files = signal<ReadonlyMap<string, FileProgress>>(new Map());
  const pending = signal(false);
  const error = signal('');
  let controller = new AbortController();

  /** Load the marks of the comparison now open, replacing those of the one before. */
  function reload() {
    const review = source.review.value;
    const active = source.activeSource.value;
    controller.abort();
    controller = new AbortController();
    const { signal: abort } = controller;
    files.value = new Map();
    error.value = '';
    pending.value = false;
    if (review === null || active === null || review.files.length === 0) return;
    void fetchers.list(active, abort).then(
      (marks) => {
        if (!abort.aborted) files.value = new Map(marks.map(({ path, state }) => [path, state]));
      },
      (failure: unknown) => {
        if (!abort.aborted)
          error.value = failure instanceof Error ? failure.message : 'Could not load review progress.';
      },
    );
  }

  function selection(): Selection | null {
    const active = source.activeSource.value;
    const index = source.selected.value;
    const file = index === undefined ? undefined : source.review.value?.files[index];
    return active === null || index === undefined || file === undefined
      ? null
      : { source: active, index, path: file.path };
  }

  /** The selected files when there are several (GB2-51GSNA); empty for one file or none. */
  function several() {
    const index = source.selected.value;
    const chosen = selectedFiles(source.fileSelection.value, index);
    if (chosen.length < 2) return [];
    return chosen.flatMap((position) => {
      const file = source.review.value?.files[position];
      return file === undefined ? [] : [{ index: position, path: file.path }];
    });
  }

  /** Whether every target of the reviewed command is reviewed now. */
  function allReviewed() {
    const targets = several();
    if (targets.length > 0) return targets.every(({ path }) => files.value.get(path) === 'reviewed');
    const target = selection();
    return target !== null && files.value.get(target.path) === 'reviewed';
  }

  /**
   * GB2-CT90CY: mark every selected file reviewed, or clear them all when every one is reviewed now. The marks record
   * the content the host has, since most of the files were chosen rather than opened.
   */
  async function toggleSeveral(targets: readonly { index: number; path: string }[]) {
    const active = source.activeSource.value;
    if (active === null || pending.peek()) return;
    const reviewed = !targets.every(({ path }) => files.peek().get(path) === 'reviewed');
    const { signal: abort } = controller;
    pending.value = true;
    error.value = '';
    try {
      await fetchers.markMany(active, targets, reviewed);
      if (abort.aborted) return;
      const next = new Map(files.peek());
      for (const { path } of targets) {
        if (reviewed) next.set(path, 'reviewed');
        else next.delete(path);
      }
      files.value = next;
    } catch (failure) {
      if (abort.aborted) return;
      error.value = failure instanceof Error ? failure.message : 'Could not save review progress.';
    } finally {
      if (!abort.aborted) pending.value = false;
    }
  }

  /** Mark the selected file reviewed, or clear its mark when it is reviewed now; several selected files together. */
  async function toggleSelected() {
    const targets = several();
    if (targets.length > 0) {
      await toggleSeveral(targets);
      return;
    }
    const target = selection();
    const revision = fileRevision(content.value);
    if (target === null || revision === null || pending.peek()) return;
    const reviewed = files.peek().get(target.path) !== 'reviewed';
    const { signal: abort } = controller;
    pending.value = true;
    error.value = '';
    try {
      await fetchers.mark(target, revision, reviewed);
      if (abort.aborted) return;
      const next = new Map(files.peek());
      if (reviewed) next.set(target.path, 'reviewed');
      else next.delete(target.path);
      files.value = next;
    } catch (failure) {
      if (abort.aborted) return;
      error.value = failure instanceof Error ? failure.message : 'Could not save review progress.';
    } finally {
      if (!abort.aborted) pending.value = false;
    }
  }

  /** Whether a file is loaded to mark, or several are selected, and no mark is being saved. */
  function ready() {
    return (several().length > 0 || fileRevision(content.value) !== null) && !pending.value;
  }

  function reviewedCount() {
    let count = 0;
    for (const state of files.value.values()) if (state === 'reviewed') count += 1;
    return count;
  }

  return { files, pending, error, reload, toggleSelected, ready, reviewedCount, allReviewed };
}

export type ReviewProgress = ReturnType<typeof createReviewProgress>;

/** Reload the marks whenever the open comparison changes; returns the disposer. */
export function watchReviewProgress(progress: Pick<ReviewProgress, 'reload'>) {
  return effect(() => {
    progress.reload();
  });
}

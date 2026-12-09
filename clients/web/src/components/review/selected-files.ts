import { effect, signal } from 'kerfjs';

import { createMediaDiffState, type MediaDiffState } from '../diff/media-diff-state.ts';
import { fetchContent, fetchMediaImage, type MediaImage } from '../diff/selected-diff.ts';
import type { TextDiffState } from '../diff/text-diff.js';
import type { FileContent, MediaSides, TextHunk } from '../diff/text-diff-model.js';
import { selectedFiles } from './file-selection.ts';
import type { ReviewFile, ReviewSource, ReviewSourceState } from './review-source.js';

/**
 * GB2-NXF851: with several files selected, the comparison shows one card per file. Cards render in batches, and only
 * rendered cards load their content, so a long selection costs nothing far below the fold.
 */
export const FIRST_CARDS = 6;
export const MORE_CARDS = 6;
/** The rows one card shows before it offers to open the file alone (GB2-2N5PPJ windows a long card). */
export const CARD_ROWS = 400;

/** A card's content; an image card holds both sides ready to show (GB2-JP199Z). */
export type CardContent =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | Exclude<FileContent, { kind: 'media' }>
  | ({ kind: 'media' } & MediaSides<MediaImage>);
export type CardTarget = { index: number; file: ReviewFile };

/** The selected files in the order the set holds them, which follows the Changed Files list; empty for one file. */
export function cardTargets(state: ReviewSourceState): CardTarget[] {
  const files = state.review.value?.files;
  if (files === undefined) return [];
  const chosen = selectedFiles(state.fileSelection.value, state.selected.value).flatMap((index) => {
    const file = files[index];
    return file === undefined ? [] : [{ index, file }];
  });
  return chosen.length > 1 ? chosen : [];
}

/**
 * The hunks one card shows: whole hunks up to `limit` rows (a hunk's lines and its header), or the first part of a
 * first hunk that is longer than that on its own.
 */
export function cardHunks(hunks: readonly TextHunk[], limit = CARD_ROWS): { hunks: TextHunk[]; truncated: boolean } {
  const shown: TextHunk[] = [];
  let rows = 0;
  for (const hunk of hunks) {
    const size = hunk.lines.length + 1;
    if (rows + size <= limit) {
      shown.push(hunk);
      rows += size;
      continue;
    }
    if (shown.length === 0) {
      const lines = hunk.lines.slice(0, Math.max(1, limit - 1));
      shown.push({
        ...hunk,
        lines,
        before_count: lines.filter(({ kind }) => kind !== 'added').length,
        after_count: lines.filter(({ kind }) => kind !== 'removed').length,
      });
    }
    return { hunks: shown, truncated: true };
  }
  return { hunks: shown, truncated: false };
}

type Selection = { source: ReviewSource; index: number; path: string };
type Load = (selection: Selection, abort: AbortSignal) => Promise<FileContent>;
type LoadImage = typeof fetchMediaImage;

/** The `blob:` URLs an image card holds, which are revoked when the card's content is dropped. */
function blobUrls(content: CardContent): string[] {
  if (content.kind !== 'media') return [];
  return [content.before?.url, content.after?.url].filter((url): url is string => url?.startsWith('blob:') === true);
}

export function createSelectedFiles(
  state: ReviewSourceState,
  load: Load = fetchContent,
  loadImage: LoadImage = fetchMediaImage,
) {
  const contents = signal<ReadonlyMap<string, CardContent>>(new Map());
  // Each image card keeps its own view (Focus and zoom), created when its preview first shows (GB2-JP199Z).
  const mediaStates = new Map<string, MediaDiffState>();
  const shown = signal(FIRST_CARDS);
  let controller = new AbortController();
  let key = '';

  const cardKey = ({ index, file }: CardTarget) => `${index}:${file.path}`;

  function loadShown() {
    const source = state.activeSource.peek();
    if (source === null) return;
    const targets = cardTargets(state).slice(0, shown.peek());
    const missing = targets.filter((target) => !contents.peek().has(cardKey(target)));
    if (missing.length === 0) return;
    const next = new Map(contents.peek());
    for (const target of missing) next.set(cardKey(target), { kind: 'loading' });
    contents.value = next;
    const { signal: abort } = controller;
    for (const target of missing) {
      const selection = { source, index: target.index, path: target.file.path };
      void load(selection, abort)
        .then(async (content): Promise<CardContent> => {
          if (content.kind !== 'media') return content;
          const [before, after] = await Promise.allSettled([
            loadImage(selection, 'before', content.before, abort),
            loadImage(selection, 'after', content.after, abort),
          ]);
          if (before.status === 'fulfilled' && after.status === 'fulfilled')
            return { kind: 'media', before: before.value, after: after.value };
          // One side failed: the other side's image is released before the card reports the failure.
          for (const side of [before, after])
            if (side.status === 'fulfilled')
              for (const url of blobUrls({ kind: 'media', before: side.value, after: null })) URL.revokeObjectURL(url);
          throw (before.status === 'rejected' ? before.reason : (after as PromiseRejectedResult).reason) as Error;
        })
        .then(
          (content) => {
            settle(target, content, abort);
          },
          (failure: unknown) => {
            settle(
              target,
              { kind: 'error', message: failure instanceof Error ? failure.message : 'Could not open the file.' },
              abort,
            );
          },
        );
    }
  }

  function settle(target: CardTarget, content: CardContent, abort: AbortSignal) {
    if (abort.aborted) {
      for (const url of blobUrls(content)) URL.revokeObjectURL(url);
      return;
    }
    contents.value = new Map(contents.peek()).set(cardKey(target), content);
  }

  /** Render and load the next batch of cards. */
  function more() {
    const total = cardTargets(state).length;
    if (shown.peek() >= total) return;
    shown.value = Math.min(total, shown.peek() + MORE_CARDS);
    loadShown();
  }

  /** Start over when the comparison or the set of files changes; content already loaded for the comparison is kept. */
  function watch() {
    return effect(() => {
      const source = state.activeSource.value;
      const targets = cardTargets(state);
      const next = `${JSON.stringify(source)}|${targets.map(cardKey).join(',')}`;
      if (next === key) return;
      const sameSource = key.split('|')[0] === next.split('|')[0];
      key = next;
      controller.abort();
      controller = new AbortController();
      shown.value = FIRST_CARDS;
      // Loads that were stopped are dropped so they start again when needed.
      const kept = new Map<string, CardContent>();
      for (const [id, content] of contents.peek()) {
        if (sameSource && content.kind !== 'loading') kept.set(id, content);
        else drop(id, content);
      }
      contents.value = kept;
      if (targets.length > 0) loadShown();
    });
  }

  function drop(id: string, content: CardContent) {
    for (const url of blobUrls(content)) URL.revokeObjectURL(url);
    mediaStates.delete(id);
  }

  /** Stop watching, and release every image the cards hold. */
  function watching() {
    const stop = watch();
    return () => {
      stop();
      controller.abort();
      for (const [id, content] of contents.peek()) drop(id, content);
      contents.value = new Map();
      key = '';
    };
  }

  /** The view state of one image card. */
  function media(target: CardTarget): MediaDiffState {
    const id = cardKey(target);
    let view = mediaStates.get(id);
    if (view === undefined) {
      view = createMediaDiffState();
      mediaStates.set(id, view);
    }
    return view;
  }

  function content(target: CardTarget): CardContent {
    return contents.value.get(cardKey(target)) ?? { kind: 'loading' };
  }

  /** The row window every card's diff shares; cards stay below the windowing threshold, so it stays empty. */
  const window = signal<TextDiffState['window']['value']>(null);

  return { contents, shown, more, watch: watching, content, media, window, targets: () => cardTargets(state) };
}

export type SelectedFilesState = ReturnType<typeof createSelectedFiles>;

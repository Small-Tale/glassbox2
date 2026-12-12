import { effect, signal } from 'kerfjs';

import type { ComparisonPreviewAvailability } from '../../shared/contract/renderer-preview.js';
import { createMediaDiffState, type MediaDiffState } from '../diff/media-diff-state.ts';
import { fetchContent, fetchDiagram, fetchMediaImage, type MediaImage } from '../diff/selected-diff.ts';
import type { TextDiffState } from '../diff/text-diff.js';
import type { FileContent, MediaSides } from '../diff/text-diff-model.js';
import type { Definition } from './definition-navigation.js';
import { selectedFiles } from './file-selection.ts';
import type { ReviewFile, ReviewSource, ReviewSourceState } from './review-source.js';

/**
 * GB2-NXF851: with several files selected, the comparison shows one card per file. Cards render in batches, and only
 * rendered cards load their content, so a long selection costs nothing far below the fold.
 */
export const FIRST_CARDS = 6;
export const MORE_CARDS = 6;
/** Past this many rows a card renders only the rows near the viewport (GB2-2N5PPJ). */
export const CARD_ROWS = 400;

/** A card's content; an image card holds both sides ready to show (GB2-JP199Z). */
export type CardContent =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | Exclude<FileContent, { kind: 'media' }>
  | ({ kind: 'media' } & MediaSides<MediaImage> & ComparisonPreviewAvailability);
export type CardTarget = { index: number; file: ReviewFile };
type CardWindow = TextDiffState['window'];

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

type Selection = { source: ReviewSource; index: number; path: string };
type Load = (selection: Selection, abort: AbortSignal) => Promise<FileContent>;
type LoadImage = typeof fetchMediaImage;
type CardDiagram =
  { kind: 'pending' | 'unavailable' } | { kind: 'ready'; images: MediaSides<MediaImage>; shown: boolean };

/** The `blob:` URLs an image card holds, which are revoked when the card's content is dropped. */
function blobUrls(content: CardContent): string[] {
  if (content.kind !== 'media') return [];
  return [content.before?.url, content.after?.url].filter((url): url is string => url?.startsWith('blob:') === true);
}

export function createSelectedFiles(
  state: ReviewSourceState,
  load: Load = fetchContent,
  loadImage: LoadImage = fetchMediaImage,
  loadDiagram = fetchDiagram,
) {
  const contents = signal<ReadonlyMap<string, CardContent>>(new Map());
  const diagrams = signal<ReadonlyMap<string, CardDiagram>>(new Map());
  const guidanceSteps = signal<ReadonlyMap<string, number>>(new Map());
  // Each image card keeps its own view (Focus and zoom), created when its preview first shows (GB2-JP199Z).
  const mediaStates = new Map<string, MediaDiffState>();
  // Each long card keeps its own window of rendered rows (GB2-2N5PPJ).
  const windows = new Map<string, CardWindow>();
  const shown = signal(FIRST_CARDS);
  const extra = signal<number | null>(null);
  const loads = new Map<string, Promise<void>>();
  /** GB2-T8EFA6: the declaration Symbol Outline last showed in a card, marked there until the cards change. */
  const declaration = signal<Definition | null>(null);
  let controller = new AbortController();
  let key = '';

  const cardKey = ({ index, file }: CardTarget) => `${index}:${file.path}`;

  function visibleTargets(targets = cardTargets(state), limit = shown.value, extraIndex = extra.value) {
    const visible = targets.slice(0, limit);
    const revealed = targets.find((target, position) => position >= limit && target.index === extraIndex);
    if (revealed !== undefined) visible.push(revealed);
    return visible;
  }

  function loadShown() {
    const source = state.activeSource.peek();
    if (source === null) return;
    const targets = visibleTargets(cardTargets(state), shown.peek(), extra.peek());
    const missing = targets.filter((target) => !contents.peek().has(cardKey(target)));
    if (missing.length === 0) return;
    const next = new Map(contents.peek());
    for (const target of missing) next.set(cardKey(target), { kind: 'loading' });
    contents.value = next;
    const { signal: abort } = controller;
    for (const target of missing) {
      const selection = { source, index: target.index, path: target.file.path };
      const id = cardKey(target);
      const pending = load(selection, abort)
        .then(async (content): Promise<CardContent> => {
          if (content.kind !== 'media') return content;
          const [before, after] = await Promise.allSettled([
            loadImage(selection, 'before', content.before, abort),
            loadImage(selection, 'after', content.after, abort),
          ]);
          if (before.status === 'fulfilled' && after.status === 'fulfilled')
            return { ...content, before: before.value, after: after.value };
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
        )
        .finally(() => {
          if (loads.get(id) === pending) loads.delete(id);
        });
      loads.set(id, pending);
    }
  }

  /** Render the chosen card while leaving the intervening cards in their lazy batches. */
  async function revealContent(target: CardTarget) {
    const position = cardTargets(state).findIndex(({ index }) => index === target.index);
    if (position < 0) return undefined;
    const abort = controller.signal;
    if (position >= shown.peek()) extra.value = target.index;
    loadShown();
    await loads.get(cardKey(target));
    if (abort.aborted) return undefined;
    const preview = diagrams.peek().get(cardKey(target));
    if (preview?.kind === 'ready' && preview.shown) {
      diagrams.value = new Map(diagrams.peek()).set(cardKey(target), { ...preview, shown: false });
    }
    return { content: content(target), abort };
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

  function resetCardTools() {
    diagrams.value = new Map();
    guidanceSteps.value = new Map();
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
      loads.clear();
      resetCardTools();
      shown.value = FIRST_CARDS;
      extra.value = null;
      declaration.value = null;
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
    windows.delete(id);
  }

  /** Stop watching, and release every image the cards hold. */
  function watching() {
    const stop = watch();
    return () => {
      stop();
      controller.abort();
      loads.clear();
      extra.value = null;
      for (const [id, content] of contents.peek()) drop(id, content);
      contents.value = new Map();
      resetCardTools();
      declaration.value = null;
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

  function diagram(target: CardTarget) {
    return diagrams.value.get(cardKey(target));
  }

  async function toggleDiagram(target: CardTarget) {
    const source = state.activeSource.peek();
    const file = content(target);
    if (source === null || file.kind !== 'text' || file.diagram !== true) return;
    const id = cardKey(target);
    const previous = diagrams.peek().get(id);
    const set = (preview: CardDiagram) => (diagrams.value = new Map(diagrams.peek()).set(id, preview));
    if (previous?.kind === 'ready') {
      set({ ...previous, shown: !previous.shown });
      return;
    }
    if (previous?.kind === 'pending') return;
    const { signal: abort } = controller;
    const pending = { kind: 'pending' } as const;
    const isCurrent = () => !abort.aborted && diagrams.peek().get(id) === pending;
    set(pending);
    try {
      const images = await loadDiagram({ source, index: target.index, path: target.file.path }, file.revision, abort);
      if (isCurrent()) set({ kind: 'ready', images, shown: true });
    } catch {
      if (isCurrent()) set({ kind: 'unavailable' });
    }
  }

  function moveGuidanceStep(target: CardTarget, offset: number) {
    const id = cardKey(target);
    const index = guidanceSteps.peek().get(id) ?? 0;
    guidanceSteps.value = new Map(guidanceSteps.peek()).set(id, Math.max(0, index + offset));
  }

  /** The rows one card's diff renders, kept while the card's content is. */
  function rowWindow(target: CardTarget): CardWindow {
    const id = cardKey(target);
    let rows = windows.get(id);
    if (rows === undefined) {
      rows = signal(null);
      windows.set(id, rows);
    }
    return rows;
  }

  /** GB2-N7C83S: the revision of a shown text card's file, which a comment on its line is anchored to. */
  function textRevision(path: string) {
    const target = cardTargets(state).find(({ file }) => file.path === path);
    const loaded = target === undefined ? undefined : content(target);
    return loaded?.kind === 'text' ? loaded.revision : undefined;
  }

  /** GB2-K06SPH: the rendered cards whose text has loaded, in list order, for Find. */
  function textCards() {
    return visibleTargets().flatMap((target) => {
      const loaded = content(target);
      const preview = diagram(target);
      if (preview?.kind === 'ready' && preview.shown) return [];
      return loaded.kind === 'text' ? [{ path: target.file.path, hunks: loaded.hunks }] : [];
    });
  }

  return {
    textCards,
    contents,
    shown,
    visibleTargets,
    revealContent,
    declaration,
    more,
    watch: watching,
    content,
    diagram,
    toggleDiagram,
    guidanceStep: (target: CardTarget) => guidanceSteps.value.get(cardKey(target)) ?? 0,
    moveGuidanceStep,
    resetCardTools,
    media,
    rowWindow,
    textRevision,
    targets: () => cardTargets(state),
  };
}

export type SelectedFilesState = ReturnType<typeof createSelectedFiles>;

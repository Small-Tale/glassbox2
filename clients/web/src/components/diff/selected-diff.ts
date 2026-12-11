import { effect, signal } from 'kerfjs';

import { renderBuiltinDiagram } from '../../lib/diagrams/browser-diagram.ts';
import type { BuiltinDiagramFormat } from '../../lib/diagrams/diagram-protocol.js';
import type { ComparisonPreviewAvailability } from '../../shared/contract/renderer-preview.js';
import type { ReviewSource, ReviewSourceState } from '../review/review-source.js';
import type { FileContent, MediaMetadata, MediaSides } from './text-diff-model.js';

export type MediaImage = MediaMetadata & { url: string; source?: string };
type Result =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | Exclude<FileContent, { kind: 'media' }>
  | ({ kind: 'media' } & MediaSides<MediaImage> & ComparisonPreviewAvailability);
type Selection = { source: ReviewSource; index: number; path: string };
type PendingToolbar =
  { kind: 'text'; diagramAvailable: boolean } | { kind: 'media'; images: MediaSides<MediaImage>; diagram: boolean };

function svgDataUrl(bytes: Uint8Array): string {
  const chunkSize = 32_768;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

export async function fetchContent(selection: Selection, abort: AbortSignal): Promise<FileContent> {
  const response = await fetch('/api/v1/review/file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(selection),
    signal: abort,
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as FileContent;
}

/**
 * One side of a media file, ready to show: SVG as a data URL with its source, other images as a `blob:` URL the caller
 * revokes when it drops the image.
 */
export async function fetchMediaImage(
  selection: Selection,
  side: 'before' | 'after',
  metadata: MediaMetadata | null,
  abort: AbortSignal,
): Promise<MediaImage | null> {
  if (metadata === null) return null;
  const response = await fetch('/api/v1/review/media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...selection, side, revision: metadata.revision }),
    signal: abort,
  });
  if (!response.ok) throw new Error(await response.text());
  const blob = await response.blob();
  abort.throwIfAborted();
  if (metadata.content_type === 'image/svg+xml') {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    abort.throwIfAborted();
    return { ...metadata, url: svgDataUrl(bytes), source: new TextDecoder().decode(bytes) };
  }
  return { ...metadata, url: URL.createObjectURL(blob) };
}

export async function fetchDiagram(
  selection: Selection,
  revision: string,
  abort: AbortSignal,
): Promise<MediaSides<MediaImage>> {
  const response = await fetch('/api/v1/review/diagram', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...selection, revision: revision }),
    signal: abort,
  });
  if (!response.ok) throw new Error(await response.text());
  const preview = (await response.json()) as
    MediaSides<string> | { format: BuiltinDiagramFormat; sources: MediaSides<string> };
  let rendered: MediaSides<string>;
  if ('sources' in preview) {
    const svgs = await renderBuiltinDiagram(preview.format, [preview.sources.before, preview.sources.after], abort);
    if (svgs === null) throw new Error('Built-in diagram preview unavailable');
    rendered = { before: svgs[0] ?? null, after: svgs[1] ?? null };
  } else {
    rendered = preview;
  }
  abort.throwIfAborted();
  function image(svg: string | null): MediaImage | null {
    if (svg === null) return null;
    const size = new TextEncoder().encode(svg).length;
    return {
      url: `data:image/svg+xml,${encodeURIComponent(svg)}`,
      size,
      content_type: 'image/svg+xml',
      revision: '',
    };
  }
  return { before: image(rendered.before), after: image(rendered.after) };
}

export function selectedDiff(state: ReviewSourceState, load = fetchContent) {
  const result = signal<Result | null>(null);
  const pendingToolbar = signal<PendingToolbar | null>(null);
  const diagram = signal<MediaSides<MediaImage> | null>(null);
  const showDiagram = signal(false);
  const diagramPending = signal(false);
  const diagramError = signal('');
  let renderCurrent: (() => Promise<void>) | undefined;
  let lastSource: ReviewSource | null = null;
  const stop = effect(() => {
    const source = state.activeSource.value;
    const index = state.selected.value;
    const file = index === undefined ? undefined : state.review.value?.files[index];
    const previous = result.peek();
    if (source !== lastSource || file === undefined) pendingToolbar.value = null;
    else if (previous?.kind === 'text') {
      const rendered = showDiagram.peek() ? diagram.peek() : null;
      pendingToolbar.value =
        rendered === null
          ? { kind: 'text', diagramAvailable: previous.diagram === true }
          : { kind: 'media', images: rendered, diagram: true };
    } else if (previous?.kind === 'media') {
      pendingToolbar.value = { kind: 'media', images: previous, diagram: false };
    }
    lastSource = source;
    diagram.value = null;
    showDiagram.value = false;
    diagramPending.value = false;
    diagramError.value = '';
    renderCurrent = undefined;
    if (source === null || index === undefined || file === undefined) {
      result.value = null;
      return;
    }
    const controller = new AbortController();
    const abort = controller.signal;
    result.value = { kind: 'loading' };
    const selection = { source, index, path: file.path };
    const urls: string[] = [];
    renderCurrent = async () => {
      const file = result.value;
      if (file?.kind !== 'text' || file.diagram !== true) return;
      diagramPending.value = true;
      diagramError.value = '';
      try {
        const rendered = await fetchDiagram(selection, file.revision, abort);
        if (abort.aborted) return;
        diagram.value = rendered;
        showDiagram.value = true;
      } catch {
        if (!abort.aborted) diagramError.value = 'Diagram preview unavailable. The source comparison is still open.';
      } finally {
        if (!abort.aborted) diagramPending.value = false;
      }
    };
    async function image(side: 'before' | 'after', metadata: MediaMetadata | null) {
      const loaded = await fetchMediaImage(selection, side, metadata, abort);
      if (loaded?.url.startsWith('blob:') === true) urls.push(loaded.url);
      return loaded;
    }
    void load(selection, abort)
      .then(async (content): Promise<Result> => {
        if (content.kind !== 'media') return content;
        const [before, after] = await Promise.all([image('before', content.before), image('after', content.after)]);
        return { ...content, before, after };
      })
      .then(
        (content) => {
          if (!abort.aborted) {
            result.value = content;
            pendingToolbar.value = null;
          }
        },
        (failure: unknown) => {
          if (!abort.aborted) {
            result.value = {
              kind: 'error',
              message: failure instanceof Error ? failure.message : 'Could not load the selected file.',
            };
            pendingToolbar.value = null;
          }
        },
      );
    return () => {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  });
  async function toggleDiagram() {
    if (diagram.value !== null) showDiagram.value = !showDiagram.value;
    else if (!diagramPending.value) await renderCurrent?.();
  }
  return { result, pendingToolbar, stop, diagram, showDiagram, diagramPending, diagramError, toggleDiagram };
}

import { signal } from 'kerfjs';

import {
  readPreviewMetadata,
  readRenderedPreview,
  type RendererPreviewTarget,
} from '../../shared/contract/renderer-preview.ts';
import { createMediaDiffState, type MediaDiffState } from './media-diff-state.ts';
import type { MediaImage } from './selected-diff.js';

type State =
  | { kind: 'available' }
  | { kind: 'pending' }
  | { kind: 'image'; image: MediaImage }
  | { kind: 'document'; html: string }
  | { kind: 'failed' };

type PreviewEntry = {
  target: RendererPreviewTarget;
  signature: string;
  controller: AbortController;
  state: ReturnType<typeof signal<State>>;
};

async function request(target: RendererPreviewTarget, signal: AbortSignal, revision?: string): Promise<unknown> {
  const response = await fetch('/api/v1/review/renderer-preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target, revision, accept_html: revision === undefined ? undefined : true }),
    signal,
  });
  if (!response.ok) throw new Error('Renderer preview unavailable');
  return (await response.json()) as unknown;
}

async function decodeImage(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
}

export function createRegisteredPreviews(load = request, decode = decodeImage) {
  const entries = signal<ReadonlyMap<string, PreviewEntry>>(new Map());
  const imageViews = new Map<string, MediaDiffState>();
  const group = (key: string) => key.slice(0, key.lastIndexOf(':'));
  let activeContext: unknown;
  function sync(context: unknown, targets: ReadonlyMap<string, RendererPreviewTarget>) {
    const previous = entries.peek();
    const next = new Map<string, PreviewEntry>();
    let changed = previous.size !== targets.size;
    for (const [key, target] of targets) {
      const signature = JSON.stringify(target);
      const existing = previous.get(key);
      if (context === activeContext && existing?.signature === signature) {
        next.set(key, existing);
        continue;
      }
      changed = true;
      next.set(key, {
        target,
        signature,
        controller: new AbortController(),
        state: signal<State>({ kind: 'available' }),
      });
    }
    for (const [key, entry] of previous) {
      if (next.get(key) !== entry) {
        entry.controller.abort();
        imageViews.delete(group(key));
      }
    }
    activeContext = context;
    if (changed) entries.value = next;
  }

  async function toggle(key: string) {
    const entry = entries.peek().get(key);
    if (entry === undefined) return;
    const state = entry.state.peek();
    if (state.kind === 'pending') return;
    if (state.kind === 'image' || state.kind === 'document') {
      const viewer = imageViews.get(group(key));
      if (viewer !== undefined) {
        viewer.mode.value = 'split';
        viewer.focusReturn.value = null;
      }
      entry.state.value = { kind: 'available' };
      return;
    }
    entry.state.value = { kind: 'pending' };
    const { signal: abort } = entry.controller;
    try {
      const { revision } = readPreviewMetadata(await load(entry.target, abort));
      abort.throwIfAborted();
      const result = readRenderedPreview(await load(entry.target, abort, revision));
      abort.throwIfAborted();
      if (result.kind === 'image') await decode(result.url);
      abort.throwIfAborted();
      if (result.kind === 'image') {
        const { url, size, content_type } = result;
        entry.state.value = { kind: 'image', image: { url, size, content_type, revision } };
      } else {
        entry.state.value = result;
      }
    } catch {
      if (!abort.aborted) entry.state.value = { kind: 'failed' };
    }
  }

  return {
    sync,
    clear: () => {
      sync(null, new Map());
    },
    state: (key: string) => entries.value.get(key)?.state.value ?? null,
    visible: () => {
      const visible = new Set<string>();
      for (const [key, entry] of entries.value) {
        if (entry.state.value.kind === 'image') visible.add(group(key));
      }
      return visible;
    },
    viewer: (key: string) => {
      const existing = imageViews.get(key);
      if (existing !== undefined) return existing;
      const viewer = createMediaDiffState();
      imageViews.set(key, viewer);
      return viewer;
    },
    toggle,
  };
}

export type RegisteredPreviews = ReturnType<typeof createRegisteredPreviews>;

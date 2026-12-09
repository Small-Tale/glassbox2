import { signal } from 'kerfjs';

import type { Side } from '../discussion/discussion-state.js';
import type { MediaMode } from './media-mode.js';
import type { RegionBounds } from './media-region.js';

/** The view one Media Diff shows: its mode, zoom, slice, region drawing and Focus return point. */
export function createMediaDiffState() {
  return {
    mode: signal<MediaMode>('split'),
    // The mode the user chose last. `mode` is what the current image can show (HS2-Q3X4BX).
    preferred: signal<MediaMode>('split'),
    zoom: signal(100),
    slice: signal(50),
    drawing: signal(false),
    // Label of the mode that was unavailable for the last file, shown until the user picks one.
    fallback: signal<string | null>(null),
    keyboardRegion: signal<{ side: Side; bounds: RegionBounds } | null>(null),
    // The view a Focus action left, so Exit Focus can restore it (HS2-XJWGYD).
    focusReturn: signal<{ mode: MediaMode; zoom: number } | null>(null),
  };
}

export type MediaDiffState = ReturnType<typeof createMediaDiffState>;

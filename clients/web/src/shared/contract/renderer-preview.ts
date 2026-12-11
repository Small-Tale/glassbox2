import type { ReviewSource } from '../../components/review/review-source.js';

export type PreviewSide = 'before' | 'after';
export type ComparisonPreviewAvailability = { plugin_preview?: PreviewSide[] };
type Selection = { source: ReviewSource; path: string; index?: number };
export type RendererPreviewTarget =
  | { kind: 'comparison'; file: Selection & { index: number }; side: PreviewSide }
  | { kind: 'attachment'; attachment: { selection: Selection; thread: number; attachment: number } };

export function readPreviewMetadata(value: unknown): { revision: string } {
  if (typeof value === 'object' && value !== null && 'revision' in value && typeof value.revision === 'string') {
    return { revision: value.revision };
  }
  throw new Error('Invalid renderer metadata');
}

export function readPreviewImage(value: unknown): { url: string; content_type: string; size: number } {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('content_type' in value) ||
    !('data_base64' in value) ||
    typeof value.data_base64 !== 'string' ||
    value.data_base64.length > Math.ceil((4 * 1024 * 1024) / 3) * 4 ||
    (value.content_type !== 'image/png' &&
      value.content_type !== 'image/webp' &&
      value.content_type !== 'image/svg+xml')
  ) {
    throw new Error('Invalid renderer image');
  }
  const raw = atob(value.data_base64);
  if (raw.length === 0 || raw.length > 4 * 1024 * 1024) throw new Error('Invalid renderer image size');
  return {
    url: `data:${value.content_type};base64,${btoa(raw)}`,
    content_type: value.content_type,
    size: raw.length,
  };
}

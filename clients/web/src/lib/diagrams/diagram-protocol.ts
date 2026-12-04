export type BuiltinDiagramFormat = 'graphviz' | 'mermaid';
export type DiagramRequest = { format: BuiltinDiagramFormat; sources: (string | null)[] };

export function isDiagramRequest(input: unknown): input is DiagramRequest {
  return (
    typeof input === 'object' &&
    input !== null &&
    'format' in input &&
    (input.format === 'graphviz' || input.format === 'mermaid') &&
    'sources' in input &&
    boundedDiagramSources(input.sources)
  );
}

export const maxDiagramSourceBytes = 1024 * 1024;
export const maxDiagramSvgBytes = 4 * 1024 * 1024;

export function fitsUtf8(text: string, maximum: number) {
  return text.length <= maximum && new TextEncoder().encode(text).byteLength <= maximum;
}

export function boundedDiagramSources(input: unknown): input is (string | null)[] {
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.length <= 2 &&
    input.every((side: unknown) => side === null || (typeof side === 'string' && fitsUtf8(side, maxDiagramSourceBytes)))
  );
}

export function isBoundedSvg(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('<svg ') && fitsUtf8(value, maxDiagramSvgBytes);
}

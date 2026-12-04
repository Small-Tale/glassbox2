export const maxMermaidSourceBytes = 1024 * 1024;
export const maxMermaidSvgBytes = 4 * 1024 * 1024;

export function fitsUtf8(text: string, maximum: number) {
  return text.length <= maximum && new TextEncoder().encode(text).byteLength <= maximum;
}

export function boundedMermaidSources(input: unknown): input is (string | null)[] {
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.length <= 2 &&
    input.every((side: unknown) => side === null || (typeof side === 'string' && fitsUtf8(side, maxMermaidSourceBytes)))
  );
}

export function isBoundedSvg(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('<svg ') && fitsUtf8(value, maxMermaidSvgBytes);
}

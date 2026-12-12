export const OUTLINE_BATCH_LIMIT = 128;

export type OutlineSide = 'before' | 'after';
export type OutlineSymbol = { name: string; kind: string; line: number; depth: number };
export type OutlineLocation = { path: string; side: OutlineSide; revision: string; index: number };
export type OutlineBatchFile = Pick<OutlineLocation, 'path' | 'side' | 'index'>;
export type OutlineResult<F = OutlineLocation> =
  | { status: 'found'; file: F; symbols: OutlineSymbol[]; truncated: boolean }
  | { status: 'unsupported' }
  | { status: 'unavailable' };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function ordinal(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function symbol(value: unknown): value is OutlineSymbol {
  return (
    record(value) &&
    typeof value.name === 'string' &&
    typeof value.kind === 'string' &&
    ordinal(value.line, 1) &&
    ordinal(value.depth, 0)
  );
}

export function readOutlineBatch(value: unknown, requested: readonly OutlineBatchFile[]): OutlineResult[] {
  if (!Array.isArray(value) || value.length !== requested.length) throw new Error('Invalid outline response.');
  return requested.map((expected, index) => {
    const entry: unknown = value[index];
    if (record(entry)) {
      if (entry.status === 'unavailable' || entry.status === 'unsupported') return { status: entry.status };
      const { file, symbols, truncated } = entry;
      if (
        entry.status === 'found' &&
        record(file) &&
        typeof file.path === 'string' &&
        file.index === expected.index &&
        file.side === expected.side &&
        typeof file.revision === 'string' &&
        typeof truncated === 'boolean' &&
        Array.isArray(symbols) &&
        symbols.every(symbol)
      ) {
        return {
          status: 'found',
          file: { path: file.path, index: expected.index, side: expected.side, revision: file.revision },
          symbols,
          truncated,
        };
      }
    }
    throw new Error('Invalid outline response.');
  });
}

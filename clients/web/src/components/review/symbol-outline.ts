import { signal } from 'kerfjs';

import {
  OUTLINE_BATCH_LIMIT,
  type OutlineBatchFile,
  type OutlineLocation,
  type OutlineResult as Result,
  type OutlineSide,
  type OutlineSymbol,
  readOutlineBatch,
} from '../../shared/contract/symbol-outline.ts';
import { type Definition, supportsDefinitions } from './definition-navigation.ts';
import type { ReviewSource } from './review-source.js';

export type { OutlineSide, OutlineSymbol };
export type OutlineFile = OutlineLocation & { diff_revision: string; text: string };
export type OutlineResult = Result<OutlineFile>;
type Selection = { source: ReviewSource; index: number; path: string; revision: string };
export type CardSelection = Omit<Selection, 'revision'> & { status: string; previousPath?: string };
export type OutlineGroup = { file: OutlineLocation; symbols: OutlineSymbol[]; truncated: boolean };
export type GroupedDeclaration = { file: OutlineLocation; symbol: OutlineSymbol };
export type OutlineNode = { id: string; symbol: OutlineSymbol; children: OutlineNode[] };

export async function requestOutline({ revision, ...selection }: Selection, side: OutlineSide, signal?: AbortSignal) {
  const response = await fetch('/api/v1/review/outline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ selection, revision, side }),
    signal,
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as OutlineResult;
}

async function requestBatch(source: ReviewSource, files: readonly OutlineBatchFile[], signal: AbortSignal) {
  const response = await fetch('/api/v1/review/outline-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, files }),
    signal,
  });
  if (!response.ok) throw new Error(await response.text());
  return readOutlineBatch(await response.json(), files);
}

/** The sides a file has: an added file has only After and a deleted file only Before. */
export function outlineSides(status: string): OutlineSide[] {
  if (status === 'added') return ['after'];
  if (status === 'deleted') return ['before'];
  return ['before', 'after'];
}

/** The side an outline shows for a file: the chosen side, or the only side an added or deleted file has. */
export function outlineSide(status: string, wanted: OutlineSide): OutlineSide {
  const sides = outlineSides(status);
  return sides.includes(wanted) ? wanted : (sides[0] ?? 'after');
}

/** `prefix` keeps symbol ids apart when several files share one tree (GB2-T8EFA6). */
export function outlineTree(symbols: readonly OutlineSymbol[], filter: string, prefix = 'symbol:'): OutlineNode[] {
  const roots: OutlineNode[] = [];
  const open: OutlineNode[] = [];
  symbols.forEach((symbol, index) => {
    const node: OutlineNode = { id: `${prefix}${index}`, symbol, children: [] };
    while ((open.at(-1)?.symbol.depth ?? -1) >= symbol.depth) open.pop();
    (open.at(-1)?.children ?? roots).push(node);
    open.push(node);
  });
  const query = filter.trim().toLocaleLowerCase();
  if (query === '') return roots;
  const keep = (nodes: OutlineNode[], inherited: boolean): OutlineNode[] =>
    nodes.flatMap((node) => {
      const matches = inherited || node.symbol.name.toLocaleLowerCase().includes(query);
      const children = keep(node.children, matches);
      return matches || children.length > 0 ? [{ ...node, children }] : [];
    });
  return keep(roots, false);
}

/** A file group's id in the grouped outline, and the prefix of its symbols' ids. */
export const outlineGroupId = (group: number) => `outline-file:${group}`;
export const outlineGroupSymbol = (group: number) => `symbol:${group}:`;

/** GB2-T8EFA6: the grouped outline's files that keep a declaration after the filter, each with its symbol tree. */
export function outlineGroups(groups: readonly OutlineGroup[], filter: string) {
  return groups.flatMap((group, index) => {
    const nodes = outlineTree(group.symbols, filter, outlineGroupSymbol(index));
    return nodes.length === 0 ? [] : [{ id: outlineGroupId(index), group, nodes }];
  });
}

/** The group and symbol a grouped outline row id (`symbol:<group>:<symbol>`) names. */
export function groupedSymbol(groups: readonly OutlineGroup[], id: string) {
  const match = /^symbol:(\d+):(\d+)$/u.exec(id);
  if (match === null) return undefined;
  const group = groups[Number(match[1])];
  const symbol = group?.symbols[Number(match[2])];
  return group === undefined || symbol === undefined ? undefined : { group, symbol };
}

export function createSymbolOutline(fetchOutline = requestOutline, fetchBatch = requestBatch) {
  const side = signal<OutlineSide>('after');
  /** One file's outline, or one outline grouped by the files shown as cards (GB2-T8EFA6). */
  const scope = signal<'file' | 'cards'>('file');
  const groups = signal<OutlineGroup[] | null>(null);
  const result = signal<OutlineResult | null>(null);
  const loading = signal(false);
  const error = signal('');
  const filter = signal('');
  const collapsed = signal<ReadonlySet<string>>(new Set());
  let sequence = 0;
  let loaded = '';
  let pending: AbortController | undefined;

  /** Loads the outline for the selection and side; the same selection, revision and side is served from memory. */
  async function load(selection: Selection, wanted: OutlineSide) {
    const key = JSON.stringify([selection.source, selection.index, selection.path, selection.revision, wanted]);
    if (key === loaded && result.value !== null) return;
    const request = ++sequence;
    pending?.abort();
    loaded = '';
    loading.value = true;
    error.value = '';
    result.value = null;
    try {
      const next = await fetchOutline(selection, wanted);
      if (sequence !== request) return;
      result.value = next;
      loaded = key;
    } catch (failure) {
      if (sequence === request)
        error.value = failure instanceof Error ? failure.message : 'Could not read the outline.';
    } finally {
      if (sequence === request) loading.value = false;
    }
  }

  /** Load declarations for the selection without fetching card contents. */
  async function loadCards(selections: readonly CardSelection[], wanted: OutlineSide, refresh = false) {
    const source = selections[0]?.source;
    const files = selections
      .filter(
        ({ path, previousPath }) =>
          supportsDefinitions(path) || (previousPath !== undefined && supportsDefinitions(previousPath)),
      )
      .map(({ index, path, status }) => ({ index, path, side: outlineSide(status, wanted) }));
    const key = JSON.stringify([source, files]);
    if (!refresh && key === loaded && groups.peek() !== null) return;
    const request = ++sequence;
    pending?.abort();
    pending = new AbortController();
    const { signal: abort } = pending;
    loaded = '';
    loading.value = true;
    error.value = '';
    groups.value = null;
    try {
      const results: Result[] = [];
      if (source !== undefined) {
        for (let start = 0; start < files.length; start += OUTLINE_BATCH_LIMIT) {
          abort.throwIfAborted();
          results.push(...(await fetchBatch(source, files.slice(start, start + OUTLINE_BATCH_LIMIT), abort)));
        }
      }
      if (sequence !== request) return;
      groups.value = results.flatMap((found) =>
        found.status === 'found' && found.symbols.length > 0
          ? [{ file: found.file, symbols: found.symbols, truncated: found.truncated }]
          : [],
      );
      loaded = key;
    } catch (failure) {
      if (sequence === request)
        error.value = failure instanceof Error ? failure.message : 'Could not read the outline.';
    } finally {
      if (sequence === request) loading.value = false;
    }
  }

  /** The destination of a declaration in the single-file outline. */
  function destination(symbol: OutlineSymbol): Definition | undefined {
    const current = result.value;
    if (current?.status !== 'found') return undefined;
    return { ...current.file, line: symbol.line };
  }

  function reset() {
    sequence++;
    pending?.abort();
    pending = undefined;
    loaded = '';
    side.value = 'after';
    scope.value = 'file';
    groups.value = null;
    result.value = null;
    loading.value = false;
    error.value = '';
    filter.value = '';
    collapsed.value = new Set();
  }

  return { side, scope, groups, result, loading, error, filter, collapsed, load, loadCards, destination, reset };
}

export type SymbolOutline = ReturnType<typeof createSymbolOutline>;

import { signal } from 'kerfjs';

import { type Definition, supportsDefinitions } from './definition-navigation.ts';
import type { ReviewSource } from './review-source.js';

/** HS2-E3YMJ5: the declarations of the displayed file on one side, and the jump to each. */
export type OutlineSide = 'before' | 'after';
export type OutlineSymbol = { name: string; kind: string; line: number; depth: number };
export type OutlineFile = {
  path: string;
  side: OutlineSide;
  revision: string;
  diff_revision: string;
  index: number;
  text: string;
};
export type OutlineResult =
  | { status: 'found'; file: OutlineFile; symbols: OutlineSymbol[]; truncated: boolean }
  | { status: 'unsupported' }
  | { status: 'unavailable' };
type Selection = { source: ReviewSource; index: number; path: string; revision: string };
/** A shown card's file, with the status that decides which sides it has (GB2-T8EFA6). */
export type CardSelection = Selection & { status: string };
/** One card's declarations in the grouped outline. */
export type OutlineGroup = { file: OutlineFile; symbols: OutlineSymbol[]; truncated: boolean };
export type OutlineNode = { id: string; symbol: OutlineSymbol; children: OutlineNode[] };

async function request({ revision, ...selection }: Selection, side: OutlineSide) {
  const response = await fetch('/api/v1/review/outline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ selection, revision, side }),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as OutlineResult;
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

export function createSymbolOutline(fetchOutline = request) {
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

  /** Loads the outline for the selection and side; the same selection, revision and side is served from memory. */
  async function load(selection: Selection, wanted: OutlineSide) {
    const key = JSON.stringify([selection.source, selection.index, selection.path, selection.revision, wanted]);
    if (key === loaded && result.value !== null) return;
    const request = ++sequence;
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

  /**
   * Loads every card's outline on `wanted`, or its only side. Files without definitions support are not asked, and a
   * file with nothing to outline has no group. The same files, revisions and side are served from memory.
   */
  async function loadCards(selections: readonly CardSelection[], wanted: OutlineSide) {
    const asked = selections
      .filter(({ path }) => supportsDefinitions(path))
      .map(({ status, ...selection }) => ({ selection, side: outlineSide(status, wanted) }));
    const key = JSON.stringify(
      asked.map(({ selection: { source, index, path, revision }, side: chosen }) => [
        source,
        index,
        path,
        revision,
        chosen,
      ]),
    );
    if (key === loaded && groups.value !== null) return;
    const request = ++sequence;
    loaded = '';
    loading.value = true;
    error.value = '';
    groups.value = null;
    try {
      const results = await Promise.all(asked.map(({ selection, side: chosen }) => fetchOutline(selection, chosen)));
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

  /** The destination a chosen declaration reveals: the displayed version of the file at the declaration's line. */
  function destination(symbol: OutlineSymbol, file?: OutlineFile): Definition | undefined {
    const current = result.value;
    const shown = file ?? (current?.status === 'found' ? current.file : undefined);
    if (shown === undefined) return undefined;
    return { ...shown, diff_revision: shown.diff_revision, line: symbol.line };
  }

  function reset() {
    sequence++;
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

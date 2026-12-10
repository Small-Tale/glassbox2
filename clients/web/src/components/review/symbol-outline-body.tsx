import { Badge } from '@kerfjs/ui/badge';
import { EmptyState } from '@kerfjs/ui/empty-state';
import { StateBanner } from '@kerfjs/ui/state-banner';
import { TreeList, type TreeListNode } from '@kerfjs/ui/tree-list';

import { outlineGroups, type OutlineNode, outlineTree, type SymbolOutline } from './symbol-outline.js';
/* eslint-disable kerfjs/ui-wiring -- GB2-YVE2W8: The app navigator wires TreeList once at the shared root. */

export const outlineSideLabels = { before: 'Before', after: 'After' } as const;

export const outlineUnavailable =
  'Symbol outlines are available for Rust, TypeScript, JavaScript and Python files in Git comparisons.';

function toTreeNode(node: OutlineNode): TreeListNode {
  return {
    id: node.id,
    label: node.symbol.name,
    description: `Line ${node.symbol.line}`,
    trailing: (
      <Badge size="compact" tone="neutral" title={node.symbol.kind} label={node.symbol.kind}>
        {node.symbol.kind}
      </Badge>
    ),
    children: node.children.length === 0 ? undefined : node.children.map(toTreeNode),
  };
}

function symbolTree(id: string, nodes: TreeListNode[], state: SymbolOutline) {
  return (
    <TreeList
      id={`${id}-symbols`}
      label="Symbols"
      nodes={nodes}
      expanded={nodes.flatMap(expandedIds).filter((node) => !state.collapsed.value.has(node))}
      action="outline-symbol-select"
      toggleAction="outline-symbol-toggle"
      density="compact"
    />
  );
}

function expandedIds(node: TreeListNode): string[] {
  return node.children === undefined ? [] : [node.id, ...node.children.flatMap(expandedIds)];
}

/** GB2-T8EFA6: the declarations of every card's file, one group per file that has any. */
function cardSymbols(id: string, state: SymbolOutline) {
  const groups = state.groups.value;
  if (groups === null) return <EmptyState busy={state.loading.value} title="Reading the Outline" />;
  if (groups.length === 0) {
    return (
      <EmptyState
        title="No Declarations"
        detail={`Glassbox found no declarations in these files. ${outlineUnavailable}`}
      />
    );
  }
  const shown = outlineGroups(groups, state.filter.value);
  const truncated = groups.filter((group) => group.truncated).map((group) => group.file.path);
  return (
    <>
      {truncated.length > 0 ? (
        <StateBanner
          tone="info"
          title="Outline Shortened"
          detail={`Showing the first declarations of ${truncated.join(', ')}.`}
        />
      ) : null}
      {shown.length === 0 ? (
        <EmptyState title="No Matching Symbols" />
      ) : (
        symbolTree(
          id,
          shown.map(({ id: group, group: { file }, nodes }) => ({
            id: group,
            label: file.path,
            children: nodes.map(toTreeNode),
          })),
          state,
        )
      )}
    </>
  );
}

export function SymbolOutlineBody({ id, state }: { id: string; state: SymbolOutline }) {
  const error = state.error.value;
  if (error !== '') return <StateBanner tone="danger" urgency="alert" title="Outline Error" detail={error} />;
  if (state.scope.value === 'cards') return cardSymbols(id, state);
  const result = state.result.value;
  if (result === null) return <EmptyState busy={state.loading.value} title="Reading the Outline" />;
  const side = outlineSideLabels[state.side.value];
  if (result.status === 'unsupported') return <EmptyState title="Outline Unavailable" detail={outlineUnavailable} />;
  if (result.status === 'unavailable') {
    return (
      <EmptyState
        title="Nothing to Outline"
        detail={`This file has no readable source on the ${side} side, or it is too large to read.`}
      />
    );
  }
  if (result.symbols.length === 0) {
    return <EmptyState title="No Declarations" detail={`Glassbox found no declarations in the ${side} version.`} />;
  }
  const nodes = outlineTree(result.symbols, state.filter.value);
  return (
    <>
      {result.truncated ? (
        <StateBanner
          tone="info"
          title="Outline Shortened"
          detail={`Showing the first ${result.symbols.length} declarations.`}
        />
      ) : null}
      {nodes.length === 0 ? <EmptyState title="No Matching Symbols" /> : symbolTree(id, nodes.map(toTreeNode), state)}
    </>
  );
}

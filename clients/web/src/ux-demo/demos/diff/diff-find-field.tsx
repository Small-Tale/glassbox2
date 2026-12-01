import { CatalogExampleStack } from '@kerfjs/ui/catalog';
import { ListInsetControl } from '@kerfjs/ui/list-inset-control';
import { Toolbar } from '@kerfjs/ui/toolbar';

import { diffBlocks, noExpansion } from '../../../components/diff/context-expansion.js';
import { createFindState, findMatches, findReadout, findResult } from '../../../components/diff/diff-find.js';
import { DiffFindControls, wireDiffFind } from '../../../components/diff/diff-find-controls.js';
import { focusedExamples, resetDemo, wireDemoAction } from '../focused-examples.js';
import { fixtureHunks } from './text-fixtures.js';

const id = 'focused-find-field';
const state = createFindState();
const blocks = diffBlocks(fixtureHunks, 27, noExpansion);
state.open.value = true;
function field() {
  const result = findResult(blocks, state.query.value, state.current.value);
  return <DiffFindControls id={id} state={state} readout={findReadout(result)} matches={result.matches.length} />;
}

export function DiffFindFieldDemo() {
  return (
    <CatalogExampleStack rootAttributes={{ 'data-demo': 'diff-find-field' }}>
      {focusedExamples({
        populated: <Toolbar label="Find in Diff" trailing={field()} />,
        overflow: <Toolbar label="Find in a Long Comparison" trailing={field()} />,
        viewport: { width: 'full' },
      })}
      <ListInsetControl sides="rl">{resetDemo(id)}</ListInsetControl>
    </CatalogExampleStack>
  );
}

export function wireDiffFindFieldDemo(root: HTMLElement) {
  const find = wireDiffFind(root, id, state, () => findMatches(blocks, state.query.peek()).length);
  const reset = wireDemoAction(root, `${id}:reset`, () => {
    state.query.value = '';
    state.current.value = 0;
    state.open.value = true;
    state.revision.value++;
  });
  return () => {
    find();
    reset();
  };
}

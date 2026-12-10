import assert from 'node:assert/strict';
import test from 'node:test';

import { CLICK_SLOP, isCommentClick, lineOf } from '../src/components/diff/line-cursor.ts';

test('GB2-3M3676 a line cell stands for its side, and an Inline cell for the side its change belongs to', () => {
  assert.deepEqual(lineOf({ side: 'before', beforeLine: '12' }), { side: 'before', line: 12 });
  assert.deepEqual(lineOf({ side: 'after', afterLine: '14' }), { side: 'after', line: 14 });
  assert.deepEqual(lineOf({ side: 'both', change: 'context', beforeLine: '3', afterLine: '4' }), {
    side: 'after',
    line: 4,
  });
  assert.deepEqual(lineOf({ side: 'both', change: 'removed', beforeLine: '3' }), { side: 'before', line: 3 });
  assert.deepEqual(lineOf({ side: 'both', change: 'added', afterLine: '5' }), { side: 'after', line: 5 });
  assert.equal(lineOf({ side: 'after' }), undefined, 'a blank cell');
  assert.equal(lineOf({ side: 'before', beforeLine: 'x' }), undefined);
  assert.equal(lineOf({}), undefined);
});

test('GB2-3M3676 only a single plain click that neither selects nor clears a selection opens a comment', () => {
  const click = { button: 0, detail: 1, modified: false, moved: 0, selectedAtPress: false, selectedNow: false };
  assert(isCommentClick(click));
  assert(isCommentClick({ ...click, moved: CLICK_SLOP }), 'a tremor is still a click');
  assert(isCommentClick({ ...click, detail: 0 }), 'a synthesized click');
  for (const [change, reason] of [
    [{ moved: CLICK_SLOP + 1 }, 'a drag'],
    [{ selectedNow: true }, 'a click that ends with text selected'],
    [{ selectedAtPress: true }, 'a click that clears a selection'],
    [{ detail: 2 }, 'the second click of a double-click'],
    [{ modified: true }, 'Cmd/Ctrl-click jumps to a definition'],
    [{ button: 2 }, 'a secondary click'],
  ]) {
    assert(!isCommentClick({ ...click, ...change }), reason);
  }
});

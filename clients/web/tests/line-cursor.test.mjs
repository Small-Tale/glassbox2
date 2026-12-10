import assert from 'node:assert/strict';
import test from 'node:test';

import { CLICK_SLOP, cursorAt, cursorEnds, isCommentClick, lineOf } from '../src/components/diff/line-cursor.ts';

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

const line = (kind, before, after) => ({
  kind,
  before_line: before,
  after_line: after,
  text: '',
  ends_with_newline: true,
});

test('GB2-TXVC77 Home and End reach the first and last line on each Side by Side side, skipping blanks', () => {
  const hunk = { kind: 'range', hunk: {} };
  const rows = [
    hunk,
    { kind: 'split', before: undefined, after: line('added', null, 1) },
    { kind: 'split', before: line('context', 4, 2), after: line('context', 4, 2) },
    { kind: 'expand', block: {} },
    { kind: 'split', before: line('removed', 9, null), after: undefined },
  ];
  assert.deepEqual(cursorEnds(rows), {
    after: { first: { row: 1, side: 'after', line: 1 }, last: { row: 2, side: 'after', line: 2 } },
    before: { first: { row: 2, side: 'before', line: 4 }, last: { row: 4, side: 'before', line: 9 } },
  });
});

test("GB2-TXVC77 Inline Home and End follow reading order and each line's own side", () => {
  const rows = [
    { kind: 'range', hunk: {} },
    { kind: 'inline', line: line('removed', 3, null) },
    { kind: 'inline', line: line('context', 4, 3) },
    { kind: 'inline', line: line('added', null, 4) },
  ];
  assert.deepEqual(cursorEnds(rows), {
    any: { first: { row: 1, side: 'before', line: 3 }, last: { row: 3, side: 'after', line: 4 } },
  });
  assert.deepEqual(cursorEnds([{ kind: 'inline', line: line('context', 7, 8) }]).any, {
    first: { row: 0, side: 'after', line: 8 },
    last: { row: 0, side: 'after', line: 8 },
  });
});

test('GB2-TXVC77 a diff with no lines gives Home and End nowhere to go', () => {
  assert.deepEqual(cursorEnds([]), {});
  assert.deepEqual(cursorEnds([{ kind: 'range', hunk: {} }]), {});
});

test('GB2-T8EFA6 the cursor reaches a declaration on its side, or nowhere when no row shows its line', () => {
  const split = [
    { kind: 'range', hunk: {} },
    { kind: 'split', before: line('removed', 3, null), after: line('added', null, 3) },
    { kind: 'split', before: line('context', 4, 4), after: line('context', 4, 4) },
  ];
  assert.deepEqual(cursorAt(split, 'before', 3), { row: 1, side: 'before', line: 3 });
  assert.deepEqual(cursorAt(split, 'after', 4), { row: 2, side: 'after', line: 4 });
  assert.equal(cursorAt(split, 'after', 40), undefined, 'outside the shown lines');
  const inline = [
    { kind: 'inline', line: line('removed', 3, null) },
    { kind: 'inline', line: line('context', 5, 4) },
  ];
  assert.deepEqual(cursorAt(inline, 'before', 3), { row: 0, side: 'before', line: 3 });
  assert.deepEqual(
    cursorAt(inline, 'before', 5),
    { row: 1, side: 'after', line: 4 },
    'Inline shows an unchanged line as its after side',
  );
  assert.equal(cursorAt([], 'after', 1), undefined);
});

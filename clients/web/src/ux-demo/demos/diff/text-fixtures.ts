import type { TextHunk } from '../../../components/diff/text-diff-model.js';

export const fixtureHunks: TextHunk[] = [
  {
    before_start: 21,
    before_count: 4,
    after_start: 21,
    after_count: 6,
    lines: [
      {
        before_line: 21,
        after_line: 21,
        kind: 'context',
        text: 'export async function writeBundle(review: Review) {',
        ends_with_newline: true,
      },
      {
        before_line: 22,
        after_line: 22,
        kind: 'context',
        text: '  const path = bundlePath(review.id);',
        ends_with_newline: true,
      },
      {
        before_line: 23,
        after_line: null,
        kind: 'removed',
        text: '  await writeFile(path, serialize(review));',
        ends_with_newline: true,
      },
      {
        before_line: null,
        after_line: 23,
        kind: 'added',
        text: '  const temporary = path + ".tmp";',
        ends_with_newline: true,
      },
      {
        before_line: null,
        after_line: 24,
        kind: 'added',
        text: '  await writeFile(temporary, serialize(review));',
        ends_with_newline: true,
      },
      {
        before_line: null,
        after_line: 25,
        kind: 'added',
        text: '  await rename(temporary, path);',
        ends_with_newline: true,
      },
      { before_line: 24, after_line: 26, kind: 'context', text: '}', ends_with_newline: true },
    ],
  },
];

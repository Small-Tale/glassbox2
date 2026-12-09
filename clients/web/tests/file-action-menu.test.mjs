import assert from 'node:assert/strict';
import test from 'node:test';

import { copiedMessage, fileActionCommands, severalFilesReason } from '../src/components/review/file-action-menu.ts';

// GB2-CT90CY: the Changed Files commands act on every selected file.
const labels = (commands) => commands.map(({ label, disabled }) => `${label}${disabled ? ' (disabled)' : ''}`);

test('GB2-CT90CY one file keeps the single-file commands', () => {
  assert.deepEqual(
    labels(
      fileActionCommands({ count: 1, hasSource: true, difftool: false, progress: { allReviewed: false, ready: true } }),
    ),
    ['Mark Reviewed', 'Copy Relative Path', 'Copy Absolute Path', 'Reveal in File Manager', 'Open in Default Editor'],
  );
  const reviewed = fileActionCommands({
    count: 1,
    hasSource: true,
    difftool: false,
    progress: { allReviewed: true, ready: true },
  });
  assert.equal(reviewed[0].label, 'Mark as Unreviewed');
  assert.equal(reviewed[0].unmark, true);
});

test('GB2-CT90CY several files count in the labels and disable one-at-a-time commands with a reason', () => {
  const commands = fileActionCommands({
    count: 3,
    hasSource: true,
    difftool: false,
    progress: { allReviewed: false, ready: true },
  });
  assert.deepEqual(labels(commands), [
    'Mark 3 Files Reviewed',
    'Copy 3 Relative Paths',
    'Copy 3 Absolute Paths',
    'Reveal in File Manager (disabled)',
    'Open in Default Editor (disabled)',
  ]);
  assert.equal(commands[3].disabledReason, severalFilesReason);
  assert.equal(commands[0].unmark, false);
  const all = fileActionCommands({
    count: 3,
    hasSource: true,
    difftool: false,
    progress: { allReviewed: true, ready: true },
  });
  assert.equal(all[0].label, 'Mark 3 Files as Unreviewed');
  assert.equal(all[0].unmark, true);
});

test('GB2-CT90CY no selection, no source, a pending mark and difftool inputs disable what they must', () => {
  assert.ok(
    fileActionCommands({
      count: 0,
      hasSource: true,
      difftool: false,
      progress: { allReviewed: true, ready: true },
    }).every((command) => command.disabled),
  );
  assert.ok(fileActionCommands({ count: 2, hasSource: false, difftool: false }).every((command) => command.disabled));
  assert.equal(
    fileActionCommands({
      count: 2,
      hasSource: true,
      difftool: false,
      progress: { allReviewed: false, ready: false },
    })[0].disabled,
    true,
  );
  assert.deepEqual(labels(fileActionCommands({ count: 2, hasSource: true, difftool: true })), [
    'Copy 2 Relative Paths',
    'Copy 2 Absolute Paths (disabled)',
    'Reveal in File Manager (disabled)',
    'Open in Default Editor (disabled)',
  ]);
});

test('GB2-CT90CY copy messages count the paths', () => {
  assert.equal(copiedMessage('copy_relative', 1), 'Relative path copied.');
  assert.equal(copiedMessage('copy_absolute', 1), 'Absolute path copied.');
  assert.equal(copiedMessage('copy_relative', 4), '4 relative paths copied.');
  assert.equal(copiedMessage('copy_absolute', 2), '2 absolute paths copied.');
});

import assert from 'node:assert/strict';

const labels = [
  'Mark Reviewed',
  'Copy Relative Path',
  'Copy Absolute Path',
  'Reveal in File Manager',
  'Open in Default Editor',
];

// GB2-6B3RH6: measure the bar and all of its controls in the same layout frame.
export async function assertCenteredFileActions(group, expectedRows) {
  await group.waitFor();
  const geometry = await group.evaluate((element) => ({
    bar: element.getBoundingClientRect().toJSON(),
    controls: Array.from(element.querySelectorAll('button'), (button) => ({
      name: button.getAttribute('aria-label'),
      pressed: button.getAttribute('aria-pressed'),
      ...button.getBoundingClientRect().toJSON(),
    })),
  }));
  const observed = JSON.stringify(geometry);
  const { bar, controls } = geometry;
  assert.deepEqual(
    controls.map(({ name }) => name),
    labels,
    observed,
  );
  assert.deepEqual(
    controls.filter(({ pressed }) => pressed !== null).map(({ name }) => name),
    ['Mark Reviewed'],
    observed,
  );
  const rows = [];
  for (const control of controls) {
    assert(control.width > 0 && control.height > 0, observed);
    assert(control.left >= bar.left && control.right <= bar.right, observed);
    assert(control.top >= bar.top && control.bottom <= bar.bottom, observed);
    const row = rows.at(-1);
    if (row && Math.abs(row[0].top - control.top) <= 1) row.push(control);
    else rows.push([control]);
  }
  assert.equal(rows.length, expectedRows, observed);
  for (const row of rows) {
    const leftGap = row[0].left - bar.left;
    const rightGap = bar.right - row.at(-1).right;
    assert(Math.abs(leftGap - rightGap) <= 1, `file action row is centered: ${observed}`);
  }
  return controls.map(({ width, height }) => [width, height]);
}

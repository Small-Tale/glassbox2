import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

import { createRegisteredPreviews } from '../src/components/diff/registered-previews.ts';

const fixture = { content_type: 'image/svg+xml', data_base64: btoa('<svg/>') };
const file = { source: { kind: 'paths', before: 'before', after: 'after' }, index: 0, path: 'drawing.psd' };
const targets = new Map(['before', 'after'].map((side) => [side, { kind: 'comparison', file, side }]));

test('GB2-TKS6TB sides render independently and reject obsolete results after context changes', async () => {
  const renders = new Map();
  const previews = createRegisteredPreviews(
    (target, abort, revision) => {
      if (revision === undefined) return Promise.resolve({ revision: target.side });
      assert.equal(revision, target.side);
      return new Promise((resolve) => renders.set(target.side, { resolve, abort }));
    },
    () => Promise.resolve(),
  );
  const context = {};
  previews.sync(context, targets);
  await setImmediate();
  const before = previews.toggle('before');
  const after = previews.toggle('after');
  await setImmediate();
  renders.get('after').resolve(fixture);
  await after;
  assert.equal(previews.state('after').kind, 'image');
  assert.equal(previews.state('before').kind, 'pending');
  previews.sync(context, targets);
  assert.equal(renders.get('before').abort.aborted, false);
  previews.clear();
  assert.equal(renders.get('before').abort.aborted, true);
  renders.get('before').resolve(fixture);
  await before;
  assert.equal(previews.state('before'), null);
  assert.equal(previews.state('after'), null);
});

test('GB2-TKS6TB rejected renderer images keep the preview action retryable', async () => {
  let probes = 0;
  let attempts = 0;
  const previews = createRegisteredPreviews(
    (_target, _abort, revision) => {
      if (revision === undefined) return Promise.resolve({ revision: String(++probes) });
      assert.equal(revision, String(probes));
      return Promise.resolve(++attempts === 1 ? { ...fixture, content_type: 'application/pdf' } : fixture);
    },
    () => Promise.resolve(),
  );
  previews.sync({}, new Map([['before', targets.get('before')]]));
  await setImmediate();
  await previews.toggle('before');
  assert.equal(previews.state('before').kind, 'failed');
  await previews.toggle('before');
  assert.equal(probes, 2);
  assert.equal(previews.state('before').kind, 'image');
  await previews.toggle('before');
  assert.equal(previews.state('before').kind, 'available');
  previews.clear();
});

test('GB2-T6MTGV keeps typed static documents separate from decoded images', async () => {
  let response = { content_type: 'text/html', data_base64: '/w==' };
  const previews = createRegisteredPreviews((_target, _abort, revision) =>
    Promise.resolve(revision === undefined ? { revision: 'fixture' } : response),
  );
  previews.sync({}, new Map([['0:after', targets.get('after')]]));
  await previews.toggle('0:after');
  assert.equal(previews.state('0:after').kind, 'failed');
  response = { content_type: 'text/html', data_base64: btoa('<h1>Static report</h1>') };
  await previews.toggle('0:after');
  assert.deepEqual(previews.state('0:after'), { kind: 'document', html: '<h1>Static report</h1>' });
  assert.equal(previews.visible().size, 0);
  await previews.toggle('0:after');
  assert.equal(previews.state('0:after').kind, 'available');
  previews.clear();
});

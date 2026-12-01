import assert from 'node:assert/strict';
import test from 'node:test';

import { rustBuildEnv } from '../scripts/rust-build-env.mjs';

test('GB2-5T4RVM preserves a working sccache wrapper and probes the configured compiler', (context) => {
  const env = { CARGO_BUILD_RUSTC_WRAPPER: 'sccache.exe', RUSTC: 'custom-rustc' };
  const run = context.mock.fn(() => ({ status: 0 }));
  assert.equal(rustBuildEnv('repository', env, run), env);
  assert.deepEqual(run.mock.calls[0].arguments, [
    'sccache.exe',
    ['custom-rustc', '-vV'],
    { cwd: 'repository', env, stdio: 'ignore', timeout: 10_000 },
  ]);
});

test('GB2-5T4RVM disables an unavailable sccache for the rebuild environment', (context) => {
  const env = { RUSTC_WRAPPER: 'sccache', CARGO_INSTALL_ROOT: 'isolated-install' };
  for (const status of [2, null]) {
    const run = context.mock.fn(() => ({ status }));
    assert.deepEqual(rustBuildEnv('repository', env, run), { ...env, RUSTC_WRAPPER: '' });
    assert.deepEqual(run.mock.calls[0].arguments[1], ['rustc', '-vV']);
    assert.equal(env.RUSTC_WRAPPER, 'sccache');
  }
});

test('GB2-5T4RVM leaves custom wrappers and explicit wrapper opt-outs alone', (context) => {
  const run = context.mock.fn();
  for (const env of [
    {},
    { RUSTC_WRAPPER: 'custom-wrapper' },
    { RUSTC_WRAPPER: '', CARGO_BUILD_RUSTC_WRAPPER: 'sccache' },
  ]) {
    assert.equal(rustBuildEnv('repository', env, run), env);
  }
  assert.equal(run.mock.callCount(), 0);
});

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import test from 'node:test';

import { acquireFixtureLock } from '../demo-capture/fixture-lock.mjs';

test('GB2-7JSV48 a waiting capture can abort and acquire the fixture after its previous owner crashes', async (context) => {
  const module = new URL('../demo-capture/fixture-lock.mjs', import.meta.url).href;
  const owner = spawn(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      'const lock = await (await import(process.argv[1])).bindIsolatedFixtureLock(); console.log(lock.port);',
      module,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const exited = once(owner, 'exit');
  context.after(async () => {
    owner.kill('SIGKILL');
    await exited;
  });
  const output = createInterface({ input: owner.stdout });
  const [ready] = await Promise.race([once(output, 'line'), exited.then(() => [])]);
  const port = Number(ready);
  assert(Number.isInteger(port) && port > 0, 'The fixture owner published its bound port');
  await assert.rejects(
    async () => {
      const release = await acquireFixtureLock(AbortSignal.timeout(100), port);
      await release();
    },
    { name: 'TimeoutError' },
  );

  const nextOwner = acquireFixtureLock(AbortSignal.timeout(5000), port);
  owner.kill('SIGKILL');
  await exited;
  const release = await nextOwner;
  await release();
});

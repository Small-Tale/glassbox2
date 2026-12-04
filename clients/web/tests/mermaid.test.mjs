import assert from 'node:assert/strict';
import test from 'node:test';

import { boundedMermaidSources, maxMermaidSourceBytes } from '../src/lib/diagrams/mermaid-protocol.ts';
import { renderMermaid } from '../src/lib/diagrams/mermaid.ts';

test('GB2-PJDHH4 limits sources by bytes, preserves empty sides, and rejects invalid message shapes', () => {
  assert(boundedMermaidSources([null, 'flowchart LR']));
  assert(boundedMermaidSources(['x'.repeat(maxMermaidSourceBytes)]));
  assert.equal(boundedMermaidSources(['é'.repeat(maxMermaidSourceBytes / 2 + 1)]), false);
  assert.equal(boundedMermaidSources([57]), false);
  assert.equal(boundedMermaidSources([]), false);
  assert.equal(boundedMermaidSources([null, null, null]), false);
});

test('GB2-PJDHH4 terminates a worker when cancelled or overdue and admits only bounded SVG', async (context) => {
  const original = globalThis.Worker;
  const instances = [];
  class TestWorker extends EventTarget {
    constructor() {
      super();
      instances.push(this);
    }
    postMessage(sources) {
      this.sources = sources;
    }
    reply(data) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
    terminate() {
      this.terminated = true;
    }
  }
  globalThis.Worker = TestWorker;
  context.after(() => {
    if (original !== undefined) globalThis.Worker = original;
    else delete globalThis.Worker;
  });
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  const source = [null, 'flowchart LR'];
  const cancelled = renderMermaid(source, controller.signal);
  assert.deepEqual(instances[0].sources, source);
  controller.abort();
  assert.equal(await cancelled, null);
  assert(instances[0].terminated);
  assert.equal(await renderMermaid(source, controller.signal), null);
  assert.equal(instances.length, 1);

  const late = renderMermaid(source, new AbortController().signal);
  context.mock.timers.tick(10_000);
  assert.equal(await late, null);
  assert(instances[1].terminated);

  const invalid = renderMermaid(source, new AbortController().signal);
  instances[2].reply([null, '<html>']);
  assert.equal(await invalid, null);
  assert(instances[2].terminated);

  const svg = '<svg viewBox="0 0 20 20"></svg>';
  const finished = renderMermaid(source, new AbortController().signal);
  instances[3].reply([null, svg]);
  assert.deepEqual(await finished, [null, svg]);
  assert(instances[3].terminated);
});

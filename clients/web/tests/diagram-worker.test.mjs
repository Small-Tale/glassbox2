import assert from 'node:assert/strict';
import test from 'node:test';

import { boundedDiagramSources, maxDiagramSourceBytes } from '../src/lib/diagrams/diagram-protocol.ts';
import { graphvizRenderer } from '../src/lib/diagrams/graphviz-renderer.ts';
import { renderBuiltinDiagram } from '../src/lib/diagrams/browser-diagram.ts';

test('GB2-PJDHH4 limits sources by bytes, preserves empty sides, and rejects invalid message shapes', () => {
  assert(boundedDiagramSources([null, 'flowchart LR']));
  assert(boundedDiagramSources(['x'.repeat(maxDiagramSourceBytes)]));
  assert.equal(boundedDiagramSources(['é'.repeat(maxDiagramSourceBytes / 2 + 1)]), false);
  assert.equal(boundedDiagramSources([57]), false);
  assert.equal(boundedDiagramSources([]), false);
  assert.equal(boundedDiagramSources([null, null, null]), false);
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
  const cancelled = renderBuiltinDiagram('mermaid', source, controller.signal);
  assert.deepEqual(instances[0].sources, { format: 'mermaid', sources: source });
  controller.abort();
  assert.equal(await cancelled, null);
  assert(instances[0].terminated);
  assert.equal(await renderBuiltinDiagram('mermaid', source, controller.signal), null);
  assert.equal(instances.length, 1);

  const late = renderBuiltinDiagram('mermaid', source, new AbortController().signal);
  context.mock.timers.tick(10_000);
  assert.equal(await late, null);
  assert(instances[1].terminated);

  const invalid = renderBuiltinDiagram('mermaid', source, new AbortController().signal);
  instances[2].reply([null, '<html>']);
  assert.equal(await invalid, null);
  assert(instances[2].terminated);

  const svg = '<svg viewBox="0 0 20 20"></svg>';
  const finished = renderBuiltinDiagram('graphviz', source, new AbortController().signal);
  assert.equal(instances[3].sources.format, 'graphviz');
  instances[3].reply([null, svg]);
  assert.deepEqual(await finished, [null, svg]);
  assert(instances[3].terminated);
});

test('GB2-E6WHK0 Graphviz supports named layouts and declines file-backed image attributes', async () => {
  const render = await graphvizRenderer();
  const labels = render('digraph { subgraph cluster_a { a [label=<<B>First</B>>]; } a -> b [label="edge"]; }');
  assert.match(labels, />b<\/text>/u, 'the first preview contains the implicit node label');
  const plain = render('graph { one -- two; two -- three; one -- three; }');
  const radial = render('graph { layout=circo; one -- two; two -- three; one -- three; }');
  assert.match(plain, /^<svg /u);
  assert.match(radial, /^<svg /u);
  assert.notEqual(plain.match(/viewBox="([^"]*)"/u)?.[1], radial.match(/viewBox="([^"]*)"/u)?.[1]);
  assert.equal(render('graph { layout=unknown; one -- two; }'), null);
  assert.equal(render('digraph { one[image="missing.png"]; one -> two; }'), null);
  assert.equal(render('digraph { one[label=<<IMG SRC="missing.png"/>>]; one -> two; }'), null);
  assert.equal(render('digraph { one[shapefile="missing.eps"]; one -> two; }'), null);
});

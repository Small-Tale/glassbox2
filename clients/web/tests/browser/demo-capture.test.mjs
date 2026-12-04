import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import { writeDifferingArtifacts } from '../../demo-capture/capture-output.mjs';
import { runRepeatedScene } from '../../demo-capture/capture.mjs';
import { catalogScenes } from '../../demo-capture/catalog-scenes.mjs';
import { comparisonScenes } from '../../demo-capture/comparison-scenes.mjs';
import { differingArtifacts, validateScene } from '../../demo-capture/scene.mjs';
import { scenes } from '../../demo-capture/scenes.mjs';

const expected = {
  'direct-comparison': ['direct-comparison.png', 'direct-comparison.svg'],
  'image-comparison': ['image-comparison.png', 'image-comparison.svg'],
  'review-analysis': ['review-analysis.png', 'review-analysis.svg'],
  'review-comment': ['review-comment.png', 'review-comment.svg'],
  'review-handoff': ['review-handoff.png', 'review-handoff.svg'],
  'review-outline': ['review-outline.png', 'review-outline.svg'],
  'review-tour': [
    'review-tour-comment.png',
    'review-tour-dark.png',
    'review-tour-diff.png',
    'review-tour-files.png',
    'review-tour.svg',
  ],
};

function accessibleText(svg) {
  return [...svg.matchAll(/aria-label="([^"]+)"/gu)].map((match) => match[1]).join(' ');
}

function captureForTest(context, scene, count = 1, options) {
  const capture = runRepeatedScene(scene, count, context.signal, options);
  // GB2-ZKF2CD: a watchdog aborts the test body. Hold the fixture and font state until disposal finishes.
  context.after(() => capture.catch(() => {}));
  return capture;
}

async function retainDivergentCaptures(runs, differing, { outlineLayouts, edgeCaptures, edgeFrame } = {}) {
  const captureDirectory = process.env.GLASSBOX_BROWSER_CAPTURES;
  if (captureDirectory === undefined || differing.length === 0) return;
  const directory = join(captureDirectory, 'demo-repeat-failures');
  await mkdir(directory, { recursive: true });
  await writeDifferingArtifacts(directory, runs, differing);
  if (outlineLayouts !== undefined) {
    await writeFile(join(directory, 'review-outline-layout.json'), JSON.stringify(outlineLayouts, null, 2));
  }
  if (edgeCaptures !== undefined && differing.includes(`${edgeFrame}.png`)) {
    for (const [index, { repeatPng }] of edgeCaptures.entries()) {
      await writeFile(join(directory, `run-${index + 1}-repeat-${edgeFrame}.png`), repeatPng);
    }
    await writeFile(
      join(directory, `${edgeFrame}-layout.json`),
      JSON.stringify(
        edgeCaptures.map(({ layout, renderer }) => ({ layout, renderer })),
        null,
        2,
      ),
    );
  }
}

for (const scene of scenes) {
  // GB2-ZKF2CD: the four-frame tour took 268 s and later exceeded 300 s on a macOS CI runner.
  const timeout = scene.id === 'review-tour' ? 420_000 : 300_000;
  test(`HS2-5HS40W ${scene.id} produces identical bytes on every run`, { timeout }, async (context) => {
    if (scene.id === 'direct-comparison') {
      await context.test('GB2-ZKF2CD disposes an interrupted capture before the next run', async () => {
        const controller = new AbortController();
        const capture = runRepeatedScene(scene, 1, controller.signal);
        controller.abort(new Error('Interrupted capture fixture'));
        await assert.rejects(capture, { message: 'Interrupted capture fixture' });
      });
    }
    const outlineLayouts = scene.id === 'review-outline' ? [] : undefined;
    const runs = await captureForTest(context, scene, 3, { outlineLayouts });
    assert.deepEqual(Object.keys(runs[0]).sort(), expected[scene.id]);
    const differing = differingArtifacts(runs);
    await retainDivergentCaptures(runs, differing, { outlineLayouts });
    assert.deepEqual(differing, []);
    for (const bytes of Object.values(runs[0])) assert(bytes.length > 0);
    const svg = runs[0][`${scene.id}.svg`].toString('utf8');
    assert.match(svg, /<svg\b/u);
    // The captured text stays readable through the SVG's accessible labels.
    assert(svg.includes(scene.id === 'direct-comparison' ? 'aria-label="release-notes.txt' : 'aria-label="Fieldnotes'));
    if (scene.id === 'review-analysis') {
      assert.match(
        accessibleText(svg),
        /Highest Risk First review\.ts .*? Medium Risk .*? Not Analyzed mark\.svg\b/u,
        'GB2-KWETHD shows the completed risk result and keeps the unanalyzed file',
      );
      assert(svg.includes('aria-label="the previous summary"'), 'shows the cited note');
    }
    if (outlineLayouts !== undefined) {
      assert.equal(outlineLayouts.length, runs.length);
      for (const layout of outlineLayouts) {
        assert(layout.rect.width > 0 && layout.rect.height > 0);
        assert.equal(layout.capturedTop, Math.round(layout.rect.top), 'the Outline PNG uses a pixel-aligned selector');
        assert.match(layout.renderer?.skia_graphite ?? '', /^disabled/u, 'the Outline capture bypasses Skia Graphite');
        if (process.platform === 'darwin') {
          assert.equal(
            layout.renderer?.rasterization,
            'disabled_software',
            'GB2-1XT7K2 the macOS Outline capture uses software rasterization',
          );
        }
        assert.deepEqual(
          layout.choices.map(({ label, pressed }) => [label, pressed]),
          [
            ['Before', 'false'],
            ['After', 'true'],
          ],
        );
        assert(layout.choices.every(({ rect, children }) => rect.width > 0 && children.length > 0));
      }
      const labels = accessibleText(svg);
      assert.match(
        labels,
        /Choosing a symbol shows review\.ts on the After side\..* Before After Note Line 1/u,
        'GB2-DYX90W preserves both sides of the outline selector',
      );
    }
  });
}

for (const id of ['workbench-image-comment', 'workbench-publish-feedback']) {
  test(`GB2-K4E9CS ${id} repeats and embeds its image bytes`, { timeout: 300_000 }, async (context) => {
    const scene = comparisonScenes.find((entry) => entry.id === id);
    assert(scene, id);
    const edgeCaptures = [];
    const edgeFrame = id === 'workbench-image-comment' ? id : `${id}-attachment`;
    const runs = await captureForTest(context, scene, 3, { edgeCaptures });
    const differing = differingArtifacts(runs);
    await retainDivergentCaptures(runs, differing, { edgeCaptures, edgeFrame });
    assert.equal(edgeCaptures.length, runs.length);
    for (const { repeatPng, layout, renderer } of edgeCaptures) {
      assert(repeatPng.length > 0 && layout.pixelRatio > 0);
      if (id === 'workbench-image-comment') {
        assert(layout.row.width > 0 && layout.row.height > 0);
        assert(layout.tree.width > 0);
      } else {
        assert(layout.button.width > 0 && layout.button.height > 0);
      }
      if (process.platform === 'win32') {
        assert.match(renderer?.skia_graphite ?? '', /^disabled/u, 'the Windows capture bypasses Skia Graphite');
      }
    }
    assert.deepEqual(differing, [], `${id} repeats byte for byte`);
    const svg = runs[0][`${id}.svg`].toString('utf8');
    assert.match(svg, /<image\b[^>]*\bhref="data:image\/png;base64,/u);
    assert.doesNotMatch(svg, /href="blob:/u);
    if (id === 'workbench-publish-feedback') {
      assert.match(svg, /<image\b[^>]*width="96" height="56"[^>]*href="data:image\/png;base64,/u);
    }
  });
}

test(
  'HS2-5HS40W loading, empty and error frames appear only when a scene asks for them',
  { timeout: 300_000 },
  async (context) => {
    const scene = validateScene({
      id: 'opt-in-states',
      title: 'The states a capture never shows by accident',
      suites: ['comparison'],
      kind: 'animation',
      viewport: { width: 1440, height: 900 },
      scheme: 'light',
      frames: [
        { name: 'loading', state: 'loading', steps: [] },
        { name: 'empty', state: 'empty', steps: [] },
        { name: 'error', state: 'error', steps: [] },
      ],
    });
    const [artifacts] = await captureForTest(context, scene);
    const frames = ['loading', 'empty', 'error'].map((name) => artifacts[`opt-in-states-${name}.png`]);
    for (const frame of frames) assert(frame.length > 0);
    assert.equal(new Set(frames.map((frame) => frame.toString('base64'))).size, 3, 'each state looks different');
    // The empty review is the quiet repository, which the SVG labels by name.
    assert.match(artifacts['opt-in-states.svg'].toString('utf8'), /aria-label="Quiet/u);
    const labels = accessibleText(artifacts['opt-in-states.svg'].toString('utf8'));
    assert(labels.includes('Repository folder not found. Check the path and try again.'), 'shows the recovery message');
    // A settled scene never captures a held request: its first frame is already a populated review.
    const [settled] = await captureForTest(context, { ...scenes[0], id: 'settled-check' });
    assert.notDeepEqual(settled['settled-check.png'], frames[0]);
  },
);

test(
  'GB2-KHTG30 catalog capture records each state as an isolated PNG and SVG',
  { timeout: 240_000 },
  async (context) => {
    const scene = catalogScenes.find(({ id }) => id === 'catalog-source-context-narrow-dark');
    assert(scene);
    const expected = {
      populated: 'Git Working Tree',
      empty: 'No Review Open',
      loading: 'Opening',
      error: 'Repository Folder Not Found',
      overflow: 'Long Review Source',
    };
    const runs = await captureForTest(context, scene, 2);
    const differing = differingArtifacts(runs);
    await retainDivergentCaptures(runs, differing);
    assert.deepEqual(differing, []);
    const artifacts = runs[0];
    assert.equal(Object.keys(artifacts).length, 2 * Object.keys(expected).length);
    for (const [state, label] of Object.entries(expected)) {
      const key = `${scene.id}-${state}`;
      assert(artifacts[`${key}.png`].length > 0);
      const svg = accessibleText(artifacts[`${key}.svg`].toString('utf8'));
      assert(svg.toLowerCase().includes(label.toLowerCase()), svg);
      if (state !== 'empty') assert(!svg.includes('No Review Open'), 'other examples stay outside the frame');
    }
  },
);

test(
  'GB2-KHTG30 scrolled catalog dialogs repeat without transient native scrollbar ink',
  { timeout: 240_000 },
  async (context) => {
    const scene = catalogScenes.find(({ id }) => id === 'catalog-storage-dialog-medium-light');
    assert(scene);
    const runs = await captureForTest(context, scene, 2);
    const differing = differingArtifacts(runs);
    await retainDivergentCaptures(runs, differing);
    assert.deepEqual(differing, []);
    const overflow = runs[0][`${scene.id}-overflow.svg`].toString('utf8');
    assert.match(accessibleText(overflow), /Long Project Name/iu);
    assert.doesNotMatch(overflow, /data-domotion-scrollbar-route="native-raster"/u);
  },
);

test(
  'HS2-5TFS63 GB2-Q71QW4 comparison captures real states and repeats the compact error exactly',
  { timeout: 180_000 },
  async (context) => {
    const cases = [
      { id: 'workbench-error-narrow-dark', content: 'Repository folder not found.', repeats: 3 },
      { id: 'workbench-empty-medium-light', content: 'No Changed Files', repeats: 1 },
      { id: 'workbench-loading-wide-dark', content: 'Git Repository', repeats: 1 },
    ];
    for (const { id, content, repeats } of cases) {
      const scene = comparisonScenes.find((entry) => entry.id === id);
      assert(scene, id);
      const runs = await captureForTest(context, scene, repeats);
      const differing = differingArtifacts(runs);
      await retainDivergentCaptures(runs, differing);
      assert.deepEqual(differing, [], id + ' repeats byte for byte');
      const svg = runs[0][id + '.svg'].toString('utf8');
      assert(accessibleText(svg).toLowerCase().includes(content.toLowerCase()), id + ' shows the expected state');
    }
  },
);

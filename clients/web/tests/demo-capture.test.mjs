import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { deflateSync } from 'node:zlib';

import { catalogScenes } from '../demo-capture/catalog-scenes.mjs';
import { decodePng, withinPngDrift } from '../demo-capture/png-drift.mjs';
import { differingArtifacts, showcaseArtifact, suiteScenes, validateScene } from '../demo-capture/scene.mjs';
import { scenes } from '../demo-capture/scenes.mjs';

const valid = () => structuredClone(scenes[0]);

test('HS2-5HS40W the shipped scenes are valid and each suite draws from the one format', () => {
  for (const scene of scenes) assert.doesNotThrow(() => validateScene(scene));
  assert.deepEqual(
    suiteScenes(scenes, 'public').map((scene) => scene.id),
    scenes.map((scene) => scene.id),
  );
  assert.deepEqual(
    suiteScenes(scenes, 'comparison').map((scene) => scene.id),
    scenes.map((scene) => scene.id),
  );
  assert.deepEqual(new Set(scenes.map((scene) => scene.kind)), new Set(['still', 'animation']));
  assert.throws(() => suiteScenes(scenes, 'private'), /unknown suite private/u);
});

test('HS2-5HS40W a scene must name its suites, window, frames and steps', () => {
  const rejects = (change, message) => {
    const scene = valid();
    change(scene);
    assert.throws(() => validateScene(scene), message);
  };
  rejects((scene) => (scene.id = 'Not Kebab'), /\.id/u);
  rejects((scene) => (scene.suites = []), /\.suites/u);
  rejects((scene) => (scene.suites = ['private']), /\.suites/u);
  rejects((scene) => (scene.kind = 'video'), /\.kind/u);
  rejects((scene) => (scene.viewport.width = 0), /viewport\.width/u);
  rejects((scene) => (scene.scheme = 'sepia'), /\.scheme/u);
  rejects((scene) => (scene.frames = []), /needs at least one frame/u);
  rejects((scene) => (scene.frames[0].ready = 'later'), /frames\[0\]\.ready/u);
  rejects((scene) => (scene.frames[0].steps[0].action = 'wait'), /action must be one of/u);
  rejects((scene) => (scene.frames[0].steps[2].line = 0), /needs a line number/u);
  rejects((scene) => (scene.frames[0].hold = -1), /hold/u);
  rejects((scene) => scene.frames.push({ ...scene.frames[0] }), /exactly one frame|unique/u);
  rejects((scene) => (scene.kind = 'animation'), /at least two frames/u);
});

test('HS2-WRKR5E the README links one generated asset for each public scene', async () => {
  const assets = new URL('../../../docs/demo-assets/', import.meta.url);
  const readme = await readFile(new URL('../../../README.md', import.meta.url), 'utf8');
  const names = suiteScenes(scenes, 'public').map(showcaseArtifact);
  assert.equal(names.filter((name) => name.endsWith('.svg')).length, 1, 'one hero animation');
  assert.deepEqual((await readdir(assets)).sort(), names.toSorted());
  for (const name of names) {
    assert(readme.includes(`](docs/demo-assets/${name})`), `README links ${name}`);
    assert((await readFile(new URL(name, assets))).length > 0, `${name} is non-empty`);
  }
});

test('HS2-5HS40W loading, empty and error frames are explicit opt-ins', () => {
  const scene = valid();
  scene.frames[0] = { name: 'held', state: 'loading', steps: [] };
  assert.doesNotThrow(() => validateScene(scene));
  scene.frames[0].state = 'spinner';
  assert.throws(() => validateScene(scene), /frames\[0\]\.state/u);
  // Without an opt-in state a frame must wait for a named settled state.
  scene.frames[0] = { name: 'bare', steps: [] };
  assert.throws(() => validateScene(scene), /frames\[0\]\.ready/u);
});

test('GB2-K6ZB5B analysis scenes require the fixture provider and a supported order', () => {
  const scene = structuredClone(scenes.find(({ id }) => id === 'review-analysis'));
  assert.doesNotThrow(() => validateScene(scene));
  assert.throws(() => validateScene({ ...scene, analysis: 'actual' }), /\.analysis/u);
  assert.throws(() => validateScene({ ...scene, analysis: undefined }), /need the fixture provider/u);
  const order = scene.frames[0].steps.find(({ action }) => action === 'order-files');
  order.order = 'random';
  assert.throws(() => validateScene(scene), /needs a risk or narrative order/u);
});

test('HS2-5HS40W repeated runs differ when any artifact byte differs or an artifact is missing', () => {
  const same = { 'a.png': Buffer.from('x'), 'a.svg': Buffer.from('y') };
  assert.deepEqual(differingArtifacts([same]), []);
  assert.deepEqual(differingArtifacts([same, { ...same }, { ...same }]), []);
  assert.deepEqual(differingArtifacts([same, { ...same, 'a.png': Buffer.from('y') }]), ['a.png']);
  assert.deepEqual(differingArtifacts([same, { ...same, 'a.svg': Buffer.from('z') }]), ['a.svg']);
  assert.deepEqual(differingArtifacts([same, { 'a.png': Buffer.from('x') }]), ['a.svg']);
  assert.deepEqual(differingArtifacts([{ 'b.png': Buffer.from('x') }, same]), ['a.png', 'a.svg', 'b.png']);
});

/** A synthetic RGBA PNG: every row uses one filter, so the decoder's predictors are each exercised. */
function png(width, height, pixel, filter = 0) {
  const chunk = (type, body) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    return Buffer.concat([length, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4;
  const image = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) image.set(pixel(x, y), y * stride + x * 4);
  }
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = filter;
    for (let index = 0; index < stride; index += 1) {
      const at = y * stride + index;
      const left = index >= 4 ? image[at - 4] : 0;
      const up = y > 0 ? image[at - stride] : 0;
      const upLeft = y > 0 && index >= 4 ? image[at - stride - 4] : 0;
      const estimate = left + up - upLeft;
      const [a, b, c] = [left, up, upLeft].map((value) => Math.abs(estimate - value));
      const paeth = a <= b && a <= c ? left : b <= c ? up : upLeft;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter];
      raw[y * (stride + 1) + 1 + index] = (image[at] - predicted) & 0xff;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('GB2-HFAR1V GB2-PZWSBY PNG repeats tolerate a few small anti-aliasing steps; SVGs stay exact', () => {
  const base = (x, y) => [(x * 7 + y) % 256, (y * 13) % 256, (x * y) % 256, 255];
  const reference = png(100, 100, base);
  for (const filter of [0, 1, 2, 3, 4]) {
    assert.deepEqual(decodePng(png(100, 100, base, filter))?.data, decodePng(reference)?.data, `filter ${filter}`);
  }
  // 0.05% of 10,000 pixels is 5. The captures that drifted differed by one step at 25 of 1,296,000 pixels.
  const drift = (count, delta) =>
    png(
      100,
      100,
      (x, y) => {
        const pixel = base(x, y);
        if (y === 50 && x < count) pixel[0] = pixel[0] >= 128 ? pixel[0] - delta : pixel[0] + delta;
        return pixel;
      },
      4,
    );
  assert(withinPngDrift(reference, drift(5, 2)));
  assert(!withinPngDrift(reference, drift(6, 1)), 'too many pixels');
  assert(!withinPngDrift(reference, drift(1, 3)), 'one channel moved too far');
  assert(!withinPngDrift(reference, png(100, 99, base)), 'another size');
  assert(!withinPngDrift(reference, Buffer.from('not a png')));
  const runs = [
    { 'a.png': reference, 'a.svg': Buffer.from('<svg/>') },
    { 'a.png': drift(5, 1), 'a.svg': Buffer.from('<svg/>') },
    { 'a.png': drift(5, 2), 'a.svg': Buffer.from('<svg />') },
  ];
  assert.deepEqual(differingArtifacts(runs), ['a.svg']);
  assert.deepEqual(differingArtifacts([runs[0], { ...runs[0], 'a.png': drift(1, 3) }]), ['a.png']);
});

test('HS2-5HS40W the harness never waits for a duration', async () => {
  const folder = new URL('../demo-capture/', import.meta.url);
  for (const name of (await readdir(folder)).filter((file) => file.endsWith('.mjs'))) {
    const source = await readFile(new URL(name, folder), 'utf8');
    assert.doesNotMatch(source, /waitForTimeout|setTimeout|\bsleep\b/u, `${name} waits on time`);
  }
});

test('GB2-KHTG30 catalog frames require explicit examples and comparison-only scenes', () => {
  const fixture = structuredClone(catalogScenes.find(({ catalog }) => catalog === 'source-context'));
  assert.doesNotThrow(() => validateScene(fixture));
  assert.throws(() => validateScene({ ...fixture, suites: ['public'] }), /comparison suite/u);
  assert.throws(() => validateScene({ ...fixture, catalog: 'invalid.id' }), /component id/u);
  delete fixture.frames[0].example;
  assert.throws(() => validateScene(fixture), /example label/u);
});

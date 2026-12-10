// HS2-5HS40W: the scene-definition format shared by the public and comparison demo suites.
//
// A scene is plain data. It names its suites, one fixed window (size, scheme, locale, time zone), and one or more
// frames. A frame is a list of declarative steps followed by a named ready state; the runner advances only when the
// app reports that state, never after a pause. Loading, empty and error frames appear only when a scene asks for them.

import { withinPngDrift } from './png-drift.mjs';

export const suiteNames = ['public', 'comparison'];
export const sceneKinds = ['still', 'animation', 'catalog'];
export const schemes = ['light', 'dark'];
/** Opt-in frame states. Every other frame is a settled review, so a capture never shows a spinner by accident. */
export const optInStates = ['loading', 'empty', 'error', 'overflow'];
export const componentStates = ['empty', 'loading', 'error', 'populated', 'overflow'];
/** The named states a frame may wait for. The runner owns what each one means in the real workbench. */
export const readyStates = [
  'source-entry',
  'review',
  'diff',
  'comment-saved',
  'media',
  'media-zoomed',
  'outline',
  'share-menu',
  'analysis-risk',
  'analysis-narrative',
  'analysis-note',
  'flow-evidence',
  'definition-target',
  'cited-commit-diff',
];
export const actions = [
  'open-comparison',
  'open-direct-comparison',
  'select-file',
  'comment',
  'appearance',
  'order-files',
  'open-ai-note',
  'open-outline',
  'open-share-menu',
  'widen-file-rail',
  'open-git-mode',
  'use-control',
  'press-key',
  'save-analysis-settings',
  'pan-image',
  'reveal-context',
  'jump-definition',
  'start-image-region',
  'attach-sample',
  'follow-cited-commit',
  'restore-saved-review',
];
const analysisOrders = ['risk', 'narrative'];
const flowRoles = [
  'button',
  'textbox',
  'searchbox',
  'spinbutton',
  'treeitem',
  'heading',
  'img',
  'menuitem',
  'combobox',
  'option',
];
const gitModes = ['Staged Changes', 'Unstaged Changes', 'Commit', 'Commit Range', 'Branch Comparison'];

const identifier = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function fail(path, message) {
  throw new Error(`scene ${path}: ${message}`);
}

function positive(path, value) {
  if (!Number.isInteger(value) || value <= 0) fail(path, 'must be a positive integer');
}

function validateControl(path, control) {
  if (!flowRoles.includes(control?.role) || typeof control.name !== 'string' || control.name === '') {
    fail(path, 'needs a named Workbench control');
  }
  if (control.pressed !== undefined && (control.role !== 'button' || typeof control.pressed !== 'boolean')) {
    fail(path, 'pressed requires a button and a boolean');
  }
}

function validateStep(path, step) {
  if (typeof step !== 'object' || step === null || !actions.includes(step.action)) {
    fail(path, `action must be one of ${actions.join(', ')}`);
  }
  if (step.action === 'select-file' && (typeof step.name !== 'string' || step.name === '')) {
    fail(path, 'select-file needs a file name');
  }
  if (step.action === 'comment') {
    if (!Number.isInteger(step.line) || step.line < 1) fail(path, 'comment needs a line number');
    if (typeof step.text !== 'string' || step.text === '') fail(path, 'comment needs text');
  }
  if (step.action === 'appearance' && !schemes.includes(step.scheme)) {
    fail(path, `appearance needs a scheme of ${schemes.join(', ')}`);
  }
  if (step.action === 'order-files' && !analysisOrders.includes(step.order)) {
    fail(path, 'order-files needs a risk or narrative order');
  }
  if (step.action === 'open-git-mode' && !gitModes.includes(step.mode)) fail(path, 'needs a Git changes mode');
  if (step.action === 'open-direct-comparison' && step.folders !== undefined && typeof step.folders !== 'boolean') {
    fail(path, 'folders requires a boolean');
  }
  if (step.action === 'use-control') {
    validateControl(path, step);
    if (
      step.value !== undefined &&
      (typeof step.value !== 'string' || !['textbox', 'searchbox', 'spinbutton'].includes(step.role))
    ) {
      fail(path, 'a filled control needs a text value');
    }
  }
  if (step.action === 'press-key' && (typeof step.key !== 'string' || step.key === '')) fail(path, 'needs a key');
}

function validateFrame(path, frame, analysis) {
  if (typeof frame !== 'object' || frame === null) fail(path, 'must be an object');
  if (typeof frame.name !== 'string' || !identifier.test(frame.name)) fail(`${path}.name`, 'must be a kebab-case name');
  if (frame.state !== undefined && !optInStates.includes(frame.state)) {
    fail(`${path}.state`, `must be one of ${optInStates.join(', ')}`);
  }
  if (frame.state === undefined && !readyStates.includes(frame.ready)) {
    fail(`${path}.ready`, `must be one of ${readyStates.join(', ')}`);
  }
  if (!Array.isArray(frame.steps)) fail(`${path}.steps`, 'must be a list');
  if (frame.ready === 'flow-evidence') {
    if (frame.expect?.text === undefined) validateControl(`${path}.expect`, frame.expect);
    else if (typeof frame.expect.text !== 'string' || frame.expect.text === '') fail(`${path}.expect`, 'needs text');
  }
  frame.steps.forEach((step, index) => {
    validateStep(`${path}.steps[${index}]`, step);
  });
  if (
    analysis === undefined &&
    ((typeof frame.ready === 'string' && frame.ready.startsWith('analysis-')) ||
      frame.steps.some((step) => ['order-files', 'open-ai-note', 'follow-cited-commit'].includes(step.action)))
  ) {
    fail(path, 'analysis frames need the fixture provider');
  }
  if (frame.hold !== undefined) positive(`${path}.hold`, frame.hold);
}

function validateCatalogFrame(path, frame) {
  if (!componentStates.includes(frame?.name)) fail(path, 'catalog frame needs a component state');
  if (typeof frame.example !== 'string' || frame.example.trim() === '')
    fail(path, 'catalog frame needs an example label');
  if (frame.evidence !== 'component' && frame.evidence !== 'context')
    fail(path, 'catalog frame needs an evidence type');
  if (frame.menu !== undefined && (typeof frame.menu !== 'string' || frame.menu.trim() === '')) {
    fail(path, 'catalog frame menu needs a trigger label');
  }
  if (frame.dialog !== undefined) {
    const { dialog } = frame;
    if (
      frame.menu !== undefined ||
      ![dialog?.name, dialog?.trigger].every((label) => typeof label === 'string' && label.trim() !== '')
    ) {
      fail(path, 'catalog frame dialog needs its name and trigger label and cannot share a frame with a menu');
    }
    if (dialog.submit !== undefined && (typeof dialog.submit !== 'string' || dialog.submit.trim() === '')) {
      fail(path, 'catalog frame dialog submit needs a button label');
    }
  }
  if (frame.search !== undefined && (typeof frame.search !== 'string' || frame.search.trim() === '')) {
    fail(path, 'catalog frame search needs a query');
  }
}

/** Checks one scene and returns it, or throws a message that names the offending path. */
export function validateScene(scene) {
  if (typeof scene !== 'object' || scene === null) fail('', 'must be an object');
  if (typeof scene.id !== 'string' || !identifier.test(scene.id)) fail('.id', 'must be a kebab-case id');
  if (typeof scene.title !== 'string' || scene.title === '') fail('.title', 'must be a non-empty string');
  if (!Array.isArray(scene.suites) || scene.suites.length === 0 || !scene.suites.every((s) => suiteNames.includes(s))) {
    fail('.suites', `must list one or more of ${suiteNames.join(', ')}`);
  }
  if (!sceneKinds.includes(scene.kind)) fail('.kind', `must be one of ${sceneKinds.join(', ')}`);
  positive('.viewport.width', scene.viewport?.width);
  positive('.viewport.height', scene.viewport?.height);
  if (!schemes.includes(scene.scheme)) fail('.scheme', `must be one of ${schemes.join(', ')}`);
  if (scene.analysis !== undefined && scene.analysis !== 'fixture') fail('.analysis', 'must be fixture');
  if (scene.difftool !== undefined && (scene.difftool !== true || scene.suites.includes('public'))) {
    fail('.difftool', 'is restricted to the comparison suite');
  }
  if (scene.extended !== undefined && (scene.extended !== true || scene.suites.includes('public'))) {
    fail('.extended', 'is restricted to the comparison suite');
  }
  if (scene.renderer !== undefined && (scene.renderer !== 'fixture' || scene.extended !== true)) {
    fail('.renderer', 'needs the extended fixture');
  }
  if (scene.clipboard !== undefined && (scene.clipboard !== 'fixture' || scene.suites.includes('public'))) {
    fail('.clipboard', 'is restricted to the comparison suite');
  }
  if (!Array.isArray(scene.frames) || scene.frames.length === 0) fail('.frames', 'needs at least one frame');
  if (scene.kind === 'catalog') {
    if (typeof scene.catalog !== 'string' || !identifier.test(scene.catalog)) fail('.catalog', 'needs a component id');
    if (scene.suites.includes('public') || scene.analysis !== undefined) {
      fail('.catalog', 'catalog frames are for the comparison suite');
    }
    scene.frames.forEach((frame, index) => validateCatalogFrame(`.frames[${index}]`, frame));
  } else {
    if (scene.catalog !== undefined) fail('.catalog', 'requires a catalog scene');
    scene.frames.forEach((frame, index) => validateFrame(`.frames[${index}]`, frame, scene.analysis));
  }
  const names = scene.frames.map((frame) => frame.name);
  if (new Set(names).size !== names.length) fail('.frames', 'frame names must be unique');
  if (scene.kind === 'still' && scene.frames.length !== 1) fail('.frames', 'a still has exactly one frame');
  if (scene.kind === 'animation' && scene.frames.length < 2) fail('.frames', 'an animation needs at least two frames');
  return scene;
}

/** The scenes of one suite, in definition order. */
export function suiteScenes(scenes, suite) {
  if (!suiteNames.includes(suite)) throw new Error(`unknown suite ${suite}; use ${suiteNames.join(' or ')}`);
  return scenes.filter((scene) => scene.suites.includes(suite));
}

/** The README carries one rendered asset per public scene. */
export function showcaseArtifact(scene) {
  return `${scene.id}.${scene.kind === 'animation' ? 'svg' : 'png'}`;
}

/**
 * Compares the artifacts of repeated runs of one scene. `runs` is a list of `{ file: Buffer }` maps. Returns the
 * names of artifacts whose bytes differ from the first run, or that one run produced and another did not.
 */
export function differingArtifacts(runs) {
  if (runs.length < 2) return [];
  const [first, ...rest] = runs;
  const names = new Set(runs.flatMap((run) => Object.keys(run)));
  const differing = [];
  for (const name of [...names].sort()) {
    const reference = first[name];
    // GB2-HFAR1V GB2-PZWSBY: PNGs tolerate a few one- or two-step anti-aliasing differences; SVGs match exactly.
    const same = name.endsWith('.png') ? withinPngDrift : (left, right) => left.equals(right);
    if (rest.some((run) => reference === undefined || run[name] === undefined || !same(reference, run[name]))) {
      differing.push(name);
    }
  }
  return differing;
}

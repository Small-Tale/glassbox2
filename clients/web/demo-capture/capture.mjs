// HS2-5HS40W: runs one scene against the real built workbench and returns its artifacts as bytes.
//
// Determinism comes from construction: a fixed window, scheme, locale and time zone; a frozen clock, random source and
// id source in the page; animations, transitions and the caret switched off; and a named ready state before every
// frame. Nothing here waits for a duration. The runner compares the bytes of repeated runs (`run.mjs`).

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, errors } from 'playwright';
import {
  captureElementTree,
  clearEmbeddedFonts,
  elementTreeToSvg,
  elementTreeToSvgInner,
  generateAnimatedSvg,
  getEmbeddedFontFaceCss,
} from 'domotion-svg';
import sharp from 'sharp';

import { acquireFixtureLock } from './fixture-lock.mjs';
import { buildAnalysisFixture, buildRendererFixture, fixtureTime, startHost } from './host.mjs';

const frozenTime = Date.parse(fixtureTime);

/** Runs before any page script: a fixed clock, a seeded random source, and sequential ids. */
function freezeNondeterminism(time) {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(time);
      else super(...args);
    }
    static now() {
      return time;
    }
  }
  window.Date = FixedDate;
  let seed = 0x9e3779b9;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let counter = 0;
  crypto.randomUUID = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
}

function isolateClipboard() {
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      async write(items) {
        for (const item of items) await item.getType('text/plain');
      },
      async writeText(text) {
        if (typeof text !== 'string') throw new Error('Expected clipboard text');
      },
    },
  });
}

const quiet = `
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
  html { scroll-behavior: auto !important; }
`;

// GB2-KHTG30: Domotion probes computed scrollbar styles independently of Chromium's paint state.
const catalogQuiet = `${quiet}
  * { scrollbar-width: none !important; }
`;

function flowControl(page, { role, name, pressed }) {
  return page.getByRole(role, { name, exact: true, pressed });
}

/** A named state is reached when the real workbench shows it. These are the only synchronisation points. */
const readyStates = {
  'source-entry': (page) => page.getByRole('textbox', { name: 'Repository Path', exact: true }).waitFor(),
  review: (page) => page.getByRole('treeitem').first().waitFor(),
  // GB2-3M3676: a diff that takes comments marks its lines; there is no per-line button.
  diff: (page) => page.locator('.text-diff[data-line-cursor] .diff-cell[data-commentable]').first().waitFor(),
  'comment-saved': (page) =>
    page.getByRole('region', { name: 'Discussion' }).getByText('Saves automatically', { exact: true }).waitFor(),
  media: (page) =>
    page.waitForFunction(() => {
      const image = document.querySelector('img[data-media-side="after"]');
      return image instanceof HTMLImageElement && image.naturalWidth > 0;
    }),
  'media-zoomed': (page) =>
    page.waitForFunction(() =>
      ['before', 'after'].every(
        (side) => document.querySelector(`img[data-media-side="${side}"]`)?.parentElement?.style.width === '300%',
      ),
    ),
  outline: (page) =>
    page
      .getByRole('dialog', { name: 'Symbol Outline' })
      .getByRole('tree', { name: 'Symbols' })
      .getByRole('treeitem')
      .first()
      .waitFor(),
  'share-menu': (page) => page.getByRole('menuitem', { name: 'Copy AI Instruction', exact: true }).waitFor(),
  'analysis-risk': (page) => page.getByText('Highest Risk First', { exact: true }).waitFor(),
  'analysis-narrative': (page) => page.getByText('Review in This Order', { exact: true }).waitFor(),
  async 'analysis-note'(page) {
    const inspector = page.getByRole('region', { name: 'Discussion' });
    await inspector.getByRole('button', { name: 'the previous summary', exact: true }).waitFor();
    await readyStates.diff(page);
    await inspector.getByText('This comment refers to an earlier version of the file.').waitFor({ state: 'hidden' });
  },
  'flow-evidence': (page, { expect }) =>
    expect.text === undefined
      ? flowControl(page, expect).waitFor()
      : page.getByText(expect.text, { exact: true }).first().waitFor(),
  'definition-target': (page) => page.locator('[data-definition-target][data-after-line="1"]').waitFor(),
  async 'cited-commit-diff'(page) {
    if (new URL(page.url()).searchParams.get('open') !== 'commit') throw new Error('Expected the cited commit tab');
    await page.locator('[data-definition-target]').first().waitFor();
  },
};

const optInStates = {
  async loading(page, context) {
    // The files response is held behind a promise, so the loading state lasts exactly as long as the capture needs.
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/review/files*', async (route) => {
      await held;
      await route.continue();
    });
    context.release = release;
    await openComparison(page, context.paths.changed);
    await page.getByRole('status').first().waitFor();
  },
  async empty(page, context) {
    await openComparison(page, context.paths.clean);
    await showComparisonFiles(page);
    await page.getByText('No Changed Files', { exact: true }).first().waitFor();
  },
  async error(page, context) {
    // A repository that does not exist fails with the host's real error, so the fixture cannot drift from it.
    await openComparison(page, context.paths.missing);
    await page.getByRole('alert').first().waitFor();
  },
  async overflow(page, context) {
    await openComparison(page, context.paths.changed);
    await showComparisonFiles(page);
    await page.getByRole('treeitem', { name: /review-45-compatibility-fixture\.ts/u }).waitFor();
  },
};

async function showComparisonFiles(page) {
  await page.getByRole('dialog', { name: 'Comparison Source' }).waitFor({ state: 'hidden' });
  const show = page.getByRole('button', { name: 'Show Files', exact: true }).first();
  if (await show.isVisible()) await show.click();
}

async function openComparison(page, repository) {
  await ensureComparisonSource(page);
  const path = page.getByRole('textbox', { name: 'Repository Path', exact: true });
  await path.fill(repository);
  await submitComparison(page);
}

async function ensureComparisonSource(page) {
  const dialog = page.getByRole('dialog', { name: 'Comparison Source' });
  if (!(await dialog.isVisible())) {
    const choose = page.getByRole('button', { name: 'Choose Comparison', exact: true });
    if (await choose.isVisible()) await choose.click();
    else await page.getByRole('button', { name: 'Change', exact: true }).click();
  }
  await dialog.waitFor();
}

async function submitComparison(page) {
  const submit = page.getByRole('button', { name: 'Open Comparison', exact: true });
  try {
    await submit.click();
  } catch (error) {
    if (error instanceof errors.TimeoutError)
      await retainReadinessTimeout(page, 'source-submit', submit).catch(() => {});
    throw error;
  }
}

// GB2-FREP7J and GB2-WN06DB: retain the rendered workbench when a capture action times out.
async function retainReadinessTimeout(page, stage, submit) {
  const output = process.env.GLASSBOX_BROWSER_CAPTURES;
  if (output === undefined) return;
  const root = join(output, 'demo-readiness-failures');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, `${stage}-`));
  const evidence = [
    page.screenshot({ path: join(directory, 'workbench.png'), timeout: 3000, animations: 'disabled', caret: 'hide' }),
    page
      .locator('body')
      .ariaSnapshot({ timeout: 3000 })
      .then((snapshot) => writeFile(join(directory, 'workbench.txt'), snapshot)),
  ];
  if (submit !== undefined) {
    evidence.push(
      submit
        .evaluate(
          (button) => {
            const rect = button.getBoundingClientRect();
            const { visibility, display, pointerEvents } = getComputedStyle(button);
            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
            return {
              bounds: rect.toJSON(),
              visibility,
              display,
              pointerEvents,
              disabled: button.matches(':disabled'),
              ariaDisabled: button.getAttribute('aria-disabled'),
              centerHitsSubmit: hit?.closest('button') === button,
              centerHitTag: hit?.tagName ?? null,
              focusedField: document.activeElement?.getAttribute('name') ?? null,
              viewport: [innerWidth, innerHeight],
            };
          },
          undefined,
          { timeout: 3000 },
        )
        .then((state) => writeFile(join(directory, 'submit-state.json'), JSON.stringify(state, null, 2))),
    );
  }
  await Promise.allSettled(evidence);
}

async function selectAnalysisOrder(page, order) {
  const endpoint = '/api/v1/review/analysis';
  const label = order === 'risk' ? 'Risk' : 'Narrative';
  const control = page.getByRole('group', { name: 'Order Files', exact: true });
  const started = page
    .waitForResponse(
      (response) =>
        new URL(response.url()).pathname === endpoint &&
        response.request().method() === 'POST' &&
        response.request().postDataJSON()?.mode === order,
    )
    .then(async (response) => {
      if (!response.ok()) throw new Error(`Starting the ${order} analysis returned HTTP ${response.status()}`);
      const { id } = await response.json();
      if (!Number.isSafeInteger(id)) throw new Error(`Starting the ${order} analysis returned no job ID`);
      return id;
    });
  // GB2-KWETHD: give the real provider job its own deadline before checking the rendered order.
  const completed = page.waitForResponse(
    async (response) => {
      const path = new URL(response.url()).pathname;
      if (response.request().method() !== 'GET' || !path.startsWith(`${endpoint}/`)) return false;
      if (path !== `${endpoint}/${await started}`) return false;
      return !response.ok() || (await response.json()).status !== 'running';
    },
    { timeout: 30_000 },
  );
  const [response] = await Promise.all([
    completed,
    started,
    control.getByRole('button', { name: label, exact: true }).click(),
  ]);
  if (!response.ok()) throw new Error(`Reading the ${order} analysis returned HTTP ${response.status()}`);
  const { status, message } = await response.json();
  if (status !== 'complete' && status !== 'partial') {
    throw new Error(`The ${order} analysis ended with status ${status}.${message ? ` ${message}` : ''}`);
  }
  await control.getByRole('button', { name: label, exact: true, pressed: true }).waitFor();
  await readyStates[`analysis-${order}`](page);
}

const stepRunners = {
  async 'open-comparison'(page, _step, context) {
    await openComparison(page, context.paths.changed);
    await showComparisonFiles(page);
    await readyStates.review(page);
  },
  async 'open-direct-comparison'(page, step, context) {
    await ensureComparisonSource(page);
    await page
      .getByRole('group', { name: 'Compare', exact: true })
      .getByRole('button', { name: 'Files or Folders', exact: true })
      .click();
    const { before, after, beforeFolder, afterFolder } = context.paths;
    await page.getByRole('textbox', { name: 'Before Path', exact: true }).fill(step.folders ? beforeFolder : before);
    await page.getByRole('textbox', { name: 'After Path', exact: true }).fill(step.folders ? afterFolder : after);
    await submitComparison(page);
    await showComparisonFiles(page);
    await readyStates.review(page);
  },
  async 'open-git-mode'(page, step, context) {
    await ensureComparisonSource(page);
    const path = page.getByRole('textbox', { name: 'Repository Path', exact: true });
    await path.fill(context.paths.changed);
    await page.getByRole('combobox', { name: 'Git Changes', exact: true }).click();
    await page.getByRole('option', { name: step.mode, exact: true }).click();
    if (step.mode === 'Commit Range') {
      await page.getByRole('textbox', { name: 'From Revision', exact: true }).fill('HEAD~1');
      await page.getByRole('textbox', { name: 'To Revision', exact: true }).fill('HEAD');
    } else if (step.mode === 'Commit' || step.mode === 'Branch Comparison') {
      await page.getByRole('textbox', { name: 'Revision', exact: true }).fill('HEAD');
    }
    await submitComparison(page);
    await showComparisonFiles(page);
  },
  async 'use-control'(page, step) {
    const control = flowControl(page, step);
    if (step.value === undefined) await control.click();
    else await control.fill(step.value);
  },
  'press-key': (page, step) => page.keyboard.press(step.key),
  async 'save-analysis-settings'(page) {
    const settings = page.locator('.settings-view');
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    await settings.waitFor({ state: 'hidden' });
  },
  async 'pan-image'(page) {
    const after = page.locator('[data-media-region-side="after"]');
    const bounds = await after.boundingBox();
    if (bounds === null) throw new Error('No image pane to pan');
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.wheel(0, 160);
    await page.waitForFunction(() =>
      ['before', 'after'].every(
        (side) => (document.querySelector(`[data-media-region-side="${side}"]`)?.scrollTop ?? 0) > 0,
      ),
    );
  },
  async 'reveal-context'(page) {
    await page
      .locator('.context-expander[data-gap="1"]')
      .getByRole('button', { name: 'Show 20 Below', exact: true })
      .click();
  },
  async 'jump-definition'(page) {
    const target = page
      .locator('[data-after-line="2"] [data-token="symbol"]')
      .getByText('localTarget', { exact: true });
    await target.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
    // The link hint is transient while the modifier and pointer are over the symbol.
    await page.mouse.move(0, 0);
  },
  async 'start-image-region'(page) {
    await page.getByRole('button', { name: 'Add Region Comment', exact: true }).click();
    await page.locator('[data-media-region-side="after"]').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
  },
  async 'attach-sample'(page) {
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'attach',
    );
    await page.locator('input[type="file"]').setInputFiles({
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: await sharp({
        create: { width: 96, height: 56, channels: 3, background: '#506b91' },
      })
        .png()
        .toBuffer(),
    });
    if (!(await saved).ok()) throw new Error('Could not attach the sample image');
    await page.waitForFunction(() => document.querySelector('img[alt="sample.png"]')?.naturalWidth > 0);
    await page.getByRole('button', { name: 'Enlarge sample.png', exact: true }).click();
  },
  async 'follow-cited-commit'(page) {
    await readyStates['analysis-note'](page);
    const opened = page.context().waitForEvent('page');
    await page.getByRole('button', { name: 'the previous summary', exact: true }).click();
    return opened;
  },
  async 'restore-saved-review'(page, _step, state) {
    await state.host.restart();
    await page.goto(state.host.url);
    await page.addStyleTag({ content: quiet });
    await openComparison(page, state.paths.changed);
    await readyStates.review(page);
    await stepRunners['open-share-menu'](page);
    await page.getByRole('menuitem', { name: 'Saved Reviews…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Saved Reviews', exact: true });
    await dialog
      .getByRole('button', { name: /^(?!Actions for).*review-/u })
      .first()
      .click();
    await dialog.getByText('Review Open', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await stepRunners['select-file'](page, { name: 'review.ts' });
    await page.getByRole('button', { name: /Check the temporary path before replacing the file/u }).click();
  },
  async 'select-file'(page, step) {
    await page
      .getByRole('treeitem', { name: new RegExp(step.name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u') })
      .click();
  },
  'order-files'(page, { order }) {
    return selectAnalysisOrder(page, order);
  },
  async 'open-ai-note'(page) {
    await page.getByRole('button', { name: /AI note.*resolved notes/u }).click();
  },
  async 'open-outline'(page) {
    try {
      await page.getByRole('button', { name: 'Symbol Outline', exact: true }).click();
    } catch (error) {
      if (error instanceof errors.TimeoutError) await retainReadinessTimeout(page, 'outline-toolbar').catch(() => {});
      throw error;
    }
  },
  async 'open-share-menu'(page) {
    await page.getByRole('button', { name: 'Share Feedback', exact: true }).click();
  },
  async 'widen-file-rail'(page) {
    const handle = page.getByRole('separator', { name: /Changed Files/u });
    await handle.press('End');
    await handle.blur();
  },
  async comment(page, step) {
    await page
      .locator(
        `.text-diff[data-line-cursor] .diff-cell:is([data-side="after"], [data-side="both"])[data-after-line="${step.line}"]`,
      )
      .first()
      .click();
    // Return the pointer to where every capture starts, so no hover state reaches the image.
    await page.mouse.move(0, 0);
    const inspector = page.getByRole('region', { name: 'Discussion' });
    await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill(step.text);
    const created = page.waitForResponse((response) => response.url().endsWith('/discussion') && response.ok());
    await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
    await created;
  },
  async appearance(page, step) {
    const entry = page.getByRole('button', { name: 'Settings', exact: true });
    if (await entry.isVisible()) {
      await entry.click();
    } else {
      await page.getByRole('button', { name: 'More Tools', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    }
    const settings = page.locator('.settings-view');
    const saved = page.waitForResponse(
      (response) => response.url().endsWith('/api/v1/settings') && response.request().method() === 'PUT',
    );
    await settings.getByRole('radio', { name: step.scheme === 'dark' ? 'Dark' : 'Light', exact: true }).check();
    await saved;
    await page.waitForFunction((scheme) => document.documentElement.dataset.kuiScheme === scheme, step.scheme);
    await settings.getByRole('button', { name: 'Settings', exact: true, pressed: true }).click();
    await settings.waitFor({ state: 'hidden' });
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  },
};

async function frameTree(page, viewport) {
  const tree = await captureElementTree(page, 'body', { x: 0, y: 0, ...viewport });
  const images = [];
  const nodes = [...tree];
  while (nodes.length > 0) {
    const node = nodes.pop();
    if (node.imageSrc?.startsWith('blob:')) images.push(node);
    nodes.push(...node.children);
  }
  if (images.length === 0) return tree;

  // Attachment previews use browser-owned URLs that cannot load once the capture closes.
  const sources = await page.evaluate(
    async (urls) => {
      return Promise.all(
        urls.map(async (url) => {
          const response = await fetch(url);
          const blob = await response.blob();
          return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
        }),
      );
    },
    images.map((image) => image.imageSrc),
  );
  images.forEach((image, index) => {
    image.imageSrc = sources[index];
  });
  return tree;
}

function watchHostRequests(page) {
  const pending = new Set();
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/')) pending.add(request);
  });
  const finished = (request) => pending.delete(request);
  page.on('requestfinished', finished);
  page.on('requestfailed', finished);
  return async () => {
    while (pending.size > 0) {
      await Promise.all(
        [...pending].map(async (request) => {
          const response = await request.response();
          await response?.finished();
          pending.delete(request);
        }),
      );
    }
  };
}

async function afterPaint(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function captureWorkbenchPng(page, browser, scene, outlineLayouts) {
  const options = { animations: 'disabled', caret: 'hide' };
  if (scene.id === 'review-outline') {
    const selector = '[role="group"][aria-label="Show Symbols From"]';
    const outline = page.locator(selector);
    const { fits, top, layout } = await outline.evaluate((element, recordLayout) => {
      const fits = element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight;
      const rect = element.getBoundingClientRect();
      if (!recordLayout) return { fits, top: rect.top };
      const { overflowX, overflowY } = getComputedStyle(element);
      return {
        fits,
        top: rect.top,
        layout: {
          rect: rect.toJSON(),
          overflowX,
          overflowY,
          scrollLeft: element.scrollLeft,
          scrollTop: element.scrollTop,
          scrollWidth: element.scrollWidth,
          scrollHeight: element.scrollHeight,
          clientWidth: element.clientWidth,
          clientHeight: element.clientHeight,
          choices: Array.from(element.querySelectorAll('button'), (choice) => ({
            label: choice.getAttribute('aria-label'),
            pressed: choice.getAttribute('aria-pressed'),
            rect: choice.getBoundingClientRect().toJSON(),
            children: Array.from(choice.children, (child) => child.getBoundingClientRect().toJSON()),
          })),
        },
      };
    }, outlineLayouts !== undefined);
    if (!fits) throw new Error('The outline side selector overflows in the capture viewport');
    // GB2-01P7T9: the selector raster shifts with a fractional origin on hosted macOS.
    const pixelOffset = Math.round(top) - top;
    const style = await page.addStyleTag({
      content: `${selector} { overflow: clip; position: relative; top: ${pixelOffset}px; }`,
    });
    try {
      await afterPaint(page);
      const png = await page.screenshot(options);
      if (layout !== undefined) {
        const capturedTop = await outline.evaluate((element) => element.getBoundingClientRect().top);
        outlineLayouts.push({ ...layout, capturedTop, renderer: await captureRendererStatus(browser) });
      }
      return png;
    } finally {
      if (!page.isClosed()) await style.evaluate((element) => element.remove());
    }
  }
  return page.screenshot(options);
}

async function captureRendererStatus(browser) {
  const session = await browser.newBrowserCDPSession();
  try {
    const { gpu } = await session.send('SystemInfo.getInfo');
    return gpu.featureStatus ?? null;
  } finally {
    await session.detach();
  }
}

async function measureImageCommentCapture(page, browser) {
  const selection = page.getByRole('tree', { name: 'Changed Files' }).getByRole('treeitem', { selected: true });
  const layout = await selection.evaluate((row) => {
    const { backgroundColor, border, borderRadius, boxShadow, transform } = getComputedStyle(row);
    return {
      row: row.getBoundingClientRect().toJSON(),
      tree: row.closest('[role="tree"]').getBoundingClientRect().toJSON(),
      pixelRatio: window.devicePixelRatio,
      backgroundColor,
      border,
      borderRadius,
      boxShadow,
      transform,
    };
  });
  return { layout, renderer: await captureRendererStatus(browser) };
}

async function measureShareFeedbackCapture(page, browser) {
  const button = page.getByRole('button', { name: 'Share Feedback', exact: true });
  const layout = await button.evaluate((element) => {
    const { backgroundColor, borderRadius, boxShadow, transform } = getComputedStyle(element);
    return {
      button: element.getBoundingClientRect().toJSON(),
      pixelRatio: window.devicePixelRatio,
      backgroundColor,
      borderRadius,
      boxShadow,
      transform,
    };
  });
  return { layout, renderer: await captureRendererStatus(browser) };
}

async function catalogExampleClip(page, scene, frame) {
  const demo = page.locator(`[data-demo="${scene.catalog}"]`);
  const example = demo.getByRole('region', { name: frame.example, exact: true });
  await example.waitFor();
  await example.evaluate((element) => element.scrollIntoView({ block: 'start', inline: 'nearest' }));
  if (frame.search !== undefined) {
    await page.keyboard.press('Control+f');
    await example.getByRole('searchbox', { name: 'Find in Diff' }).fill(frame.search);
  }
  let specimen = example;
  if (frame.menu !== undefined) {
    await example.getByRole('button', { name: frame.menu, exact: true }).click();
    specimen = example.getByRole('menu');
    await specimen.waitFor();
    await page.mouse.move(0, scene.viewport.height - 1);
  }
  if (frame.dialog !== undefined) {
    await example.getByRole('button', { name: frame.dialog.trigger, exact: true }).click();
    specimen = example.getByRole('dialog', { name: frame.dialog.name, exact: true });
    await specimen.waitFor();
    if (frame.dialog.submit !== undefined) {
      const submit = specimen.getByRole('button', { name: frame.dialog.submit, exact: true });
      await submit.click();
      if (frame.name === 'error') await specimen.getByRole('alert').waitFor();
      if (frame.name === 'loading') await submit.and(page.locator(':disabled')).waitFor();
    }
    await page.mouse.move(0, scene.viewport.height - 1);
  }
  await afterPaint(page);
  const bounds = await specimen.boundingBox();
  // A scroll offset is device-pixel aligned while layout bounds may be fractional.
  const rounding = 0.5;
  if (
    bounds === null ||
    bounds.x < -rounding ||
    bounds.x + bounds.width > scene.viewport.width + rounding ||
    bounds.y < -rounding ||
    bounds.y + bounds.height > scene.viewport.height + rounding
  ) {
    throw new Error(`${scene.id}/${frame.name}: catalog example is clipped`);
  }
  const outset = frame.menu === undefined && frame.dialog === undefined ? 0 : 8;
  const x = Math.max(0, Math.floor(bounds.x) - outset);
  const y = Math.max(0, Math.floor(bounds.y) - outset);
  return {
    x,
    y,
    width: Math.min(scene.viewport.width, Math.ceil(bounds.x + bounds.width) + outset) - x,
    height: Math.min(scene.viewport.height, Math.ceil(bounds.y + bounds.height) + outset) - y,
  };
}

/**
 * Runs `scene` on a fresh host and browser and returns its artifacts: `<id>.png` and `<id>.svg` for a still, and
 * `<id>.svg` (animated) plus one `<id>-<frame>.png` per frame for an animation. Catalog examples
 * each produce a cropped `<id>-<frame>.png` and `<id>-<frame>.svg` pair.
 */
async function captureScene(scene, analysisFixture, rendererFixture, signal, { outlineLayouts, edgeCaptures }) {
  signal?.throwIfAborted();
  const host = await startHost(analysisFixture, {
    overflow: scene.frames.some((frame) => frame.state === 'overflow'),
    staged: scene.frames.some((frame) => frame.steps?.some((step) => step.mode === 'Staged Changes')),
    difftool: scene.difftool,
    extended: scene.extended,
    // GB2-K4E9CS: the region overlay is visible without resampling a synthetic shape edge.
    solidImage: scene.frames.some((frame) => frame.steps?.some(({ action }) => action === 'start-image-region')),
    rendererFixture,
  });
  let browser;
  let browserClosing;
  const closeBrowser = () => (browserClosing ??= browser?.close());
  const abortCapture = () => {
    void closeBrowser()?.catch(() => {});
  };
  signal?.addEventListener('abort', abortCapture, { once: true });
  try {
    signal?.throwIfAborted();
    const compact = scene.viewport.width < 730;
    // GB2-Q71QW4: keep the capture compositor on the bundled software driver across CI machines.
    const args = ['--use-gl=angle', '--use-angle=swiftshader'];
    if (
      process.platform === 'win32' &&
      ['workbench-image-comment', 'review-tour', 'workbench-publish-feedback'].includes(scene.id)
    ) {
      // GB2-Q7WS1F, GB2-NPZYV9, and GB2-2FE6N9: stabilize rounded edges across Windows launches.
      args.push('--disable-skia-graphite');
    }
    if (scene.frames.some((frame) => frame.ready === 'outline')) {
      // GB2-DYX90W: keep the outline's scrollable selector on the same paint path as its dialog.
      args.push('--disable-threaded-scrolling');
      // GB2-01P7T9: repeated hosted captures vary despite identical selector layout.
      args.push('--disable-skia-graphite');
      if (process.platform === 'darwin') {
        // GB2-1XT7K2: rounded sidebar edges behind the Outline alternate between two pixel outputs.
        args.push('--disable-gpu-rasterization');
      }
    }
    browser = await chromium.launch({ args });
    signal?.throwIfAborted();
    const context = await browser.newContext({
      viewport: scene.viewport,
      deviceScaleFactor: 1,
      colorScheme: scene.scheme,
      locale: 'en-US',
      timezoneId: 'UTC',
      reducedMotion: 'reduce',
    });
    let page = await context.newPage();
    let waitForHost = watchHostRequests(page);
    page.setDefaultTimeout(15_000);
    await context.addInitScript(freezeNondeterminism, frozenTime);
    if (scene.clipboard === 'fixture') await context.addInitScript(isolateClipboard);
    const url = new URL(scene.catalog === undefined ? '/' : '/ux-demo/', host.url);
    if (scene.catalog !== undefined) {
      url.searchParams.set('component', scene.catalog);
      url.searchParams.set('comparison', '1');
    }
    await page.goto(url.href);
    await page.addStyleTag({ content: scene.kind === 'catalog' ? catalogQuiet : quiet });
    if (scene.difftool && compact) await showComparisonFiles(page);
    if (scene.catalog === undefined) {
      await readyStates[scene.difftool ? 'review' : 'source-entry'](page);
    }

    const artifacts = {};
    const trees = [];
    const state = { host, paths: host.paths };
    clearEmbeddedFonts();
    if (scene.kind === 'catalog') {
      await page.mouse.move(0, scene.viewport.height - 1);
      for (const frame of scene.frames) {
        const clip = await catalogExampleClip(page, scene, frame);
        const artifact = `${scene.id}-${frame.name}`;
        // GB2-KHTG30: keep Chromium's viewport raster stable and crop the rendered pixels losslessly.
        const viewport = await page.screenshot({ animations: 'disabled', caret: 'hide' });
        artifacts[`${artifact}.png`] = await sharp(viewport)
          .extract({ left: clip.x, top: clip.y, width: clip.width, height: clip.height })
          .png()
          .toBuffer();
        const tree = await captureElementTree(page, 'body', clip);
        artifacts[`${artifact}.svg`] = Buffer.from(elementTreeToSvg(tree, clip.width, clip.height));
        clearEmbeddedFonts();
        if (frame.menu !== undefined) await page.keyboard.press('Escape');
        if (frame.dialog !== undefined && frame.name !== 'loading') {
          await page.keyboard.press('Escape');
          await page.getByRole('dialog', { name: frame.dialog.name, exact: true }).waitFor({ state: 'hidden' });
        }
      }
      return artifacts;
    }
    for (const frame of scene.frames) {
      for (const step of frame.steps) {
        const opened = await stepRunners[step.action](page, step, state);
        if (opened !== undefined) {
          page = opened;
          page.setDefaultTimeout(15_000);
          waitForHost = watchHostRequests(page);
          await page.waitForLoadState();
          await page.addStyleTag({ content: quiet });
        }
      }
      if (frame.state) await optInStates[frame.state](page, state);
      else await readyStates[frame.ready](page, frame);
      // The last click may now sit over a different control after the workbench rerenders.
      await page.mouse.move(0, 0);
      await afterPaint(page);
      if (frame.state !== 'loading') {
        await waitForHost();
        await afterPaint(page);
      }
      const png = await captureWorkbenchPng(page, browser, scene, outlineLayouts);
      artifacts[scene.kind === 'still' ? `${scene.id}.png` : `${scene.id}-${frame.name}.png`] = png;
      if (edgeCaptures !== undefined && (scene.id === 'workbench-image-comment' || frame.name === 'attachment')) {
        const repeatPng = await captureWorkbenchPng(page, browser, scene);
        const measure =
          scene.id === 'workbench-image-comment' ? measureImageCommentCapture : measureShareFeedbackCapture;
        edgeCaptures.push({ repeatPng, ...(await measure(page, browser)) });
      }
      trees.push({ tree: await frameTree(page, scene.viewport), hold: frame.hold ?? 1600 });
      if (state.release) {
        state.release();
        state.release = undefined;
        await showComparisonFiles(page);
        await readyStates.review(page);
      }
    }

    const { width, height } = scene.viewport;
    if (scene.kind === 'still') {
      artifacts[`${scene.id}.svg`] = Buffer.from(elementTreeToSvg(trees[0].tree, width, height));
    } else {
      const frames = trees.map(({ tree, hold }, index) => ({
        svgContent: elementTreeToSvgInner(tree, width, height, `f${index}-`, true, 2, false),
        duration: hold,
        transition: { type: 'crossfade', duration: 300 },
      }));
      artifacts[`${scene.id}.svg`] = Buffer.from(
        generateAnimatedSvg({ width, height, frames, fontFaceCss: getEmbeddedFontFaceCss(), background: '#ffffff' }),
      );
    }
    return artifacts;
  } finally {
    signal?.removeEventListener('abort', abortCapture);
    try {
      await closeBrowser();
    } finally {
      await host.stop();
    }
  }
}

export async function runRepeatedScene(scene, count, signal, options = {}) {
  signal?.throwIfAborted();
  const releaseFixtureLock = await acquireFixtureLock(signal);
  let analysisFixture;
  let rendererFixture;
  try {
    analysisFixture = scene.analysis === 'fixture' ? await buildAnalysisFixture() : undefined;
    rendererFixture = scene.renderer === 'fixture' ? await buildRendererFixture() : undefined;
    const runs = [];
    for (let run = 0; run < count; run += 1) {
      runs.push(await captureScene(scene, analysisFixture, rendererFixture, signal, options));
      signal?.throwIfAborted();
    }
    return runs;
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    try {
      await Promise.all([analysisFixture?.stop(), rendererFixture?.stop()]);
    } finally {
      await releaseFixtureLock();
    }
  }
}

export async function runScene(scene) {
  const [artifacts] = await runRepeatedScene(scene, 1);
  return artifacts;
}

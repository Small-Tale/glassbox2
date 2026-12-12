import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { chromium, webkit } from 'playwright';

import { assertSourceFormAlignment } from './source-form-alignment.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const executable = join(root, 'target', 'debug', `glassbox-server${process.platform === 'win32' ? '.exe' : ''}`);
const captures = process.env.GLASSBOX_BROWSER_CAPTURES;
const browserType = process.env.GLASSBOX_BROWSER === 'webkit' ? webkit : chromium;

/** GB2-3M3676: the line a plain click comments on, on one side of a diff that takes comments. */
function commentLine(page, line, side = 'after') {
  return page
    .locator(
      `.text-diff[data-line-cursor] .diff-cell:is([data-side="${side}"], [data-side="both"])[data-${side}-line="${line}"]`,
    )
    .first();
}

function svg(color) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#e7eaef"/><circle cx="160" cy="90" r="62" fill="${color}"/><script>window.mediaScriptRan = true</script></svg>`;
}

async function seedReview(scratch) {
  const repo = join(scratch, 'Fieldnotes');
  await mkdir(repo);
  const [file, image] = ['bundle.ts', 'mark.svg'].map((name) => join(repo, name));
  const diagram = join(repo, 'flow.dot');
  const long = join(repo, 'long.txt');
  const git = (...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
      cwd: repo,
      windowsHide: true,
    });
  git('init', '-q', '--initial-branch=review');
  await writeFile(file, 'export const revision = 1;\n');
  await writeFile(image, svg('#506b91'));
  await writeFile(diagram, 'digraph { a -> b }\n');
  await writeFile(long, Array.from({ length: 100 }, (_, index) => `old ${index}\n`).join(''));
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
  await writeFile(file, 'export const revision = 2;\n');
  await writeFile(image, svg('#3b7c68'));
  await writeFile(diagram, 'digraph { a -> c }\n');
  await writeFile(long, Array.from({ length: 100 }, (_, index) => `new ${index}\n`).join(''));
  const before = join(scratch, 'before.txt');
  const after = join(scratch, 'after.txt');
  await writeFile(before, 'before\n');
  await writeFile(after, 'after\n');
  return { repo, before, after };
}

async function capture(page, name) {
  if (!captures) return;
  await mkdir(captures, { recursive: true });
  await page.screenshot({ path: join(captures, `${name}.png`), animations: 'disabled' });
}

async function openFileActions(page) {
  await page.getByRole('button', { name: 'File Actions', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'File Actions', exact: true }).and(page.locator(':popover-open'));
  await menu.waitFor();
  return menu;
}

function fileCommand(menu, name) {
  return menu.getByRole('menuitem', { name, exact: true });
}

async function enableTextClipboard(page, origin) {
  if (browserType !== webkit) {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    return;
  }
  // GB2-Q1P11J: Playwright cannot grant clipboard permissions in WebKit. Keep the test clipboard page-local.
  await page.addInitScript(() => {
    let copiedText = '';
    Object.defineProperties(navigator.clipboard, {
      readText: { value: () => Promise.resolve(copiedText) },
      writeText: {
        value: (text) => {
          copiedText = text;
          return Promise.resolve();
        },
      },
    });
  });
}

async function cancelInitialSource(page) {
  const dialog = page.getByRole('dialog', { name: 'Comparison Source', exact: true });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
}

async function openSetting(page, category) {
  const view = page.locator('.settings-view');
  if (!(await view.isVisible())) {
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    if (await settings.isVisible()) {
      await settings.click();
    } else {
      await page.getByRole('button', { name: 'More Tools', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    }
    await view.waitFor();
  }
  if (!(await view.getByRole('heading', { name: category, exact: true }).isVisible())) {
    const nav = view.getByRole('navigation', { name: 'Settings Categories', exact: true });
    if (!(await nav.isVisible())) {
      await view.getByRole('button', { name: 'Show Settings Categories', exact: true }).click();
    }
    await nav.getByRole('button', { name: category, exact: true }).click();
  }
  await view.getByRole('heading', { name: category, exact: true }).waitFor();
  return view;
}

/** Analysis settings PUTs each page has sent and not yet seen answered (GB2-PRF4V6). */
const analysisWrites = new WeakMap();

function trackAnalysisWrites(page) {
  const writes = { pending: 0, idle: Promise.resolve(), settle: () => undefined };
  analysisWrites.set(page, writes);
  const isWrite = (request) => request.url().endsWith('/api/v1/settings/analysis') && request.method() === 'PUT';
  const finish = (request) => {
    if (!isWrite(request)) return;
    writes.pending -= 1;
    if (writes.pending === 0) writes.settle();
  };
  page.on('request', (request) => {
    if (!isWrite(request)) return;
    if (writes.pending === 0) writes.idle = new Promise((resolve) => (writes.settle = resolve));
    writes.pending += 1;
  });
  page.on('requestfinished', finish);
  page.on('requestfailed', finish);
}

/**
 * Waits until AI Tools autosave has written `expected` and no later write is still in flight (GB2-F9EGVV,
 * GB2-PRF4V6). A queued autosave can briefly leave an intermediate draft in the file that matches, so a
 * match counts only once every sent write has been answered. Each pass arms the next PUT waiter before
 * reading the file, so a write that lands between the two is never missed.
 */
async function persistedAnalysis(page, settings, expected) {
  const writes = analysisWrites.get(page);
  for (;;) {
    await writes?.idle;
    const next = page.waitForResponse(
      (response) => response.url().endsWith('/api/v1/settings/analysis') && response.request().method() === 'PUT',
      { timeout: 10_000 },
    );
    const current = JSON.parse(await readFile(join(settings, 'settings.json'), 'utf8').catch(() => '{}')).analysis;
    if (isDeepStrictEqual(current, expected) && (writes === undefined || writes.pending === 0)) {
      next.catch(() => undefined);
      return;
    }
    if (isDeepStrictEqual(current, expected)) {
      next.catch(() => undefined);
      continue;
    }
    assert((await next).ok());
  }
}

async function closeSettings(view) {
  await view.getByRole('button', { name: 'Settings', exact: true, pressed: true }).click();
  await view.waitFor({ state: 'hidden' });
}

async function chooseDarkAppearance(page) {
  const view = await openSetting(page, 'General');
  const saved = page.waitForResponse(
    (response) => response.url().endsWith('/api/v1/settings') && response.request().method() === 'PUT',
  );
  await view.getByRole('radio', { name: 'Dark', exact: true }).check();
  assert((await saved).ok());
  await page.waitForFunction(() => document.documentElement.dataset.kuiScheme === 'dark');
  await closeSettings(view);
}

// GB2-37CHY5: provider execution has its own budget before native UI interactions.
async function completeAnalysis(page, mode, trigger) {
  const endpoint = '/api/v1/review/analysis';
  const timeout = 30_000;
  const started = page
    .waitForResponse(
      (response) =>
        new URL(response.url()).pathname === endpoint &&
        response.request().method() === 'POST' &&
        response.request().postDataJSON()?.mode === mode,
      { timeout },
    )
    .then(async (response) => {
      assert(response.ok(), `Starting ${mode} analysis returned HTTP ${response.status()}`);
      const { id } = await response.json();
      assert(Number.isSafeInteger(id) && id > 0, `The ${mode} analysis job returned an ID`);
      return id;
    });
  let progress = 'no matching status response';
  const terminal = page
    .waitForResponse(
      async (response) => {
        const path = new URL(response.url()).pathname;
        if (response.request().method() !== 'GET' || !path.startsWith(`${endpoint}/`)) return false;
        if (path !== `${endpoint}/${await started}`) return false;
        if (!response.ok()) return true;
        const job = await response.json();
        progress = job.status === 'running' ? `running (${job.completed}/${job.total})` : job.status;
        return job.status !== 'running';
      },
      { timeout },
    )
    .catch((error) => {
      throw new Error(`${mode} analysis did not reach a terminal status. Last progress: ${progress}.`, {
        cause: error,
      });
    });
  const [id, response] = await Promise.all([started, terminal, trigger()]);
  assert(response.ok(), `Reading ${mode} analysis job ${id} returned HTTP ${response.status()}`);
  const job = await response.json();
  assert.equal(job.status, 'complete', `Expected complete ${mode} analysis job ${id}`);
  return job.result;
}

async function exerciseWorkbench(page, url, paths, settings) {
  const role = (name, label) => page.getByRole(name, { name: label, exact: typeof label === 'string' });
  const button = (name) => role('button', name);
  const input = (name) => role('textbox', name);
  const comment = async (text, side) => {
    const inspector = role('region', 'Discussion');
    await inspector.getByText(side).waitFor();
    await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill(text);
    const created = page.waitForResponse(
      (response) =>
        response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'create',
    );
    await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
    const response = await created;
    assert(response.ok(), await response.text());
  };

  await page.goto(url);
  await input('Repository Path').fill(paths.repo);
  await button('Open Comparison').click();
  await role('treeitem', /bundle\.ts/).click();
  await button('Inline').click();
  assert.equal(await button('Inline').getAttribute('aria-pressed'), 'true');
  await button('Wrap').click();
  assert.equal(await button('Wrap').getAttribute('aria-pressed'), 'false');
  await commentLine(page, 1).click();
  await comment('Check the next revision.', /After line 1/);

  await role('treeitem', /mark\.svg/).click();
  await role('img', 'After image').waitFor();
  await page.waitForFunction(() => document.querySelector('img[data-media-side="after"]')?.naturalWidth > 0);
  assert.match(await role('img', 'After image').getAttribute('src'), /^data:image\/svg\+xml;base64,/u);
  assert.equal(await page.evaluate(() => Reflect.has(window, 'mediaScriptRan')), false);
  await button('SVG Source').click();
  assert.equal(await page.locator('.media-diff pre').count(), 2);
  // GB2-BJTE39: the slice position is a Kerf Slider whose keyboard value reaches the overlay.
  await button('Slice').click();
  const slice = page.getByRole('slider', { name: 'Slice position' });
  await slice.focus();
  await page.keyboard.press('End');
  assert.equal(await slice.inputValue(), '100');
  await page.waitForFunction(() =>
    document.querySelector('.media-diff__overlay')?.style.cssText.includes('--glassbox-slice: 100%'),
  );
  await page.keyboard.press('Home');
  await page.waitForFunction(() =>
    document.querySelector('.media-diff__overlay')?.style.cssText.includes('--glassbox-slice: 0%'),
  );
  await capture(page, 'media-slice');
  await button('Side by Side').click();
  await button('Add Region Comment').focus();
  await page.keyboard.press('Enter');
  const before = page.locator('[data-media-region-side="before"]');
  await before.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await page.getByRole('status').filter({ hasText: 'Before region at 40%' }).waitFor();
  await page.keyboard.press('Enter');
  await comment('Check the previous mark.', /Before image region/);
  await role('button', /Open Region Comment/).waitFor();

  await chooseDarkAppearance(page);
  assert.equal(JSON.parse(await readFile(join(settings, 'settings.json'), 'utf8')).appearance, 'dark');
  for (const width of [1440, 940, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await role('button', /Open Region Comment/).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await capture(page, `workbench-${width}`);
  }

  await button('Change').click();
  await role('group', 'Compare').getByRole('button', { name: 'Files or Folders', exact: true }).click();
  await input('Before Path').fill(paths.before);
  await input('After Path').fill(paths.after);
  await button('Open Comparison').click();
  await role('treeitem', /after\.txt/).click();
  await page.locator('.text-diff').getByText('after', { exact: true }).waitFor();
}

// HS2-04T93G: a dialog's title, content and footer share one inset. The title and a content line start on
// the same x, and the footer's right inset equals that left inset.
async function assertDialogInset(dialog, content) {
  const edges = await dialog.evaluate((root, text) => {
    const textLeft = (element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().left;
    };
    const frame = root.getBoundingClientRect();
    const line = [...root.querySelectorAll('*')].find(
      (element) => element.children.length === 0 && element.textContent?.trim() === text,
    );
    const last = [...root.querySelectorAll('button')].at(-1);
    return {
      titleLeft: textLeft(root.querySelector('h2')) - frame.left,
      contentLeft: textLeft(line) - frame.left,
      footerRight: frame.right - last.getBoundingClientRect().right,
    };
  }, content);
  assert(
    Math.abs(edges.titleLeft - edges.contentLeft) <= 1.5,
    `title and content edges differ: ${JSON.stringify(edges)}`,
  );
  assert(
    Math.abs(edges.footerRight - edges.titleLeft) <= 1.5,
    `footer inset differs from the title's: ${JSON.stringify(edges)}`,
  );
}

async function withWorkbench(
  exercise,
  { launchArgs = () => [], renderer = false, provider = false, environment = () => ({}) } = {},
) {
  const scratch = await mkdtemp(join(tmpdir(), 'glassbox-browser-'));
  const settings = join(scratch, 'settings');
  let host;
  let reader;
  let exited;
  let browser;
  try {
    const paths = await seedReview(scratch);
    const rendererPath = renderer ? join(scratch, `renderer${process.platform === 'win32' ? '.exe' : ''}`) : '';
    if (renderer) {
      const fixture = join(root, 'crates', 'glassbox-server', 'tests', 'fixtures', 'diagram_renderer.rs');
      execFileSync('rustc', [fixture, '-o', rendererPath], { windowsHide: true });
    }
    const providerHome = join(scratch, 'providers');
    if (provider) {
      await mkdir(providerHome);
      const fixture = join(root, 'crates', 'glassbox-server', 'tests', 'fixtures', 'analysis_provider.rs');
      const executable = join(providerHome, `analysis-fixture${process.platform === 'win32' ? '.exe' : ''}`);
      execFileSync('rustc', ['--edition=2024', fixture, '-o', executable], { windowsHide: true });
      // GB2-NH3MXH: every manifest is detected, so backups are installed only when a test asks for them.
      const backups = provider === 'with-backups';
      for (const [id, name] of [
        ['desktop', 'Desktop Fixture'],
        ...(backups
          ? [
              ['backup-alpha', 'Alpha Fixture'],
              ['backup-beta', 'Beta Fixture'],
            ]
          : []),
      ]) {
        await writeFile(join(providerHome, `${id}.json`), JSON.stringify({ version: 1, id, name, executable }));
      }
    }
    async function restart() {
      reader?.close();
      host?.kill();
      await exited;
      host = spawn(executable, ['--assets', join(root, 'clients', 'web', 'dist'), ...launchArgs(paths)], {
        cwd: root,
        env: {
          ...process.env,
          GLASSBOX_SETTINGS_DIRECTORY: settings,
          GLASSBOX_FEEDBACK_DIRECTORY: join(scratch, 'feedback'),
          GLASSBOX_CONTENT_RENDERER: rendererPath,
          GLASSBOX_GRAPHVIZ_EXECUTABLE: '',
          GLASSBOX_MERMAID_EXECUTABLE: '',
          GLASSBOX_JAVA_EXECUTABLE: '',
          GLASSBOX_PLANTUML_JAR: '',
          GLASSBOX_AI_PROVIDER_DIRECTORY: provider ? providerHome : '',
          GLASSBOX_AI_PROVIDER: '',
          // GB2-NH3MXH: never detect the developer's installed AI tools.
          GLASSBOX_AI_TOOL_PATH: '',
          ...environment({ scratch }),
        },
        stdio: ['ignore', 'pipe', 'inherit'],
        windowsHide: true,
      });
      exited = new Promise((resolve) => {
        host.once('close', resolve);
      });
      reader = createInterface({ input: host.stdout });
      const [address] = await Promise.race([
        once(reader, 'line', { signal: AbortSignal.timeout(10_000) }),
        once(host, 'exit').then(([code]) => {
          throw new Error(`Glassbox host exited before readiness with code ${code}`);
        }),
      ]);
      assert.match(address, /^127\.0\.0\.1:\d+$/u);
      return `http://${address}`;
    }
    const url = await restart();
    browser = await browserType.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    page.setDefaultTimeout(8000);
    trackAnalysisWrites(page);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error));
    try {
      await exercise(page, url, paths, settings, restart);
      assert.deepEqual(errors, []);
    } catch (error) {
      await capture(page, 'workbench-failure');
      throw error;
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      reader?.close();
      host?.kill();
      await exited;
      await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

test('built workbench reviews Git and direct files with persistent preferences', { timeout: 60_000 }, async () => {
  await withWorkbench(exerciseWorkbench);
});

test('GB2-KE7PAG GB2-3RFH8Q a rejected comparison survives dismissal and accepts a corrected path', async () => {
  await withWorkbench(async (page, url, { repo }) => {
    await page.goto(url);
    const dialog = page.getByRole('dialog', { name: 'Comparison Source' });
    const form = dialog.locator('form[data-review-source-form]');
    const repository = form.getByRole('textbox', { name: 'Repository Path', exact: true });
    const submit = dialog.getByRole('button', { name: 'Open Comparison', exact: true });
    const response = () => page.waitForResponse((result) => result.url().endsWith('/api/v1/review/files'));
    const rejected = response();
    await repository.fill(join(dirname(repo), 'missing-repository'));
    await submit.click();
    assert.equal((await rejected).ok(), false);
    await form.getByRole('alert').waitFor();

    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await submit.click({ trial: true });
      await assertSourceFormAlignment(form, { includesSubmit: false });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `GB2-KE7PAG-source-form-workbench-${width}`);
    }

    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Choose Comparison', exact: true }).click();
    await dialog.waitFor();
    assert.equal(await repository.inputValue(), join(dirname(repo), 'missing-repository'));
    await form.getByRole('alert').waitFor();
    const corrected = response();
    await repository.fill(repo);
    await repository.press('Enter');
    assert((await corrected).ok());
    await page.getByRole('treeitem', { name: /bundle\.ts/u }).waitFor();
    await dialog.waitFor({ state: 'hidden' });

    const rail = page.locator('[data-workbench-rail="left"]');
    const dismissed = rail.and(page.locator('[aria-hidden="true"]'));
    const file = rail.getByRole('treeitem', { name: /bundle\.ts/u });
    await page.setViewportSize({ width: 390, height: 900 });
    await dismissed.waitFor({ state: 'attached' });
    await page.getByRole('button', { name: 'Show Files', exact: true }).first().click();
    await file.waitFor();
    await page.keyboard.press('Escape');
    await dismissed.waitFor({ state: 'attached' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await file.waitFor();
  });
});

test('GB2-EVPW1F opens the requested commit range and selects its first diff', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
    const before = git('rev-parse', 'HEAD');
    git('add', 'bundle.ts');
    git(
      '-c',
      'commit.gpgsign=false',
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-qm',
      'second',
    );
    const after = git('rev-parse', 'HEAD');
    await writeFile(join(repo, 'bundle.ts'), 'export const revision = 99;\n');
    const address = new URL(url);
    address.search = new URLSearchParams({ open: 'range', directory: repo, before, after }).toString();
    await page.goto(address.href);
    const diff = page.locator('.text-diff');
    const line = commentLine(page, 1);
    await line.waitFor();
    assert.match(await diff.textContent(), /revision = 1/u);
    assert.match(await diff.textContent(), /revision = 2/u);
    assert.doesNotMatch(await diff.textContent(), /revision = 99/u);
    for (const width of [1440, 900, 400, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await line.waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `GB2-EVPW1F-range-${width}`);
    }
    await page.getByRole('button', { name: 'Change', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Repository Path', exact: true }).inputValue(), repo);
    assert.equal(await page.getByRole('textbox', { name: 'From Revision', exact: true }).inputValue(), before);
    assert.equal(await page.getByRole('textbox', { name: 'To Revision', exact: true }).inputValue(), after);
  });
});

test('GB2-90EZYR an unstaged launch displays the index-to-working-tree diff', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const git = (...args) => execFileSync('git', args, { cwd: repo, windowsHide: true });
    git('add', 'bundle.ts', 'mark.svg', 'flow.dot', 'long.txt');
    await writeFile(join(repo, 'bundle.ts'), 'export const revision = 3;\n');
    await writeFile(join(repo, 'untracked.ts'), 'export const untracked = true;\n');
    const address = new URL(url);
    address.search = new URLSearchParams({ open: 'unstaged', directory: repo }).toString();
    await page.goto(address.href);
    const diff = page.locator('.text-diff');
    await diff.getByText('export const revision = 3;', { exact: true }).waitFor();
    const contents = await diff.textContent();
    assert.match(contents, /revision = 2/u);
    assert.doesNotMatch(contents, /revision = 1/u);
    const files = page.getByRole('treeitem');
    assert.equal(await files.count(), 1);
    assert.match(await files.first().innerText(), /bundle\.ts/u);
    for (const width of [1440, 900, 400, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await diff.waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `GB2-90EZYR-unstaged-${width}`);
    }
    git('add', 'bundle.ts');
    await page.reload();
    await page.getByText('No Changed Files', { exact: true }).waitFor();
    assert.equal(await diff.count(), 0);
  });
});

test('HS2-V6962Y keeps wrapped code within its diff row after a compact resize', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const text = 'export async function writeBundle(review: Review) { return bundlePath(review.id); }';
    await writeFile(join(repo, 'bundle.ts'), `${text}\nconst nextLine = true;\n`);
    const button = (name) => page.getByRole('button', { name, exact: true });
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
    await button('Inline').click();
    const cell = page.locator('.diff-cell[data-after-line="1"]');
    await cell.getByText('writeBundle', { exact: false }).first().waitFor();
    for (const width of [940, 390, 1440]) {
      await page.setViewportSize({ width, height: 880 });
      const bounds = await cell.evaluate((element) => {
        const range = document.createRange();
        const code = element.querySelector('code');
        range.selectNodeContents(code);
        const row = element.getBoundingClientRect();
        const lines = range.getBoundingClientRect();
        return {
          lineCount: new Set(Array.from(range.getClientRects(), ({ top }) => top)).size,
          row: row.bottom,
          text: lines.bottom,
          whitespace: getComputedStyle(code).whiteSpace,
        };
      });
      if (width === 390) assert(bounds.lineCount > 1, 'Fixture should wrap in the compact view');
      assert.equal(bounds.whitespace, 'break-spaces');
      assert(bounds.text <= bounds.row, `Wrapped text extends below its row at ${width}px: ${JSON.stringify(bounds)}`);
    }
    await page.setViewportSize({ width: 390, height: 880 });
    // GB2-8T670B: at this width the layout and wrapping choices are entries of the More Tools menu.
    const tools = button('More Tools');
    const choose = async (name) => {
      await tools.click();
      await page
        .locator('[role^="menuitem"]')
        .filter({ hasText: new RegExp(`^${name}$`, 'u') })
        .click();
      await page.keyboard.press('Escape');
      await page.locator('[role^="menuitem"]').first().waitFor({ state: 'hidden' });
    };
    await choose('Side by Side');
    await choose('Wrap');
    const unwrapped = page.locator('.diff-cell[data-after-line="1"] code');
    assert.equal(await unwrapped.evaluate((code) => getComputedStyle(code).whiteSpace), 'pre');
    const diff = page.getByRole('region', { name: 'Text Diff', exact: true });
    assert(await diff.evaluate((element) => element.scrollWidth > element.clientWidth));
  });
});

test(
  'HS2-JEM47K keeps every wrapped diff cell inside its row across split and inline resizes',
  { timeout: 90_000 },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const wrapped = (name) => `export async function ${name}(review: Review) { return bundlePath(review.id); }`;
      await writeFile(
        join(repo, 'bundle.ts'),
        [
          'const first = 1;',
          wrapped('writeBundle'),
          'const second = path + ".tmp";',
          wrapped('readBundle'),
          'const third = 3;',
        ]
          .join('\n')
          .concat('\n'),
      );
      const button = (name) => page.getByRole('button', { name, exact: true });
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
      await page.getByText('writeBundle', { exact: false }).first().waitFor();
      // A comment card sits between rows, as in the reviewed layouts.
      await commentLine(page, 2).click();
      const inspector = page.getByRole('region', { name: 'Discussion', exact: true });
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Check the name.');
      const created = page.waitForResponse(
        (response) =>
          response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'create',
      );
      await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
      assert((await created).ok());

      const clippedCells = () =>
        page.evaluate(() => {
          const clipped = [];
          let wrappedCells = 0;
          for (const cell of document.querySelectorAll('.diff-cell')) {
            const code = cell.querySelector('code');
            if (!code) continue;
            const range = document.createRange();
            range.selectNodeContents(code);
            const lines = new Set(Array.from(range.getClientRects(), ({ top }) => Math.round(top))).size;
            if (lines > 1) wrappedCells += 1;
            if (range.getBoundingClientRect().bottom > cell.getBoundingClientRect().bottom + 1) {
              clipped.push({ line: cell.dataset.afterLine ?? cell.dataset.beforeLine, side: cell.dataset.side, lines });
            }
          }
          return {
            clipped,
            wrappedCells,
            gridAutoRows: getComputedStyle(document.querySelector('.text-diff__lines')).gridAutoRows,
          };
        });
      const resizeThrough = async (label, widths) => {
        for (const width of widths) {
          await page.setViewportSize({ width, height: 880 });
          await page.waitForTimeout(150);
          const result = await clippedCells();
          assert.equal(result.gridAutoRows, 'min-content', `${label} rows must size to their content at ${width}px`);
          assert.deepEqual(result.clipped, [], `${label} clips wrapped code at ${width}px`);
          if (width === 390) assert(result.wrappedCells > 0, `${label} fixture should wrap at 390px`);
        }
      };

      await resizeThrough('Side by Side', [1440, 940, 390, 1440, 390]);
      await page.setViewportSize({ width: 1440, height: 880 });
      await button('Inline').click();
      await resizeThrough('Inline', [940, 390, 1440, 390]);
    });
  },
);

test(
  'HS2-Q46BRQ closes an overlay navigator after a file is chosen and keeps a docked one open',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const button = (name) => page.getByRole('button', { name, exact: true });
      const railOpen = () =>
        page.evaluate(() => {
          const rail = document.querySelector('[aria-label="Changed Files"]');
          return rail !== null && !rail.inert && rail.getAttribute('aria-hidden') !== 'true';
        });
      const closed = () =>
        page.waitForFunction(() => {
          const rail = document.querySelector('[aria-label="Changed Files"]');
          return rail === null || rail.inert || rail.getAttribute('aria-hidden') === 'true';
        });

      await page.setViewportSize({ width: 1440, height: 880 });
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
      await page.getByRole('heading', { name: 'bundle.ts', exact: true }).waitFor();
      assert.equal(await railOpen(), true, 'A docked navigator stays open after a file is chosen');

      await page.setViewportSize({ width: 390, height: 880 });
      await closed();
      await button('Show Files').first().click();
      assert.equal(await railOpen(), true, 'Show Files opens the overlay');
      await page.getByRole('treeitem', { name: /long\.txt/ }).click();
      await closed();
      await page.getByRole('heading', { name: 'long.txt', exact: true }).waitFor();
      await page.locator('.text-diff').first().waitFor();
      const covered = await page.evaluate(() => {
        const diff = document.querySelector('.text-diff');
        const box = diff?.getBoundingClientRect();
        if (diff === null || box === undefined) return true;
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(box.height, 40) / 2);
        return top === null || !diff.contains(top);
      });
      assert.equal(covered, false, 'The chosen diff is visible once the overlay closes');

      await button('Show Files').first().click();
      assert.equal(await railOpen(), true, 'Show Files reopens the overlay');
      await page.getByRole('treeitem', { name: /long\.txt/ }).click();
      await closed();
    });
  },
);

test('GB2-QFKJXZ the pill-shaped Changed Files search keeps its filter behavior', async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const field = page.getByRole('searchbox', { name: 'Filter Changed Files', exact: true });
    const row = (name) => page.getByRole('treeitem', { name });
    await page.setViewportSize({ width: 2048, height: 1128 });
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    await row(/bundle\.ts/u).click();
    await page.locator('.text-diff').waitFor();
    await capture(page, 'GB2-QFKJXZ-filter-idle-2048');

    for (const width of [2048, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: width === 2048 ? 1128 : 900 });
      if (width === 390) await button('Show Files').click();
      await field.fill('bundle');
      await row(/bundle\.ts/u).waitFor();
      await row(/long\.txt/u).waitFor({ state: 'hidden' });
      assert.equal(await field.inputValue(), 'bundle');
      assert(
        await field.evaluate((input) => {
          const box = input.parentElement;
          const style = getComputedStyle(box);
          return (
            input.type === 'search' &&
            document.activeElement === input &&
            box.clientWidth > box.clientHeight &&
            Number.parseFloat(style.borderTopLeftRadius) >= box.getBoundingClientRect().height / 2 &&
            Number.parseFloat(style.outlineWidth) > 0
          );
        }),
        `the compact search keeps a fitted pill and focus outline at ${width}px`,
      );
      await capture(page, `GB2-QFKJXZ-filter-focused-${width}`);
      await field.fill('missing-file');
      await page.getByText('No Matching Files', { exact: true }).waitFor();
      await field.fill('');
      await row(/long\.txt/u).waitFor();
      assert.equal(await field.inputValue(), '');
    }
    await chooseDarkAppearance(page);
    await field.focus();
    await capture(page, 'GB2-QFKJXZ-filter-dark-1440');
  });
});

test('changed-file clipboard preserves spaces and paths for deleted Git entries', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const live = 'source with spaces.txt';
    const deleted = 'removed with spaces.txt';
    const checkout = await realpath(repo);
    const git = (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
        cwd: repo,
        windowsHide: true,
      });
    await writeFile(join(repo, live), 'before\n');
    await writeFile(join(repo, deleted), 'before removal\n');
    git('add', live, deleted);
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'clipboard fixtures');
    await writeFile(join(repo, live), 'after\n');
    await rm(join(repo, deleted));

    await enableTextClipboard(page, url);
    await page.goto(url);
    const button = (name) => page.getByRole('button', { name, exact: true });
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    assert.equal(await button('Copy Relative Path').count(), 0, 'the inline action has been removed');
    for (const name of [live, deleted]) {
      const row = page.getByRole('treeitem', { name: new RegExp(name.replaceAll('.', '\\.')) });
      const menu = page.getByRole('menu', { name: 'File Actions', exact: true }).and(page.locator(':popover-open'));
      if (name === live) {
        await row.click();
        await openFileActions(page);
      } else {
        // GB2-AYPW18: a secondary click acts on the invoked row and selects it, as in Hot Sheet 2.
        await row.click({ button: 'right' });
        await menu.waitFor();
        assert.equal(await row.getAttribute('aria-selected'), 'true');
        await capture(page, 'GB2-AYPW18-row-context-1440');
      }
      await fileCommand(menu, 'Copy Relative Path').click();
      await page.getByRole('status').filter({ hasText: 'Relative path copied.' }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), name);
      await fileCommand(await openFileActions(page), 'Copy Absolute Path').click();
      await page.getByRole('status').filter({ hasText: 'Absolute path copied.' }).waitFor();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(copied.replaceAll('\\', '/'), join(checkout, name).replaceAll('\\', '/'));
    }
    await fileCommand(await openFileActions(page), 'Open in Default Editor').click();
    await page.getByRole('status').filter({ hasText: 'There is no live file at the comparison path.' }).waitFor();
    const liveRow = page.getByRole('treeitem', { name: /source with spaces\.txt/u });
    await liveRow.focus();
    await liveRow.press('Shift+F10');
    const keyboardMenu = page
      .getByRole('menu', { name: 'File Actions', exact: true })
      .and(page.locator(':popover-open'));
    await keyboardMenu.waitFor();
    await fileCommand(keyboardMenu, 'Copy Relative Path').click();
    await page.getByRole('status').filter({ hasText: 'Relative path copied.' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), live);
  });
});

test('definition navigation restores diff and read-only destinations with history', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const git = (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
        cwd: repo,
        windowsHide: true,
      });
    const current = join(repo, 'bundle.ts');
    await writeFile(current, 'export const revision = sharedTarget();\n');
    await writeFile(join(repo, 'shared.ts'), 'export function sharedTarget() { return 1; }\n');
    await writeFile(join(repo, 'changed-target.ts'), 'export function changedTarget() { return 1; }\n');
    git('add', 'bundle.ts', 'shared.ts', 'changed-target.ts');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'definition fixtures');
    await writeFile(
      current,
      'export function localTarget() { return 2; }\nexport const revision = localTarget() + sharedTarget() + changedTarget() + missingTarget();\n',
    );
    await writeFile(join(repo, 'changed-target.ts'), 'export function changedTarget() { return 3; }\n');
    const modifiers = [process.platform === 'darwin' ? 'Meta' : 'Control'];
    const button = (name) => page.getByRole('button', { name, exact: true });
    const heading = (name) => page.getByRole('heading', { name, exact: true });
    const symbol = (side, line, name) =>
      page.locator(`[data-${side}-line="${line}"] [data-token="symbol"]`).getByText(name, { exact: true });
    const target = page.locator('[data-definition-target]');
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
    await symbol('after', 2, 'localTarget').click({ modifiers });
    await target.filter({ hasText: 'function localTarget' }).waitFor();
    assert.equal(await target.getAttribute('data-after-line'), '1');

    await symbol('before', 1, 'sharedTarget').click({ modifiers });
    await heading('shared.ts').waitFor();
    const readOnly = page.getByRole('region', { name: 'Read-Only Source', exact: true });
    await readOnly.waitFor();
    assert.equal(await readOnly.locator('.diff-cell').count(), 1);
    assert.equal(await target.getAttribute('data-before-line'), '1');
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await readOnly.waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `definition-source-${width}`);
    }
    await button('Previous File Visit').click();
    await heading('bundle.ts').waitFor();
    await target.filter({ hasText: 'function localTarget' }).waitFor();
    await button('Next File Visit').click();
    await heading('shared.ts').waitFor();
    await button('Previous File Visit').click();
    await heading('bundle.ts').waitFor();

    await symbol('after', 2, 'missingTarget').click({ modifiers });
    await page.getByRole('status').filter({ hasText: 'No definition found for missingTarget.' }).waitFor();
    await symbol('after', 2, 'changedTarget').click({ modifiers });
    await heading('changed-target.ts').waitFor();
    await page.getByRole('region', { name: 'Text Diff', exact: true }).waitFor();
    await target.filter({ hasText: 'return 3' }).waitFor();
    assert.equal(await target.getAttribute('data-after-line'), '1');
    assert.equal(await button('Next File Visit').isDisabled(), true);
    await capture(page, 'definition-in-diff');
  });
});

test('definition navigation resolves JavaScript and Python on the clicked Git side', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const git = (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
        cwd: repo,
        windowsHide: true,
      });
    await writeFile(join(repo, 'entry.cjs'), 'const revision = sharedValue();\n');
    await writeFile(join(repo, 'shared.ts'), 'export function sharedValue() { return 1; }\n');
    await writeFile(join(repo, 'entry.py'), 'revision = fetch_value()\n');
    await writeFile(join(repo, 'shared.pyi'), 'def fetch_value() -> int: ...\n');
    git('add', 'entry.cjs', 'shared.ts', 'entry.py', 'shared.pyi');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'definition fixtures');
    await writeFile(join(repo, 'entry.cjs'), 'const revision = sharedValue() + 1;\n');
    await writeFile(join(repo, 'entry.py'), 'revision = fetch_value() + 1\n');
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    const modifiers = [process.platform === 'darwin' ? 'Meta' : 'Control'];
    for (const { path, symbol, side, destination } of [
      { path: 'entry.cjs', symbol: 'sharedValue', side: 'after', destination: 'shared.ts' },
      { path: 'entry.py', symbol: 'fetch_value', side: 'before', destination: 'shared.pyi' },
    ]) {
      await page.getByRole('treeitem').filter({ hasText: path }).click();
      await page
        .locator(`[data-${side}-line="1"] [data-token="symbol"]`)
        .getByText(symbol, { exact: true })
        .click({ modifiers });
      await page.getByRole('heading', { name: destination, exact: true }).waitFor();
      assert.equal(await page.locator('[data-definition-target]').getAttribute(`data-${side}-line`), '1');
    }
    for (const [layout, width] of [
      ['wide', 1440],
      ['medium', 940],
      ['narrow', 390],
      ['restored-wide', 1440],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `python-definition-${layout}`);
    }
  });
});

test('AI note source links open tracked Git locations and reject stale revisions', { timeout: 60_000 }, async () => {
  await withWorkbench(
    async (page, url, { repo }, settings) => {
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: repo,
          windowsHide: true,
        });
      await writeFile(join(repo, 'destination.ts'), 'export const destination = 1;\n');
      await writeFile(join(repo, 'linked.ts'), 'export const linked = true;\n');
      git('add', 'destination.ts', 'linked.ts');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'linked sources');
      await writeFile(join(repo, 'bundle.ts'), 'export const LINK_FIXTURE = true;\n');
      await writeFile(join(repo, 'destination.ts'), 'export const destination = 2;\n');
      await mkdir(settings, { recursive: true });
      await writeFile(
        join(settings, 'settings.json'),
        JSON.stringify({
          version: 1,
          appearance: 'system',
          analysis: { provider: 'desktop', model: 'fixture', guidance_topics: [] },
        }),
      );
      const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
      const heading = (name) => page.getByRole('heading', { name, exact: true });
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
      const risk = await completeAnalysis(page, 'risk', () => button('Risk Analysis').click());
      const cited = risk.files.find(({ path }) => path === 'bundle.ts')?.analysis;
      assert.equal(cited?.kind, 'risk');
      assert.equal(cited.observations[0]?.side, 'after');
      const note = button(/AI note.*See/);
      await note.click();
      await button('changed destination').waitFor();
      assert.equal(await button('invalid').count(), 0);
      assert.equal(await button('private file').count(), 0);
      await capture(page, 'ai-source-note');
      await button('changed destination').click();
      await heading('destination.ts').waitFor();
      const target = page.locator('[data-definition-target]');
      await target.filter({ hasText: 'destination = 2' }).waitFor();
      await button('Previous File Visit').click();
      await heading('bundle.ts').waitFor();
      await note.click();
      await button('tracked source').click();
      await heading('linked.ts').waitFor();
      await target.filter({ hasText: 'linked = true' }).waitFor();
      for (const [layout, width] of [
        ['wide', 1440],
        ['medium', 940],
        ['narrow', 390],
        ['restored-wide', 1440],
      ]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `ai-source-link-${layout}`);
      }
      await button('Previous File Visit').click();
      await heading('bundle.ts').waitFor();
      await button('Next File Visit').click();
      await heading('linked.ts').waitFor();
      await button('Previous File Visit').click();
      await heading('bundle.ts').waitFor();
      await writeFile(join(repo, 'linked.ts'), 'export const linked = false;\n');
      await note.click();
      await button('tracked source').click();
      await page.getByRole('alert').filter({ hasText: 'This source link refers to an earlier version.' }).waitFor();
    },
    { provider: true },
  );
});

// GB2-WYTJSX: the empty comparison and the empty Inspector say how to start.
test('GB2-WYTJSX empty states say how to start', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const inspectorHint = 'Select a comment in the diff to read it, or click a line to start one.';
    await page.goto(url);
    await page.getByText('Open a Git repository or compare two files to start.', { exact: true }).waitFor();
    await page.getByText(inspectorHint, { exact: true }).waitFor();
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await page.getByText('Choose a changed file in the list.', { exact: true }).waitFor();
    await page.locator('[data-segment-value="path"][aria-pressed="true"]').waitFor();
    assert.equal(await page.getByText('Open a Git repository or compare two files to start.').count(), 0);
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `empty-states-${width}`);
    }
    await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
    await page.locator('.text-diff').waitFor();
    assert.equal(await page.getByText('Choose a changed file in the list.').count(), 0);
    assert.equal(await page.getByText(inspectorHint, { exact: true }).count(), 1, 'no thread is open yet');
  });
});

test('GB2-Z07HBE Change sits beside the branch and opens source options', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const rail = page.locator('[data-workbench-rail="left"]');
    const context = rail.locator('.source-context');
    const change = context.getByRole('button', { name: 'Change', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Comparison Source' });
    const path = dialog.getByRole('textbox', { name: 'Repository Path', exact: true });
    const title = page.getByRole('heading', { name: 'bundle.ts', exact: true });
    await page.goto(url);
    await path.fill(repo);
    await button('Open Comparison').click();
    await rail.getByRole('treeitem', { name: /bundle\.ts/u }).click();
    await title.waitFor();

    async function assertBranchRow(identity) {
      await context.getByText(identity, { exact: true }).waitFor();
      await change.hover();
      const geometry = await change.evaluate((action, identity) => {
        const row = action.parentElement;
        const branch = Array.from(row.children).find((element) => element.textContent?.trim() === identity);
        const range = document.createRange();
        range.selectNodeContents(branch);
        const branchBox = branch.getBoundingClientRect();
        return {
          row: row.getBoundingClientRect().toJSON(),
          branch: range.getBoundingClientRect().toJSON(),
          branchBox: branchBox.toJSON(),
          action: action.getBoundingClientRect().toJSON(),
          hasIcon: action.querySelector('[data-lucide="arrow-left-right"]') !== null,
        };
      }, identity);
      const measured = JSON.stringify(geometry);
      assert(geometry.hasIcon, measured);
      assert(geometry.branch.width > 0 && geometry.branchBox.right <= geometry.action.left, measured);
      assert(geometry.action.top < geometry.branch.bottom && geometry.action.bottom > geometry.branch.top, measured);
      assert(geometry.action.right <= geometry.row.right + 1, measured);
      assert(geometry.row.height <= 72, `the branch row stays within two text lines: ${measured}`);
    }
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 390) {
        await rail.and(page.locator('[aria-hidden="true"]')).waitFor({ state: 'attached' });
        await button('Show Files').first().click();
      }
      await assertBranchRow('review');
      assert.equal(await change.getAttribute('aria-haspopup'), 'dialog');
      await change.click();
      await path.waitFor();
      assert.equal(await path.inputValue(), repo);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await path.waitFor({ state: 'hidden' });
      await title.waitFor();
      await page.mouse.move(width - 2, 10);
      await capture(page, `GB2-Z07HBE-change-${index}-${width}`);
    }

    const longBranch = 'feature/verify-source-navigation-across-long-running-release-branches';
    execFileSync('git', ['branch', '-m', longBranch], { cwd: repo, windowsHide: true });
    await change.click();
    await button('Open Comparison').click();
    await page.locator('.source-dialog:modal').waitFor({ state: 'detached' });
    await page.getByRole('separator', { name: /Changed Files/u }).press('Home');
    assert.equal(await page.getByRole('separator', { name: /Changed Files/u }).getAttribute('aria-valuenow'), '180');
    await assertBranchRow(longBranch);
    assert.equal(await context.locator('p').filter({ hasText: longBranch }).getAttribute('title'), longBranch);
    await page.mouse.move(1438, 10);
    await capture(page, 'GB2-Z07HBE-change-long-1440');
  });
});

test(
  'GB2-J2XKG7 Change opens a modal over the selected diff and supports both source kinds',
  {
    timeout: 60_000,
  },
  async () => {
    await withWorkbench(async (page, url, paths) => {
      const button = (name) => page.getByRole('button', { name, exact: true });
      const rail = page.locator('[data-workbench-rail="left"]');
      const dialog = page.getByRole('dialog', { name: 'Comparison Source' });
      const choose = button('Choose Comparison');
      const change = rail.getByRole('button', { name: 'Change', exact: true });
      const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
      const submit = dialog.getByRole('button', { name: 'Open Comparison', exact: true });
      const repository = dialog.getByRole('textbox', { name: 'Repository Path', exact: true });
      const beforePath = dialog.getByRole('textbox', { name: 'Before Path', exact: true });
      const afterPath = dialog.getByRole('textbox', { name: 'After Path', exact: true });
      const comparison = page.locator('.text-diff');
      const comparedLines = () => comparison.locator('.diff-cell code').allTextContents();
      const selectKind = async (name) => {
        await dialog
          .getByRole('group', { name: 'Compare', exact: true })
          .getByRole('button', { name, exact: true })
          .click();
      };
      const settingsLocation = new URL(url);
      settingsLocation.searchParams.set('settings', '');
      const startup = page.waitForResponse((response) => response.url().endsWith('/api/v1/difftool'));
      await page.goto(settingsLocation.href);
      await (await startup).finished();
      const settings = page.locator('.settings-view');
      await settings.getByRole('heading', { name: 'General', exact: true }).waitFor();
      assert.equal(await page.locator('.source-dialog:modal').count(), 0);
      await closeSettings(settings);
      await choose.waitFor();

      await page.goto(url);
      await dialog.waitFor();
      await cancel.click();
      await dialog.waitFor({ state: 'hidden' });
      await choose.click();
      await repository.fill(paths.repo);
      await repository.press('Enter');
      await dialog.waitFor({ state: 'hidden' });
      await rail.getByRole('treeitem', { name: /bundle\.ts/u }).click();
      await comparison.waitFor();
      const initial = await comparedLines();
      assert.deepEqual(initial, ['export const revision = 1;', 'export const revision = 2;']);

      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        if (width === 390) {
          await rail.and(page.locator('[aria-hidden="true"]')).waitFor({ state: 'attached' });
          await button('Show Files').first().click();
        }
        await change.click();
        await dialog.waitFor();
        assert.equal(await rail.locator('form[data-review-source-form]').count(), 0);
        assert(
          await dialog.evaluate((element) => element.matches(':modal') && element.contains(document.activeElement)),
        );
        await page.keyboard.press('Control+f');
        assert.equal(await page.locator('[data-action="glassbox-diff-find:next"]').count(), 0);
        assert.equal(await repository.inputValue(), paths.repo);
        assert.deepEqual(await comparedLines(), initial);
        assert.equal(await comparison.isVisible(), true);
        const bounds = await dialog.boundingBox();
        assert(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 900);
        await submit.click({ trial: true });
        await page.mouse.move(width - 2, 10);
        await capture(page, `GB2-J2XKG7-source-git-${index}-${width}`);
        if (width === 390) {
          await selectKind('Files or Folders');
          await beforePath.fill(paths.before);
          await afterPath.fill(paths.after);
          await page.mouse.move(width - 2, 10);
          await capture(page, 'GB2-J2XKG7-source-files-390');
          await page.emulateMedia({ colorScheme: 'dark' });
          await capture(page, 'GB2-J2XKG7-source-files-dark-390');
          await page.emulateMedia({ colorScheme: 'light' });
          await selectKind('Git Repository');
          assert.equal(await repository.inputValue(), paths.repo);
          await page.keyboard.press('Escape');
        } else {
          await cancel.click();
        }
        await dialog.waitFor({ state: 'hidden' });
        assert.deepEqual(await comparedLines(), initial);
        await change.evaluate((element) => {
          if (element !== document.activeElement) throw new Error('The comparison source opener lost focus');
        });
      }

      await change.click();
      await selectKind('Files or Folders');
      assert.equal(await beforePath.inputValue(), paths.before);
      assert.equal(await afterPath.inputValue(), paths.after);
      const arrived = Promise.withResolvers();
      const release = Promise.withResolvers();
      await page.route('**/api/v1/review/files', async (route) => {
        arrived.resolve();
        await release.promise;
        await route.continue();
      });
      try {
        await submit.click();
        await arrived.promise;
        assert(await submit.isDisabled());
        await page.keyboard.press('Escape');
        assert(await dialog.evaluate((element) => element.matches(':modal')));
        assert(await cancel.isDisabled());
      } finally {
        release.resolve();
      }
      await dialog.waitFor({ state: 'hidden' });
      await page.getByText('Direct comparison', { exact: true }).waitFor();
    });
  },
);

test(
  'GB2-EF1RN3 both Compare labels fit and switch live fields at a 320px viewport',
  {
    timeout: 60_000,
  },
  async () => {
    await withWorkbench(async (page, url, { repo, before }) => {
      const address = new URL(url);
      address.search = new URLSearchParams({ open: 'unstaged', directory: repo }).toString();
      const rail = page.locator('[data-workbench-rail="left"]');
      const change = rail.getByRole('button', { name: 'Change', exact: true });
      const dialog = page.getByRole('dialog', { name: 'Comparison Source' });
      const compare = dialog.getByRole('group', { name: 'Compare', exact: true });
      const git = compare.getByRole('button', { name: 'Git Repository', exact: true });
      const files = compare.getByRole('button', { name: 'Files or Folders', exact: true });
      const repository = dialog.getByRole('textbox', { name: 'Repository Path', exact: true });
      const beforePath = dialog.getByRole('textbox', { name: 'Before Path', exact: true });
      await page.goto(address.href);

      for (const [index, width] of [1440, 940, 390, 320, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        if (width === 390) {
          await rail.and(page.locator('[aria-hidden="true"]')).waitFor({ state: 'attached' });
          await page.getByRole('button', { name: 'Show Files', exact: true }).first().click();
        }
        await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
        await change.click();
        await files.click({ trial: true });
        // The modal can still be opening after the button becomes clickable. Measure at its layout scale.
        await page.waitForFunction(() => {
          const modal = document.querySelector('dialog:modal');
          const group = modal?.querySelector('[role="group"][aria-label="Compare"]');
          return (
            group instanceof HTMLElement &&
            group.offsetWidth > 0 &&
            Math.abs(group.getBoundingClientRect().width - group.offsetWidth) <= 0.5 &&
            modal.getAnimations().every((animation) => animation.playState !== 'running')
          );
        });
        const geometry = await compare.evaluate((group) => ({
          width: group.clientWidth,
          scroll: group.scrollWidth,
          choices: [...group.querySelectorAll('button')].map((button) => {
            const shape = button.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(button);
            const text = range.getBoundingClientRect();
            const hit = document.elementFromPoint(shape.x + shape.width / 2, shape.y + shape.height / 2);
            return { shape: shape.toJSON(), text: text.toJSON(), hits: button.contains(hit), tab: button.tabIndex };
          }),
        }));
        const measured = JSON.stringify(geometry);
        assert.equal(geometry.scroll, geometry.width, measured);
        assert.equal(geometry.choices.length, 2, measured);
        const [left, right] = geometry.choices;
        assert(Math.abs(left.shape.width - right.shape.width) <= 1 && left.shape.right <= right.shape.left, measured);
        for (const { shape, text, hits, tab } of geometry.choices) {
          assert(hits && tab === 0 && shape.height >= 40 && text.width > 0, measured);
          assert(text.left >= shape.left + 4 && text.right <= shape.right - 4, measured);
        }

        assert.equal(await git.getAttribute('aria-pressed'), 'true');
        assert.equal(await repository.inputValue(), repo);
        await page.mouse.move(width - 2, 10);
        await capture(page, `GB2-EF1RN3-compare-git-${index}-${width}`);
        await files.press('Space');
        await beforePath.waitFor();
        assert.equal(await files.getAttribute('aria-pressed'), 'true');
        await repository.waitFor({ state: 'hidden' });
        if (index === 0) await beforePath.fill(before);
        assert.equal(await beforePath.inputValue(), before);
        if (width <= 390) await capture(page, `GB2-EF1RN3-compare-files-${width}`);
        await git.press('Enter');
        await repository.waitFor();
        assert.equal(await git.getAttribute('aria-pressed'), 'true');
        assert.equal(await repository.inputValue(), repo);
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
      }
    });
  },
);

test(
  'GB2-Y0TYF5 GB2-1ARCKX the branch and description sit close together on the sidebar text guide',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const rail = page.locator('[data-workbench-rail="left"]');
      const context = rail.locator('.source-context');
      const change = context.getByRole('button', { name: 'Change', exact: true });
      const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
      const address = new URL(url);
      address.search = new URLSearchParams({ open: 'unstaged', directory: repo }).toString();
      await page.goto(address.href);

      async function assertTextGuide(description, wraps = false) {
        await context.getByText(description, { exact: true }).waitFor();
        await change.hover();
        const facts = await context.evaluate((element) => {
          const [branch, description] = element.querySelectorAll('p');
          const filter = element.closest('[data-workbench-rail="left"]').querySelector('input[name=review-filter]');
          const range = document.createRange();
          range.selectNodeContents(branch);
          const branchText = range.getBoundingClientRect();
          range.selectNodeContents(description);
          const descriptionLines = [...range.getClientRects()];
          const style = getComputedStyle(filter);
          const filterStart =
            filter.getBoundingClientRect().left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
          return {
            branchStart: branchText.left,
            descriptionStarts: descriptionLines.map((line) => line.left),
            gap: descriptionLines[0].top - branchText.bottom,
            filterStart,
          };
        });
        const measured = JSON.stringify(facts);
        assert(facts.gap >= 0 && facts.gap <= 16, `a compact, readable gap: ${measured}`);
        assert(Math.abs(facts.branchStart - facts.filterStart) <= 1, `branch text guide: ${measured}`);
        assert(facts.descriptionStarts.length >= (wraps ? 2 : 1), `description line count: ${measured}`);
        assert(
          facts.descriptionStarts.every((start) => Math.abs(start - facts.filterStart) <= 1),
          `all comparison description lines share the text guide: ${measured}`,
        );
      }

      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        if (width === 390) {
          await rail.and(page.locator('[aria-hidden="true"]')).waitFor({ state: 'attached' });
          await page.getByRole('button', { name: 'Show Files', exact: true }).first().click();
        }
        await assertTextGuide('Unstaged changes');
        await page.mouse.move(width - 2, 10);
        await capture(page, `GB2-Y0TYF5-GB2-1ARCKX-unstaged-${index}-${width}`);
      }

      const before = git('rev-parse', 'HEAD');
      git('add', 'bundle.ts');
      git(
        '-c',
        'commit.gpgsign=false',
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '-qm',
        'second',
      );
      const after = git('rev-parse', 'HEAD');
      address.search = new URLSearchParams({ open: 'range', directory: repo, before, after }).toString();
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.goto(address.href);
      await page.getByRole('separator', { name: /Changed Files/u }).press('Home');
      await assertTextGuide(`${before} → ${after}`, true);
      await page.mouse.move(1438, 10);
      await capture(page, 'GB2-Y0TYF5-GB2-1ARCKX-wrapped-dark-1440');
    });
  },
);

// GB2-1VSZDE: a settled autosave shows Saved for a moment without moving anything.
test('GB2-1VSZDE the Inspector confirms a settled autosave', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const inspector = page.getByRole('region', { name: 'Discussion' });
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
    await commentLine(page, 1).click();
    await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('First note.');
    await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
    const status = inspector.getByRole('status').filter({ hasText: /Saves automatically|Saving…|Saved/u });
    await inspector.getByText('Saves automatically', { exact: true }).waitFor();
    const remove = button('Remove');
    const before = await remove.boundingBox();

    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'apply',
    );
    await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Edited note.');
    assert.equal(await inspector.getByText('Saved', { exact: true }).count(), 0, 'an unsaved edit is not Saved');
    assert((await saved).ok());
    await inspector.getByText('Saved', { exact: true }).waitFor();
    assert.equal(await status.count(), 1, 'one status line, announced as a status');
    const during = await remove.boundingBox();
    assert.deepEqual(during, before, 'the Remove button does not move when the text changes');
    await capture(page, 'autosave-saved-1440');
    // It returns to the resting text by itself.
    await inspector.getByText('Saves automatically', { exact: true }).waitFor();
    for (const width of [940, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await inspector.getByText('Saves automatically', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `autosave-resting-${width}`);
    }
  });
});

test('GB2-FN6VPH keeps comparison controls in place during delayed file switches', { timeout: 90_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const toolbar = page.locator('header[aria-label="Comparison"]');
    const button = (name) => toolbar.getByRole('button', { name, exact: true });
    const row = (name) => page.getByRole('treeitem', { name: new RegExp(name, 'u') });
    const loading = page.getByText('Loading Comparison', { exact: true });
    const waits = new Map();
    await page.route('**/api/v1/review/file', async (route) => {
      const gate = waits.get(route.request().postDataJSON().path);
      if (gate === undefined) return route.continue();
      const response = await route.fetch();
      gate.arrived.resolve();
      await gate.release.promise;
      if (gate.superseded) {
        await route.abort().catch(() => {});
      } else {
        await route.fulfill({ response });
      }
    });
    const hold = (name) => {
      const gate = { arrived: Promise.withResolvers(), release: Promise.withResolvers(), superseded: false };
      waits.set(name, gate);
      return gate;
    };
    const controls = ['Symbol Outline', 'Side by Side', 'Inline', 'Wrap', 'Risk Analysis', 'Code Guidance'];
    await page.setViewportSize({ width: 2048, height: 1128 });
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await row('bundle\\.ts').click();
    await page.locator('.text-diff').waitFor();
    await button('Find in Diff').waitFor();
    const outline = await button('Symbol Outline').elementHandle();
    const layout = await button('Side by Side').elementHandle();
    const left = await outline.boundingBox();
    const right = await layout.boundingBox();
    await capture(page, 'GB2-FN6VPH-ready-2048');

    const text = hold('long.txt');
    await row('long\\.txt').click();
    await text.arrived.promise;
    try {
      await loading.waitFor();
      await toolbar.getByRole('heading', { name: 'long.txt', exact: true }).waitFor();
      assert.deepEqual(await button('Symbol Outline').boundingBox(), left);
      assert.deepEqual(await button('Side by Side').boundingBox(), right);
      assert(await button('Side by Side').evaluate((control, previous) => control === previous, layout));
      for (const width of [2048, 940, 390, 1440]) {
        await page.setViewportSize({ width, height: width === 2048 ? 1128 : 900 });
        if (width === 390) {
          await button('More Tools').click();
          const menu = page.getByRole('menu', { name: 'More Tools', exact: true }).and(page.locator(':popover-open'));
          for (const name of [...controls, 'Find in Diff']) {
            const role = ['Side by Side', 'Inline', 'Wrap', 'Risk Analysis', 'Code Guidance'].includes(name)
              ? 'menuitemcheckbox'
              : 'menuitem';
            assert(await menu.getByRole(role, { name, exact: true }).isDisabled(), name);
          }
          assert(await menu.getByRole('menuitem', { name: 'Settings', exact: true }).isEnabled());
          await capture(page, 'GB2-FN6VPH-loading-more-tools-390');
          await page.keyboard.press('Escape');
          await menu.waitFor({ state: 'hidden' });
        } else {
          for (const name of [...controls, 'Find in Diff']) {
            await button(name).waitFor();
            assert(await button(name).isDisabled(), name);
          }
          assert(await button('Settings').isEnabled());
        }
        assert(await button('Previous File Visit').isEnabled());
        await page.keyboard.press('Control+f');
        assert.equal(await toolbar.getByRole('searchbox', { name: 'Find in Diff' }).count(), 0);
        await capture(page, `GB2-FN6VPH-loading-text-${width}`);
      }

      // An intervening selection keeps the same retained controls until the image is ready.
      const image = hold('mark.svg');
      await row('mark\\.svg').click();
      await image.arrived.promise;
      try {
        assert(await button('Side by Side').isDisabled());
      } finally {
        image.release.resolve();
      }
      await toolbar.getByRole('group', { name: 'Image Comparison', exact: true }).waitFor();
      assert(await button('Add Region Comment').isEnabled());
      text.superseded = true;
    } finally {
      text.release.resolve();
    }

    const back = hold('bundle.ts');
    await row('bundle\\.ts').click();
    await back.arrived.promise;
    try {
      await loading.waitFor();
      assert(await button('Add Region Comment').isDisabled());
      assert(await button('Zoom In').isDisabled());
      assert(await button('Settings').isEnabled());
      await capture(page, 'GB2-FN6VPH-loading-image-controls-1440');
    } finally {
      back.release.resolve();
    }
    await page.locator('.text-diff').waitFor();
    assert(await button('Symbol Outline').isEnabled());
    await button('Inline').click();
    await page.locator('.text-diff[data-layout="inline"]').waitFor();
    await page.keyboard.press('Control+f');
    const find = toolbar.getByRole('searchbox', { name: 'Find in Diff' });
    await find.fill('revision');
    const editor = await find.elementHandle();
    const nextFile = hold('long.txt');
    await row('long\\.txt').click();
    await nextFile.arrived.promise;
    try {
      await loading.waitFor();
      assert(await find.isDisabled());
      assert.equal(await find.getAttribute('contenteditable'), 'false');
      assert.equal(await find.innerText(), 'revision');
      assert(await button('Previous Match').isDisabled());
      assert(await button('Next Match').isDisabled());
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        await find.waitFor();
        assert(await find.isDisabled());
        assert(
          await find.evaluate((element, retained) => element === retained, editor),
          'Search editor survives loading',
        );
        await capture(page, `GB2-X2CTPT-loading-open-find-${index}-${width}`);
      }
    } finally {
      nextFile.release.resolve();
    }
    await page.locator('.text-diff').waitFor();
    assert(await find.isEditable());
    assert.equal(await find.innerText(), 'revision');
    assert(
      await find.evaluate((element, retained) => element === retained, editor),
      'Search editor survives readiness',
    );
    await editor.dispose();
    await find.fill('new');
    await page.locator('.text-diff mark[data-find]').first().waitFor();
  });
});

// GB2-8T670B: narrow widths keep one toolbar row, put the secondary tools in More Tools and start inline.
test('GB2-8T670B narrow widths collapse the secondary tools and default to inline', { timeout: 90_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const diff = page.locator('.text-diff');
    const toolbar = page.locator('header[aria-label="Comparison"]');
    const tools = toolbar.getByRole('button', { name: 'More Tools', exact: true });
    const entry = (name) => page.locator('[role^="menuitem"]').filter({ hasText: new RegExp(`^${name}$`, 'u') });
    const layout = () => diff.getAttribute('data-layout');
    const visibleControls = () =>
      toolbar.evaluate((element) =>
        [...element.querySelectorAll('button')]
          .filter((control) => control.getBoundingClientRect().width > 1)
          .map((control) => ({
            name: control.getAttribute('aria-label') ?? control.textContent.trim(),
            top: Math.round(control.getBoundingClientRect().top),
            right: Math.round(control.getBoundingClientRect().right),
          })),
      );
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
    await diff.waitFor();
    // Wide, the whole toolbar is on one row and the menu is not there.
    await button('Side by Side').waitFor();
    assert.equal(await tools.isVisible(), false);
    let controls = await visibleControls();
    assert.equal(
      new Set(controls.map(({ top }) => top)).size,
      1,
      `one toolbar row at 1440: ${JSON.stringify(controls)}`,
    );
    await capture(page, 'narrow-toolbar-wide-1440');
    await page.setViewportSize({ width: 390, height: 900 });

    // Narrow and undecided: inline, with the secondary tools behind one menu on one row inside the screen.
    await page.waitForFunction(() => document.querySelector('.text-diff')?.getAttribute('data-layout') === 'inline');
    await tools.waitFor();
    for (const name of ['Find in Diff', 'Side by Side', 'Wrap', 'Risk Analysis', 'Code Guidance', 'Symbol Outline']) {
      assert.equal(
        await toolbar.getByRole('button', { name, exact: true }).isVisible(),
        false,
        `${name} is in the menu`,
      );
    }
    controls = await visibleControls();
    assert.equal(new Set(controls.map(({ top }) => top)).size, 1, `one toolbar row: ${JSON.stringify(controls)}`);
    assert(
      controls.every(({ right }) => right <= 390),
      `nothing is clipped: ${JSON.stringify(controls)}`,
    );
    await capture(page, 'narrow-toolbar-390');

    // Each menu entry works the control it stands for.
    const entries = page.locator('[role^="menuitem"]');
    const choose = async (name, checkable = false) => {
      await tools.click();
      await entry(name).click();
      // A checkable entry leaves the menu open, as a menu of toggles does; the others close it.
      if (checkable) await page.keyboard.press('Escape');
      await entries.first().waitFor({ state: 'hidden' });
    };
    await choose('Wrap', true);
    assert.equal(await diff.getAttribute('data-wrap'), 'false');
    await tools.click();
    assert.equal(await entry('Wrap').getAttribute('aria-checked'), 'false');
    await capture(page, 'narrow-tools-menu-390');
    await page.keyboard.press('Escape');
    await entries.first().waitFor({ state: 'hidden' });
    // Choosing it again turns wrapping back on; the unwrapped split diff would scroll the page sideways.
    await choose('Wrap', true);
    assert.equal(await diff.getAttribute('data-wrap'), 'true');
    await choose('Side by Side', true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.equal(await layout(), 'split');
    await choose('Symbol Outline');
    await page.getByRole('dialog', { name: 'Symbol Outline' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Symbol Outline' }).waitFor({ state: 'hidden' });
    // Find stays reachable: the menu opens its field, which then stays on screen to type in.
    await tools.click();
    await entry('Find in Diff').click();
    const field = page.locator('[data-search-field-editor]').first();
    await field.waitFor();
    if (await entries.first().isVisible()) await page.keyboard.press('Escape');
    await entries.first().waitFor({ state: 'hidden' });
    await field.fill('export');
    await page.locator('mark[data-find]').first().waitFor();
    await capture(page, 'narrow-find-390');
    await field.fill('');

    // Wide again: every tool is back in the toolbar, the menu is gone, and the person's choice of split stands.
    await page.setViewportSize({ width: 1440, height: 900 });
    await button('Side by Side').waitFor();
    assert.equal(await tools.isVisible(), false);
    for (const name of ['Inline', 'Wrap', 'Risk Analysis', 'Code Guidance', 'Symbol Outline']) {
      assert(await button(name).isVisible(), name);
    }
    await capture(page, 'narrow-toolbar-restored-1440');
  });
});

// GB2-8T670B: with no explicit choice the layout follows the width both ways.
test('GB2-8T670B an undecided layout follows the width and an explicit choice stays', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const diff = page.locator('.text-diff');
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
    await diff.waitFor();
    assert.equal(await diff.getAttribute('data-layout'), 'split');
    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForFunction(() => document.querySelector('.text-diff')?.getAttribute('data-layout') === 'inline');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(() => document.querySelector('.text-diff')?.getAttribute('data-layout') === 'split');
    await button('Inline').click();
    await page.setViewportSize({ width: 390, height: 900 });
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(await diff.getAttribute('data-layout'), 'inline', 'an explicit choice is not overridden by the width');
    await button('Side by Side').click();
    await page.setViewportSize({ width: 390, height: 900 });
    assert.equal(await diff.getAttribute('data-layout'), 'split', 'an explicit split stays split when narrow');
  });
});

// GB2-8T670B: the image comparison's view modes are not clipped at the right edge of a narrow screen.
test('GB2-8T670B the image view modes fit a narrow toolbar', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const button = (name) => page.getByRole('button', { name, exact: true });
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    await page.getByRole('treeitem', { name: /mark\.svg/ }).click();
    await page.locator('img[data-media-side="after"]').first().waitFor();
    for (const width of [1440, 940, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await button('Side by Side').waitFor();
      const edges = await page.locator('header[aria-label="Comparison"]').evaluate((toolbar) =>
        [...toolbar.querySelectorAll('button')]
          .filter((control) => control.getBoundingClientRect().width > 1)
          .map((control) => ({
            name: control.getAttribute('aria-label') ?? control.textContent.trim(),
            left: Math.round(control.getBoundingClientRect().left),
            right: Math.round(control.getBoundingClientRect().right),
          })),
      );
      assert(edges.length >= 8, `the modes are present at ${width}: ${JSON.stringify(edges)}`);
      assert(
        edges.every(({ left, right }) => left >= 0 && right <= width),
        `no mode is clipped at ${width}: ${JSON.stringify(edges)}`,
      );
      await capture(page, `image-modes-${width}`);
    }
  });
});

test(
  'GB2-EAARSN GB2-C36Q8A filenames, badges, and actions fit the Changed Files rail',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(
      async (page, url, { repo }, settings) => {
        const longName = 'review-adapter-configuration.ts';
        await writeFile(join(repo, longName), 'export const sample = true;\n');
        await mkdir(settings, { recursive: true });
        await writeFile(
          join(settings, 'settings.json'),
          JSON.stringify({
            version: 1,
            appearance: 'system',
            analysis: { provider: 'desktop', model: 'fixture', guidance_topics: [] },
          }),
        );

        const panel = page.getByRole('tree', { name: 'Changed Files', exact: true });
        const row = (name) => panel.getByRole('treeitem').filter({ hasText: name });
        const button = (name) => page.getByRole('button', { name, exact: true });
        const rail = page.getByRole('separator', { name: /Changed Files/u });
        const bundleDiff = page.locator('.text-diff').getByText('export const revision = 2;', { exact: true });
        async function assertRow(name, badges, prefixLength = name.length) {
          const file = row(name);
          for (const badge of badges) await file.getByRole('img', { name: badge, exact: true }).waitFor();
          const geometry = await file.evaluate(
            (item, { badges, prefixLength }) => {
              const label = item.querySelector('.kui-list-item__primary-label');
              const filename = label.querySelector('span');
              const prefix = document.createRange();
              prefix.setStart(filename.firstChild, 0);
              prefix.setEnd(filename.firstChild, prefixLength);
              const labelRight = label.getBoundingClientRect().right;
              const description = item.querySelector('.kui-list-item__description').getBoundingClientRect();
              const badgeNodes = [...item.querySelectorAll('[role="img"]')];
              return {
                fullPath: filename.title,
                prefixFits: prefix.getBoundingClientRect().right <= labelRight,
                badgesFit: badges.every((name) => {
                  const badge = badgeNodes.find((node) => node.getAttribute('aria-label') === name);
                  const { left, right, top, bottom } = badge.getBoundingClientRect();
                  return (
                    left >= description.left &&
                    right <= description.right + 1 &&
                    top >= description.top &&
                    bottom <= description.bottom + 1
                  );
                }),
              };
            },
            { badges, prefixLength },
          );
          assert.deepEqual(geometry, { fullPath: name, prefixFits: true, badgesFit: true });
        }

        await page.goto(url);
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
        await button('Open Comparison').click();
        const risk = await completeAnalysis(page, 'risk', () => button('Risk').click());
        for (const path of ['bundle.ts', longName]) {
          const analysis = risk.files.find((file) => file.path === path)?.analysis;
          assert.equal(analysis?.kind, 'risk', `The provider scored ${path}`);
          assert.equal(analysis.aggregate, 0.6, `The fixture reported medium risk for ${path}`);
        }
        await panel.getByText('Highest Risk First', { exact: true }).waitFor();
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        assert.equal(await rail.getAttribute('aria-valuenow'), '236');
        await assertRow('bundle.ts', ['Medium Risk', 'Modified']);
        await assertRow(longName, ['Medium Risk', 'Added'], 12);
        await row('bundle.ts').click();
        await bundleDiff.waitFor();
        async function assertFileMenu(width, state, markLabel) {
          const menu = await openFileActions(page);
          const names = [
            markLabel,
            'Copy Relative Path',
            'Copy Absolute Path',
            'Reveal in File Manager',
            'Open in Default Editor',
          ];
          for (const name of names) {
            const item = fileCommand(menu, name);
            await item.waitFor();
            const reachable = await item.evaluate((control) => {
              const { left, right, width, top, bottom, height } = control.getBoundingClientRect();
              const hit = document.elementFromPoint(left + width / 2, top + height / 2);
              return (
                left >= 0 &&
                right <= window.innerWidth &&
                top >= 0 &&
                bottom <= window.innerHeight &&
                control.contains(hit)
              );
            });
            assert(reachable, name);
          }
          assert.equal(await menu.getByRole('menuitemcheckbox').count(), 0);
          const mark = fileCommand(menu, markLabel);
          const icon = markLabel === 'Mark Reviewed' ? 'eye' : 'eye-off';
          assert.equal(await mark.locator(`[data-lucide="${icon}"]`).count(), 1);
          await capture(page, `GB2-TDFRCB-file-menu-${state}-${width}`);
          await mark.focus();
          await page.keyboard.press('ArrowDown');
          assert(await fileCommand(menu, 'Copy Relative Path').evaluate((item) => item === document.activeElement));
          await capture(page, `GB2-AYPW18-file-menu-${state}-${width}`);
          await page.keyboard.press('Escape');
          await menu.waitFor({ state: 'hidden' });
          assert(await button('File Actions').evaluate((control) => control === document.activeElement));
        }
        const projectTitle = page.getByRole('heading', { name: 'Fieldnotes', exact: true });
        assert(
          await projectTitle.evaluate((heading) => {
            const label = heading.firstElementChild;
            return label instanceof HTMLElement && label.clientWidth > 0 && label.scrollWidth <= label.clientWidth;
          }),
          'the default Changed Files rail fits the project heading with both toolbar controls',
        );
        await assertFileMenu(1440, 'default-rail', 'Mark Reviewed');
        await capture(page, 'GB2-EAARSN-risk-1440-default');

        await rail.press('Home');
        assert.equal(await rail.getAttribute('aria-valuenow'), '180');
        await fileCommand(await openFileActions(page), 'Mark Reviewed').click();
        await assertRow('bundle.ts', ['Medium Risk', 'Reviewed', 'Modified']);
        await assertFileMenu(1440, 'minimum-rail', 'Mark as Unreviewed');
        await assertRow(longName, ['Medium Risk', 'Added'], 10);
        await bundleDiff.waitFor();
        await capture(page, 'GB2-EAARSN-risk-1440-compact');
        if (browserType === chromium) {
          await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url });
          const menu = await openFileActions(page);
          await fileCommand(menu, 'Mark as Unreviewed').waitFor();
          await fileCommand(menu, 'Copy Relative Path').click();
          await page.getByRole('status').filter({ hasText: 'Relative path copied.' }).waitFor();
          assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'bundle.ts');
        }
        await row(longName).click();
        await page.getByRole('heading', { name: longName, exact: true }).waitFor();

        await button('Narrative').click();
        await panel.getByText('Review in This Order', { exact: true }).waitFor();
        await row('bundle.ts').click();
        await page.getByRole('heading', { name: 'bundle.ts', exact: true }).waitFor();
        for (const [width, state] of [
          [1440, 'compact'],
          [940, 'compact'],
          [390, 'compact'],
          [1440, 'restored'],
        ]) {
          await page.setViewportSize({ width, height: 900 });
          if (width === 390) await button('Show Files').click();
          await assertRow('bundle.ts', ['Step 1', 'Reviewed', 'Modified']);
          await bundleDiff.waitFor();
          await assertFileMenu(width, state, 'Mark as Unreviewed');
          if (width === 390) {
            await row('bundle.ts').click({ button: 'right' });
            const menu = page
              .getByRole('menu', { name: 'File Actions', exact: true })
              .and(page.locator(':popover-open'));
            await menu.waitFor();
            await fileCommand(menu, 'Mark as Unreviewed').waitFor();
            assert.equal(await menu.getByRole('menuitemcheckbox').count(), 0);
            await capture(page, 'GB2-TDFRCB-row-context-390');
            await capture(page, 'GB2-AYPW18-row-context-390');
            await page.keyboard.press('Escape');
            await menu.waitFor({ state: 'hidden' });
            assert(await panel.isVisible());
          }
          await capture(page, `GB2-EAARSN-narrative-${width}-${state}`);
        }
        await chooseDarkAppearance(page);
        await assertRow('bundle.ts', ['Step 1', 'Reviewed', 'Modified']);
        await assertFileMenu(1440, 'dark', 'Mark as Unreviewed');
        await capture(page, 'GB2-EAARSN-narrative-1440-dark');
      },
      { provider: true },
    );
  },
);

test('GB2-N9HQJT the built Workbench keeps changed files selectable in every order', { timeout: 30_000 }, async () => {
  await withWorkbench(
    async (page, url, { repo }, settings) => {
      await mkdir(settings, { recursive: true });
      await writeFile(
        join(settings, 'settings.json'),
        JSON.stringify({
          version: 1,
          appearance: 'system',
          analysis: { provider: 'desktop', model: 'fixture', guidance_topics: [] },
        }),
      );
      const button = (name) => page.getByRole('button', { name, exact: true });
      const fileTree = page.getByRole('tree', { name: 'Changed Files', exact: true });
      const rows = fileTree.getByRole('treeitem');
      const fileRows = fileTree.locator('[role="treeitem"][data-item-id^="file:"]');
      const segments = page.getByRole('group', { name: 'Order Files', exact: true }).getByRole('button');
      const labels = () => rows.evaluateAll((items) => items.map((item) => item.textContent?.trim() ?? ''));
      const files = ['bundle.ts', 'flow.dot', 'long.txt', 'mark.svg'];
      const assertRoster = async () => {
        assert.equal(await fileRows.count(), files.length);
        for (const name of files) assert.equal(await fileRows.filter({ hasText: name }).count(), 1, name);
      };
      const select = async (name) => {
        await fileRows.filter({ hasText: name }).click();
        await page.getByRole('heading', { name, exact: true }).waitFor();
      };
      // GB2-AYPW18: the selected highlight fits the file tree after moving its actions to the toolbar.
      async function assertFileHighlight(name) {
        const selection = fileTree.getByRole('treeitem', { selected: true }).filter({ hasText: name });
        await selection.waitFor();
        const { row, tree } = await selection.evaluate((item) => ({
          row: item.getBoundingClientRect().toJSON(),
          tree: item.closest('[role="tree"]').getBoundingClientRect().toJSON(),
        }));
        assert(row.width > 0 && tree.width > 0);
        assert(row.left >= tree.left && row.right <= tree.right);
        const other = fileRows.filter({ hasNotText: name }).first();
        const selectedTint = await selection.evaluate((item) => getComputedStyle(item).backgroundColor);
        const idleTint = await other.evaluate((item) => getComputedStyle(item).backgroundColor);
        assert.notEqual(selectedTint, idleTint);
      }
      const assertBefore = async (group, file, followingGroup) => {
        const names = await labels();
        const start = names.findIndex((name) => name.startsWith(group));
        const middle = names.findIndex((name) => name.includes(file));
        const end = names.findIndex((name) => name.startsWith(followingGroup));
        assert(start >= 0 && start < middle && middle < end, JSON.stringify(names));
      };
      // GB2-BVA182: measure the actual segment boxes and text at the narrowest rail.
      async function assertOrderSegments(selected) {
        await segments.and(page.locator('[aria-pressed="true"]')).filter({ hasText: selected }).waitFor();
        const choices = await segments.evaluateAll((buttons) =>
          buttons.map((button) => {
            const box = button.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(button);
            const label = range.getBoundingClientRect();
            return {
              name: button.textContent,
              pressed: button.getAttribute('aria-pressed'),
              width: box.width,
              icons: button.querySelectorAll('svg').length,
              labelFits: label.width > 0 && label.left >= box.left && label.right <= box.right,
            };
          }),
        );
        assert.deepEqual(
          choices.map(({ name }) => name),
          ['Path', 'Risk', 'Narrative'],
        );
        assert.deepEqual(
          choices.filter(({ pressed }) => pressed === 'true').map(({ name }) => name),
          [selected],
        );
        assert(choices.every(({ width, labelFits }) => width > 0 && labelFits));
        assert(Math.max(...choices.map(({ width }) => width)) - Math.min(...choices.map(({ width }) => width)) <= 1);
        // GB2-D9QA41: fixed orders need neither a direction icon nor a separate description.
        assert(choices.every(({ icons }) => icons === 0));
        assert.equal(
          await page
            .getByText(
              /^(A to Z by path\.|Highest risk first\. Runs a risk analysis\.|In reading order\. Runs an analysis\.)$/u,
            )
            .count(),
          0,
        );
      }

      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
      await page.locator('.source-dialog:modal').waitFor({ state: 'detached' });
      await page.locator('[data-segment-value="path"][aria-pressed="true"]').waitFor();
      await assertRoster();
      const rail = page.getByRole('separator', { name: /Changed Files/u });
      await assertOrderSegments('Path');
      await rail.press('Home');
      assert.equal(await rail.getAttribute('aria-valuenow'), '180');
      await assertOrderSegments('Path');
      await capture(page, 'GB2-BVA182-path-1440');

      await page.locator('[data-segment-value="risk"]').click();
      await fileTree.getByText('Highest Risk First', { exact: true }).waitFor();
      await fileTree.getByText('Not Analyzed', { exact: true }).waitFor();
      await assertRoster();
      await assertBefore('Highest Risk First', 'long.txt', 'Not Analyzed');
      await assertOrderSegments('Risk');
      await capture(page, 'GB2-BVA182-risk-1440');
      await select('long.txt');
      await page.locator('.text-diff').getByText('new 0', { exact: true }).waitFor();
      await assertFileHighlight('long.txt');

      await page.locator('[data-segment-value="narrative"]').click();
      await fileTree.getByText('Review in This Order', { exact: true }).waitFor();
      await fileTree.getByText('Not in the Narrative', { exact: true }).waitFor();
      await assertRoster();
      await assertBefore('Review in This Order', 'bundle.ts', 'Not in the Narrative');
      await assertOrderSegments('Narrative');
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        if (width === 390) {
          await button('Show Files').click();
          await segments.filter({ hasText: 'Path' }).click();
          await assertOrderSegments('Path');
          await segments.filter({ hasText: 'Narrative' }).click();
        }
        await assertOrderSegments('Narrative');
        await capture(page, `GB2-BVA182-narrative-${index}-${width}`);
      }
      await select('bundle.ts');
      await page.locator('.text-diff').getByText('export const revision = 2;', { exact: true }).waitFor();
      await assertFileHighlight('bundle.ts');

      await page.locator('[data-segment-value="path"]').click();
      await assertOrderSegments('Path');
      await assertRoster();
      const pathLabels = await fileRows.allTextContents();
      assert.deepEqual(
        pathLabels.map((label) => files.find((name) => label.includes(name))),
        files,
      );
      await select('mark.svg');
      await page.getByRole('img', { name: 'After image' }).waitFor();
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        if (width === 390) await button('Show Files').click();
        await assertFileHighlight('mark.svg');
        await capture(page, `GB2-XQW0B6-selected-${index}-${width}`);
      }
      await chooseDarkAppearance(page);
      await assertFileHighlight('mark.svg');
      await capture(page, 'GB2-XQW0B6-selected-dark-1440');
    },
    { provider: true },
  );
});

test('GB2-HDQVDB the Changed Files order warning and controls fit the rail', { timeout: 30_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const message =
      'The analysis provider did not return an order for this comparison. Review the changed files by path or retry after the provider is available.';
    await page.route('**/api/v1/review/analysis', (route) =>
      route.fulfill({ json: { id: 1, status: 'unavailable', message } }),
    );
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await page.locator('.source-dialog:modal').waitFor({ state: 'detached' });
    const order = page.getByRole('group', { name: 'Order Files', exact: true });
    const risk = order.getByRole('button', { name: 'Risk', exact: true });
    const filter = page.getByRole('searchbox', { name: 'Filter Changed Files', exact: true });
    const rail = page.getByRole('separator', { name: /Changed Files/u });
    await page.getByRole('treeitem', { name: /bundle\.ts/u }).click();
    await page.locator('.text-diff').getByText('export const revision = 2;', { exact: true }).waitFor();
    await risk.waitFor();
    await rail.press('Home');
    await rail.and(page.locator('[aria-valuenow="180"]')).waitFor();
    await risk.click();
    const warning = page.getByRole('status').filter({ hasText: 'Order Unavailable' });
    const detail = warning.getByText(message, { exact: true });
    await detail.waitFor();

    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 390) await page.getByRole('button', { name: 'Show Files', exact: true }).click();
      await warning.waitFor();
      await filter.click({ trial: true });
      const geometry = await warning
        .or(order)
        .or(filter)
        .evaluateAll((elements) =>
          elements.map((element) => {
            const box = element.getBoundingClientRect();
            const navigator = element.closest('.review-navigator').getBoundingClientRect();
            return {
              element: element.textContent,
              left: box.left,
              right: box.right,
              navigatorLeft: navigator.left,
              navigatorRight: navigator.right,
            };
          }),
        );
      assert.equal(geometry.length, 3);
      assert(
        geometry.every(
          ({ left, right, navigatorLeft, navigatorRight }) => left >= navigatorLeft - 1 && right <= navigatorRight + 1,
        ),
        `Changed Files content overflows at ${width}px: ${JSON.stringify(geometry)}`,
      );
      const linesFit = await detail.evaluate((element) => {
        const banner = element.closest('[role="status"]').getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(element);
        return [...text.getClientRects()].every(({ left, right }) => left >= banner.left && right <= banner.right);
      });
      assert(linesFit, `Warning text exceeds its banner at ${width}px`);
      assert.equal(await risk.getAttribute('aria-pressed'), 'true');
      await capture(page, `GB2-HDQVDB-order-warning-${index}-${width}`);
    }

    if (captures) {
      await page.setViewportSize({ width: 2048, height: 1128 });
      await filter.click({ trial: true });
      await capture(page, 'GB2-HDQVDB-order-warning-2048');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.setViewportSize({ width: 940, height: 900 });
      await filter.click({ trial: true });
      await capture(page, 'GB2-HDQVDB-order-warning-dark-940');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await order.getByRole('button', { name: 'Path', exact: true }).click();
    await warning.waitFor({ state: 'hidden' });
    await page.getByRole('treeitem', { name: /long\.txt/u }).click();
    await page.getByRole('heading', { name: 'long.txt', exact: true }).waitFor();
  });
});

// HS2-B5K6GM: a cited commit opens in a new tab at the cited line and leaves the original review as it was.
test(
  'HS2-B5K6GM a cited commit opens in a new review tab and the original review is untouched',
  { timeout: 90_000 },
  async () => {
    await withWorkbench(
      async (page, url, { repo }, settings) => {
        const scratch = dirname(settings);
        const git = (...args) =>
          execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
            cwd: repo,
            windowsHide: true,
            encoding: 'utf8',
          }).trim();
        await writeFile(join(repo, 'destination.ts'), 'export const destination = 1;\nexport const kept = true;\n');
        git('add', 'destination.ts');
        git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'cited history');
        const commit = git('rev-parse', 'HEAD');
        await writeFile(join(scratch, 'commits.txt'), `${commit}\ndeadbeefdeadbeef\n`);
        await writeFile(join(repo, 'bundle.ts'), 'export const COMMIT_FIXTURE = true;\n');
        await mkdir(settings, { recursive: true });
        await writeFile(
          join(settings, 'settings.json'),
          JSON.stringify({
            version: 1,
            appearance: 'system',
            analysis: { provider: 'desktop', model: 'fixture', guidance_topics: [] },
          }),
        );
        const button = (target, name) => target.getByRole('button', { name, exact: typeof name === 'string' });
        const heading = (target, name) => target.getByRole('heading', { name, exact: true });
        await page.goto(url);
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
        await button(page, 'Open Comparison').click();
        await page.getByPlaceholder('Filter Changed Files').fill('bundle');
        await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
        // GB2-72ZRAD: give provider completion its own deadline before exercising the pointer action.
        let lastRiskProgress = 'no analysis response';
        const riskFinished = page
          .waitForResponse(
            async (response) => {
              const path = new URL(response.url()).pathname;
              if (!/^\/api\/v1\/review\/analysis(?:\/\d+)?$/u.test(path)) return false;
              if (!response.ok()) {
                lastRiskProgress = `HTTP ${response.status()}`;
                return true;
              }
              const job = await response.json();
              lastRiskProgress = job.status === 'running' ? `running (${job.completed}/${job.total})` : job.status;
              return job.status !== 'running';
            },
            { timeout: 30_000 },
          )
          .catch((error) => {
            throw new Error(`Risk analysis did not finish. Last progress: ${lastRiskProgress}.`, { cause: error });
          });
        const [riskResponse] = await Promise.all([riskFinished, button(page, 'Risk Analysis').click()]);
        assert(riskResponse.ok(), `Risk analysis failed with ${lastRiskProgress}`);
        assert.equal((await riskResponse.json()).status, 'complete', 'the fixture must produce all analysis results');
        await button(page, /AI note.*See/).click();

        // Only a citation the host could resolve is a link, and it says it opens a new review.
        const original = button(page, 'the original');
        await original.waitFor();
        assert.equal(await original.getAttribute('title'), `Opens commit ${commit.slice(0, 10)} in a new review`);
        for (const unresolved of ['a lost commit', 'a ref', 'a missing file', 'a late line']) {
          assert.equal(await button(page, unresolved).count(), 0, unresolved);
        }
        const before = {
          url: page.url(),
          filter: await page.getByPlaceholder('Filter Changed Files').inputValue(),
        };

        const opened = page.context().waitForEvent('page');
        await original.click();
        const tab = await opened;
        tab.setDefaultTimeout(8000);
        await tab.waitForLoadState();
        const params = new URL(tab.url()).searchParams;
        assert.equal(params.get('open'), 'commit');
        assert.equal(params.get('commit'), commit);
        assert.equal(params.get('path'), 'destination.ts');
        await heading(tab, 'destination.ts').waitFor();
        await tab.locator('[data-definition-target]').filter({ hasText: 'destination = 1' }).waitFor();
        // The cited file is changed in its commit, so it settles from the read-only excerpt into its diff.
        await tab.getByText('After · Read Only').waitFor({ state: 'detached' });
        await tab.locator('.diff-cell[data-after-line="1"]').first().waitFor();
        for (const width of [1440, 940, 390]) {
          await tab.setViewportSize({ width, height: 900 });
          assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth), width);
          await capture(tab, `cited-commit-${width}`);
        }

        // Returning to the original tab finds it exactly as it was left.
        await page.bringToFront();
        assert.equal(page.url(), before.url);
        await heading(page, 'bundle.ts').waitFor();
        assert.equal(await page.getByPlaceholder('Filter Changed Files').inputValue(), before.filter);
        await original.waitFor();
        assert.deepEqual(await page.getByRole('alert').allInnerTexts(), []);
        await tab.close();

        // A link whose commit or location cannot be resolved says so in its own tab, and nothing else changes.
        const visit = async (query) => {
          const popup = page.waitForEvent('popup');
          await page.evaluate((address) => window.open(address, '_blank'), `${url}/?${new URLSearchParams(query)}`);
          const extra = await popup;
          extra.setDefaultTimeout(8000);
          return extra;
        };
        const messageIn = async (query, message) => {
          const extra = await visit(query);
          await extra
            .getByText(message, { exact: typeof message === 'string' })
            .first()
            .waitFor();
          await extra.close();
        };
        const cited = { open: 'commit', directory: repo, commit, path: 'destination.ts', line: '1' };
        const lost = await visit({ ...cited, commit: 'deadbeefdeadbeef' });
        await lost.getByRole('alert').first().waitFor();
        await lost.close();
        await messageIn({ ...cited, path: 'absent.ts' }, 'The cited location does not exist in that commit.');
        await messageIn({ ...cited, line: '99' }, 'The cited location does not exist in that commit.');
        const ordinary = await visit({ ...cited, commit: 'HEAD' });
        await ordinary.getByRole('textbox', { name: 'Repository Path', exact: true }).waitFor();
        await ordinary.close();
        await heading(page, 'bundle.ts').waitFor();
        assert.equal(page.url(), before.url);
      },
      {
        provider: true,
        environment: ({ scratch }) => ({ GLASSBOX_FIXTURE_COMMIT_FILE: join(scratch, 'commits.txt') }),
      },
    );
  },
);

// GB2-26T0DM: the Inspector rail stays in Settings, empty, and keeps its visibility both ways.
test('GB2-26T0DM keeps an empty, collapsible Inspector rail in Settings', async () => {
  await withWorkbench(async (page, url) => {
    await page.goto(url);
    await cancelInitialSource(page);
    const review = page.locator('.review-workbench');
    const rail = (scope) => scope.getByRole('heading', { name: 'Inspector', exact: true, level: 2 });
    const toggle = (scope, verb) => scope.getByRole('button', { name: `${verb} Inspector`, exact: true });
    const railWidth = (scope) =>
      rail(scope).evaluate(
        (heading) => heading.closest('[data-component="workbench"] > *, aside, section')?.getBoundingClientRect().width,
      );
    await rail(review).waitFor();
    const reviewWidth = await railWidth(review);
    const view = await openSetting(page, 'General');
    await rail(view).waitFor();
    assert.equal(await railWidth(view), reviewWidth, 'the rail keeps its width');
    await view
      .getByText('No Discussion Selected', { exact: true })
      .waitFor({ state: 'detached' })
      .catch(() => {});
    assert.equal(await view.getByText('No Discussion Selected', { exact: true }).count(), 0, 'the rail is empty');
    await capture(page, 'GB2-26T0DM-settings-1440');

    // Collapsing in Settings carries back to the review, and expanding there carries into Settings.
    await toggle(view, 'Hide').click();
    await rail(view).waitFor({ state: 'hidden' });
    await toggle(view, 'Show').waitFor();
    await closeSettings(view);
    await toggle(review, 'Show').waitFor();
    assert.equal(await rail(review).isVisible(), false);
    await toggle(review, 'Show').click();
    await rail(review).waitFor();
    await openSetting(page, 'Plugins');
    await rail(view).waitFor();

    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await view.getByRole('heading', { name: 'Plugins', exact: true, level: 1 }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (width > 1080) await rail(view).waitFor();
      await capture(page, `GB2-26T0DM-settings-${index}-${width}`);
    }
    if (captures) {
      await page.setViewportSize({ width: 2048, height: 1128 });
      await capture(page, 'GB2-26T0DM-settings-2048');
      await page.emulateMedia({ colorScheme: 'dark' });
      await capture(page, 'GB2-26T0DM-settings-dark-2048');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    // A narrow window's overlay stays closed on entering Settings, and the wide choice returns afterwards.
    await page.setViewportSize({ width: 940, height: 900 });
    await closeSettings(view);
    await toggle(review, 'Show').waitFor();
    await openSetting(page, 'General');
    await toggle(view, 'Show').waitFor();
    assert.equal(await rail(view).isVisible(), false);
    await page.setViewportSize({ width: 1440, height: 900 });
    await rail(view).waitFor();
    await closeSettings(view);
    await rail(review).waitFor();
  });
});

test('GB2-JKAS6E GB2-CGPX0D GB2-V2FW0A keeps the comparison toolbar and review state in Settings', async () => {
  await withWorkbench(async (page, url, { repo }) => {
    await page.goto(url);
    await cancelInitialSource(page);
    const review = page.locator('.review-workbench');
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    await settings.waitFor();
    await review.getByRole('button', { name: 'Share Feedback', exact: true }).waitFor();
    for (const name of ['General', 'AI Tools', 'Plugins', 'Review Storage']) {
      assert.equal(await review.getByRole('button', { name, exact: true }).count(), 0, name);
    }
    await page.getByRole('button', { name: 'Choose Comparison', exact: true }).click();
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await page.getByRole('treeitem', { name: /long\.txt/u }).click();
    const code = page.locator('.text-diff').getByText('new 99', { exact: true });
    await code.scrollIntoViewIfNeeded();
    const action = review.getByRole('group', { name: 'Diff Layout', exact: true }).getByRole('button', {
      name: 'Settings',
      exact: true,
    });
    await action.waitFor();
    await capture(page, 'GB2-JKAS6E-comparison-entry-1440');
    if (captures) {
      await page.setViewportSize({ width: 2048, height: 1128 });
      await capture(page, 'GB2-V2FW0A-comparison-2048');
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    const title = review.getByRole('heading', { name: 'long.txt', exact: true });
    await title.waitFor();
    const scroll = review.locator('.review-comparison-scroll .text-diff');
    const offset = await scroll.evaluate((element) => element.scrollTop);
    assert(offset > 0);
    const view = await openSetting(page, 'AI Tools');
    const settingsLayout = view.getByRole('group', { name: 'Diff Layout', exact: true });
    const mode = (scope, name) => scope.getByRole('button', { name, exact: true });
    assert.equal(await mode(settingsLayout, 'Settings').getAttribute('aria-pressed'), 'true');
    assert.equal(await mode(settingsLayout, 'Side by Side').getAttribute('aria-pressed'), 'false');
    assert.equal(await mode(settingsLayout, 'Inline').getAttribute('aria-pressed'), 'false');
    assert.equal(await mode(view, 'Back to Review').count(), 0);
    // GB2-0YE5RK: the Code Guidance settings category shares its name with the toolbar action, so skip the nav.
    const toolbarMode = (label) => mode(view, label).and(page.locator(':not([data-action="settings:choose"])'));
    for (const label of ['Wrap', 'Risk Analysis', 'Code Guidance', 'Previous File Visit', 'Next File Visit']) {
      assert(await toolbarMode(label).isDisabled(), label);
    }
    assert.equal(await mode(view, 'Wrap').getAttribute('aria-pressed'), 'false');
    assert(await mode(view, 'Find in Diff').isDisabled());
    const nav = view.getByRole('navigation', { name: 'Settings Categories', exact: true });
    await nav.getByRole('button', { name: 'AI Tools', exact: true }).locator('svg[data-lucide="bot"]').waitFor();
    await page.keyboard.press('Control+f');
    assert.equal(await review.locator('[data-action="glassbox-diff-find:next"]').count(), 0);
    await page.evaluate(() => {
      document.addEventListener('keydown', function recordReviewShortcut(event) {
        if (!event.altKey || event.key !== 'ArrowLeft') return;
        document.body.dataset.historyShortcutPrevented = String(event.defaultPrevented);
        document.removeEventListener('keydown', recordReviewShortcut);
      });
    });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(() => document.body.dataset.historyShortcutPrevented === 'false');
    await openSetting(page, 'AI Tools');
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await nav.waitFor({ state: width === 390 ? 'hidden' : 'visible' });
      await view.getByRole('combobox', { name: 'Default AI Provider', exact: true }).waitFor();
      await mode(settingsLayout, 'Settings').waitFor();
      assert(await mode(settingsLayout, 'Side by Side').isEnabled());
      assert(await mode(settingsLayout, 'Inline').isEnabled());
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `GB2-V2FW0A-settings-${index}-${width}`);
      if (width === 390) {
        await mode(view, 'More Tools').click();
        const menu = page.getByRole('menu', { name: 'More Tools', exact: true }).and(page.locator(':popover-open'));
        await menu.waitFor();
        assert(await menu.getByRole('menuitem', { name: 'Find in Diff', exact: true }).isDisabled());
        assert(await menu.getByRole('menuitemcheckbox', { name: 'Wrap', exact: true, checked: false }).isDisabled());
        await capture(page, 'GB2-V2FW0A-more-tools-390');
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden' });
        await view.getByRole('button', { name: 'Show Settings Categories', exact: true }).click();
        await nav.waitFor();
        await nav.getByRole('button', { name: 'Plugins', exact: true }).click();
        await nav.waitFor({ state: 'hidden' });
        await view.getByRole('heading', { name: 'Plugins', exact: true }).waitFor();
      }
      if (width === 390) await openSetting(page, 'AI Tools');
    }
    await page.goBack();
    await view.waitFor({ state: 'hidden' });
    await title.waitFor();
    assert.equal(await scroll.evaluate((element) => element.scrollTop), offset);
    await page.goForward();
    await view.getByRole('heading', { name: 'General', exact: true }).waitFor();
    if (captures) {
      await page.setViewportSize({ width: 2048, height: 1128 });
      await capture(page, 'GB2-V2FW0A-general-2048');
      await page.emulateMedia({ colorScheme: 'dark' });
      await capture(page, 'GB2-V2FW0A-general-dark-2048');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await mode(settingsLayout, 'Inline').press('Space');
    await view.waitFor({ state: 'hidden' });
    await review.getByRole('button', { name: 'Inline', exact: true, pressed: true }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Inline');
    await openSetting(page, 'General');
    await mode(settingsLayout, 'Side by Side').click();
    await view.waitFor({ state: 'hidden' });
    await review.getByRole('button', { name: 'Side by Side', exact: true, pressed: true }).waitFor();
    assert.equal(await mode(review, 'Wrap').getAttribute('aria-pressed'), 'true');
    assert.equal(new URL(page.url()).searchParams.has('settings'), false);
    await page.setViewportSize({ width: 390, height: 900 });
    const moreTools = review.getByRole('button', { name: 'More Tools', exact: true });
    await moreTools.waitFor();
    await openSetting(page, 'General');
    await closeSettings(view);
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-haspopup') === 'menu');
    assert(await moreTools.evaluate((button) => button === document.activeElement));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('treeitem', { name: /mark\.svg/u }).click();
    const media = review.getByRole('group', { name: 'Image Comparison', exact: true });
    await media.getByRole('button', { name: 'Settings', exact: true }).click();
    await view.getByRole('heading', { name: 'General', exact: true }).waitFor();
    assert(await mode(view, 'Zoom In').isDisabled());
    await mode(view, 'Over and Under').click();
    await view.waitFor({ state: 'hidden' });
    await review.getByRole('heading', { name: 'mark.svg', exact: true }).waitFor();
    await media.getByRole('button', { name: 'Over and Under', exact: true, pressed: true }).waitFor();
  });
});

test('GB2-8S6WPV General keeps Appearance reachable through Settings and existing links', async () => {
  await withWorkbench(async (page, url) => {
    const direct = new URL(url);
    direct.searchParams.set('settings', 'appearance');
    await page.goto(direct.href);
    const view = page.locator('.settings-view');
    const general = view.getByRole('heading', { name: 'General', exact: true });
    const choices = view.getByRole('radiogroup', { name: 'Color Scheme', exact: true });
    const nav = view.getByRole('navigation', { name: 'Settings Categories', exact: true });
    await general.waitFor();
    assert(await choices.getByRole('radio', { name: 'System', exact: true }).isChecked());

    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 390) {
        await nav.waitFor({ state: 'hidden' });
        await openSetting(page, 'Plugins');
        await openSetting(page, 'General');
        await nav.waitFor({ state: 'hidden' });
      }
      await choices.getByRole('radio', { name: 'System', exact: true }).waitFor();
      const section = view.getByText('Appearance', { exact: true });
      await section.waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (captures) await choices.getByRole('radio', { name: 'System', exact: true }).focus();
      await capture(page, `GB2-8S6WPV-general-${index}-${width}`);
    }

    if (captures) {
      await page.setViewportSize({ width: 2048, height: 1128 });
      await choices.getByRole('radio', { name: 'Light', exact: true }).click({ trial: true });
      await capture(page, 'GB2-8S6WPV-general-2048');
    }
    const saved = page.waitForResponse(
      (response) => response.url().endsWith('/api/v1/settings') && response.request().method() === 'PUT',
    );
    await choices.getByRole('radio', { name: 'Dark', exact: true }).check();
    assert((await saved).ok());
    await page.reload();
    await general.waitFor();
    await page.waitForFunction(() => document.documentElement.dataset.kuiScheme === 'dark');
    assert(await choices.getByRole('radio', { name: 'Dark', exact: true }).isChecked());
    if (captures) await choices.getByRole('radio', { name: 'Dark', exact: true }).focus();
    await capture(page, 'GB2-8S6WPV-general-dark-2048');
    await closeSettings(view);
    assert.equal(new URL(page.url()).searchParams.has('settings'), false);
  });
});

test('GB2-JFHNMS Glassbox theme previews switch, persist and keep fitting the Workbench', async () => {
  await withWorkbench(async (page, url) => {
    await page.goto(url);
    await cancelInitialSource(page);
    const view = await openSetting(page, 'General');
    const group = view.getByRole('radiogroup', { name: 'Color Scheme', exact: true });
    const option = (name) => group.getByRole('radio', { name, exact: true });
    const previews = group.locator('[data-appearance-preview]');
    const look = (theme) =>
      group
        .locator(`[data-appearance-preview="${theme}"] [data-scheme]`)
        .evaluateAll((windows) => windows.map((window) => getComputedStyle(window).colorScheme));
    await option('System').waitFor();
    assert(await option('System').isChecked());
    assert.deepEqual(await look('system'), ['light', 'dark']);
    assert.deepEqual(await look('light'), ['light']);
    assert.deepEqual(await look('dark'), ['dark']);

    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await option('System').click({ trial: true });
      const fit = await previews.evaluateAll((tiles) =>
        tiles.every((tile) => {
          const bounds = tile.getBoundingClientRect();
          const groupBounds = tile.closest('[role="radiogroup"]').getBoundingClientRect();
          return (
            bounds.width > 0 &&
            bounds.height > 0 &&
            bounds.left >= groupBounds.left &&
            bounds.right <= groupBounds.right
          );
        }),
      );
      assert.equal(await previews.count(), 3);
      assert(fit, `Theme previews overflow their group at ${width}px`);
      await capture(page, `GB2-JFHNMS-appearance-${index}-${width}`);
    }
    if (captures) {
      await page.setViewportSize({ width: 2048, height: 1128 });
      await option('System').click({ trial: true });
      await capture(page, 'GB2-JFHNMS-appearance-2048');
    }

    const saving = () =>
      page.waitForResponse(
        (response) => response.url().endsWith('/api/v1/settings') && response.request().method() === 'PUT',
      );
    let saved = saving();
    await option('System').press('ArrowRight');
    assert((await saved).ok());
    assert(await option('Light').isChecked());
    await page.waitForFunction(() => document.documentElement.dataset.kuiScheme === 'light');

    saved = saving();
    await option('Dark').check();
    assert((await saved).ok());
    await page.reload();
    await option('Dark').waitFor();
    await page.waitForFunction(() => document.documentElement.dataset.kuiScheme === 'dark');
    assert(await option('Dark').isChecked());
    if (captures) await option('Dark').focus();
    await capture(page, 'GB2-JFHNMS-appearance-dark');

    await page.emulateMedia({ colorScheme: 'dark' });
    saved = saving();
    await option('System').check();
    assert((await saved).ok());
    await page.waitForFunction(
      () =>
        document.documentElement.dataset.kuiScheme === undefined && matchMedia('(prefers-color-scheme: dark)').matches,
    );
    assert(await option('System').isChecked());
  });
});

test('GB2-JKAS6E GB2-F9EGVV a slow AI autosave survives leaving Settings and never navigates', async () => {
  await withWorkbench(async (page, url, _paths, settings) => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    let arrived;
    const saving = new Promise((resolve) => {
      arrived = resolve;
    });
    await page.route('**/api/v1/settings/analysis', async (route) => {
      if (route.request().method() === 'PUT') {
        arrived();
        await held;
      }
      await route.continue();
    });
    try {
      await page.goto(url);
      await cancelInitialSource(page);
      const view = await openSetting(page, 'Code Guidance');
      const architecture = view.getByRole('checkbox', { name: 'Architecture', exact: true });
      assert.equal(await view.getByRole('button', { name: 'Save', exact: true }).count(), 0);
      assert.equal(await view.getByRole('button', { name: 'Cancel', exact: true }).count(), 0);
      const done = page.waitForResponse(
        (response) => response.url().endsWith('/api/v1/settings/analysis') && response.request().method() === 'PUT',
      );
      await architecture.uncheck();
      await saving;
      await page.goBack();
      await view.waitFor({ state: 'hidden' });
      await openSetting(page, 'Code Guidance');
      release();
      assert((await done).ok());
      // The new visit re-reads only after the held write, so it shows the saved choice.
      await architecture.waitFor();
      assert(!(await architecture.isChecked()));
      assert(await view.isVisible());
      assert.deepEqual(JSON.parse(await readFile(join(settings, 'settings.json'), 'utf8')).analysis.guidance_topics, [
        'dependencies',
        'error_handling',
        'performance',
        'testing',
      ]);
    } finally {
      release();
    }
  });
});

test('GB2-VKSE5E AI Tools explains why provider choices are unavailable', { timeout: 45_000 }, async () => {
  const cases = [
    {
      status: 'unconfigured',
      environment: () => ({}),
      message:
        'No supported AI tool is installed on this computer. Install Claude Code, Codex, OpenCode or Antigravity, then reopen AI Tools.',
      options: ['Disabled'],
    },
    {
      status: 'not-found',
      environment: () => ({ GLASSBOX_AI_PROVIDER: 'missing-provider' }),
      message:
        'The host could not find a configured AI provider. Check the provider installation and host launch settings.',
      options: ['Disabled'],
    },
    {
      status: 'registry-error',
      environment: ({ scratch }) => ({
        GLASSBOX_AI_PROVIDER_DIRECTORY: join(scratch, 'missing-provider-registry'),
      }),
      message: 'AI Tools Error',
    },
  ];
  for (const { status, environment, message, options: expected } of cases) {
    await withWorkbench(
      async (page, url) => {
        await page.goto(url);
        await cancelInitialSource(page);
        const view = await openSetting(page, 'AI Tools');
        const condition = view.getByText(message, { exact: true });
        await condition.waitFor();
        const selector = view.getByRole('combobox', { name: 'Default AI Provider', exact: true });
        if (status === 'registry-error') {
          assert.equal(await selector.count(), 0);
          await view
            .getByRole('alert')
            .getByText(/Could not read the provider registry/)
            .waitFor();
          return;
        }

        await selector.waitFor();
        await selector.click();
        const options = view.getByRole('option');
        await options.first().waitFor();
        assert.deepEqual(await options.allTextContents(), expected);
        if (captures && status === 'unconfigured') await capture(page, 'GB2-VKSE5E-provider-picker-1440');
        await page.keyboard.press('Escape');
        for (const [index, width] of [1440, 940, 390, 1440].entries()) {
          await page.setViewportSize({ width, height: 900 });
          await condition.waitFor();
          await selector.click({ trial: true });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          await capture(page, `GB2-VKSE5E-${status}-${index}-${width}`);
        }
        if (captures && status === 'unconfigured') {
          await page.setViewportSize({ width: 2048, height: 1128 });
          await selector.click({ trial: true });
          await capture(page, 'GB2-VKSE5E-unconfigured-2048');
        }
        if (captures && status === 'not-found') {
          await page.emulateMedia({ colorScheme: 'dark' });
          await page.setViewportSize({ width: 940, height: 900 });
          await selector.click({ trial: true });
          await capture(page, 'GB2-VKSE5E-not-found-dark-940');
        }
      },
      { environment },
    );
  }
});

test(
  'GB2-RSB3JP GB2-PRF4V6 AI Tools adds, orders and removes backups under a default',
  { timeout: 45_000 },
  async () => {
    await withWorkbench(
      async (page, url, _paths, settings) => {
        await page.goto(url);
        await cancelInitialSource(page);
        const view = await openSetting(page, 'AI Tools');
        const selector = view.getByRole('combobox', { name: 'Default AI Provider', exact: true });
        const backups = view.getByRole('group', { name: 'Backup AI Providers', exact: true });
        const add = view.getByRole('button', { name: 'Add Backup Provider…', exact: true });
        const dialog = page.getByRole('dialog', { name: 'Add Backup Provider', exact: true });
        const select = async (name) => {
          await selector.click();
          await view.getByRole('option', { name, exact: true }).click();
        };
        const order = async () =>
          backups.evaluate((list) =>
            Array.from(list.querySelectorAll('[data-analysis-backup]'), (row) => row.dataset.analysisBackup),
          );
        const addBackup = async (name) => {
          await add.click();
          await dialog.waitFor();
          await dialog.getByRole('radio', { name, exact: true }).check();
          await dialog.getByRole('button', { name: 'Add Provider', exact: true }).click();
          await dialog.waitFor({ state: 'hidden' });
        };
        const allTopics = ['architecture', 'dependencies', 'error_handling', 'performance', 'testing'];
        await selector.waitFor();
        // GB2-NH3MXH: every detected provider is listed with no approval, and the first is the default.
        assert.match(await selector.textContent(), /Alpha Fixture/u);
        await selector.click();
        assert.deepEqual(await view.getByRole('option').allTextContents(), [
          'Disabled',
          'Alpha Fixture',
          'Beta Fixture',
          'Desktop Fixture',
        ]);
        await page.keyboard.press('Escape');
        await select('Desktop Fixture');
        assert.equal(await backups.count(), 0, 'no backups are listed before one is added');

        // Cancel and Escape add nothing; the dialog offers only providers that are not the default or a backup.
        await add.click();
        assert.deepEqual(await dialog.getByRole('radio').evaluateAll((inputs) => inputs.map((input) => input.value)), [
          'backup-alpha',
          'backup-beta',
        ]);
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
        await add.click();
        await dialog.waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await backups.count(), 0);

        await addBackup('Beta Fixture');
        await addBackup('Alpha Fixture');
        assert.deepEqual(await order(), ['backup-beta', 'backup-alpha']);
        assert.equal(await add.count(), 0, 'nothing is left to add');
        await persistedAnalysis(page, settings, {
          provider: 'desktop',
          backup_providers: ['backup-beta', 'backup-alpha'],
          guidance_topics: allTopics,
        });

        // Alt+Shift+Arrow moves the focused backup, as dragging does.
        await backups.getByRole('button', { name: 'Alpha Fixture', exact: true }).focus();
        await page.keyboard.press('Alt+Shift+ArrowUp');
        await persistedAnalysis(page, settings, {
          provider: 'desktop',
          backup_providers: ['backup-alpha', 'backup-beta'],
          guidance_topics: allTopics,
        });
        assert.deepEqual(await order(), ['backup-alpha', 'backup-beta']);
        // Each provider's own section follows: the default, then the backups in order.
        assert.deepEqual(
          await view
            .locator('[data-analysis-provider]')
            .evaluateAll((sections) => sections.map((section) => section.dataset.analysisProvider)),
          ['desktop', 'backup-alpha', 'backup-beta'],
        );

        for (const [index, width] of [1440, 940, 390, 1440].entries()) {
          await page.setViewportSize({ width, height: 900 });
          await view.getByRole('navigation', { name: 'Settings Categories' }).waitFor({
            state: width === 390 ? 'hidden' : 'visible',
          });
          await backups.getByRole('button', { name: 'Beta Fixture', exact: true }).click({ trial: true });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          await capture(page, `GB2-PRF4V6-backups-${index}-${width}`);
        }
        if (captures) {
          await page.emulateMedia({ colorScheme: 'dark' });
          await page.setViewportSize({ width: 940, height: 900 });
          await capture(page, 'GB2-PRF4V6-backups-dark-940');
          await page.emulateMedia({ colorScheme: 'light' });
          await page.setViewportSize({ width: 1440, height: 900 });
          await add.waitFor({ state: 'detached' });
        }

        // A new visit keeps the order; the row's "…" menu removes one backup.
        await page.goto(url);
        await cancelInitialSource(page);
        await openSetting(page, 'AI Tools');
        await backups.waitFor();
        assert.deepEqual(await order(), ['backup-alpha', 'backup-beta']);
        await backups.getByRole('button', { name: 'Actions for Alpha Fixture', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Remove', exact: true }).click();
        await persistedAnalysis(page, settings, {
          provider: 'desktop',
          backup_providers: ['backup-beta'],
          guidance_topics: allTopics,
        });
        assert.deepEqual(await order(), ['backup-beta']);
        await add.waitFor();
        await select('Disabled');
        await backups.waitFor({ state: 'hidden' });
        await persistedAnalysis(page, settings, { provider: null, guidance_topics: allTopics });
      },
      { provider: 'with-backups' },
    );
  },
);

test('GB2-04KFSP AI Tools offers the bundled Claude Code effort levels per model', { timeout: 45_000 }, async () => {
  await withWorkbench(
    async (page, url, _paths, settings) => {
      await page.goto(url);
      await cancelInitialSource(page);
      const view = await openSetting(page, 'AI Tools');
      const section = view.getByRole('region', { name: 'Claude Code Defaults', exact: true });
      const model = section.getByRole('combobox', { name: 'Model', exact: true });
      const effort = section.getByRole('combobox', { name: 'Effort', exact: true });
      const choose = async (combo, name) => {
        await combo.click();
        await page.getByRole('option', { name, exact: true }).click();
      };
      // The default model, sonnet, declares effort levels; nothing is chosen until the person picks one.
      await effort.waitFor();
      await page.waitForFunction(() => !document.querySelector('[name="analysis-model:hotsheet-claude"]')?.disabled);
      assert(!(await effort.isDisabled()));
      assert.match(await effort.textContent(), /Provider Default/u);
      await choose(effort, 'high');
      await persistedAnalysis(page, settings, {
        provider: 'hotsheet-claude',
        provider_defaults: { 'hotsheet-claude': { effort: 'high' } },
        guidance_topics: ['architecture', 'dependencies', 'error_handling', 'performance', 'testing'],
      });
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        await view.getByRole('navigation', { name: 'Settings Categories' }).waitFor({
          state: width === 390 ? 'hidden' : 'visible',
        });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `GB2-04KFSP-effort-${index}-${width}`);
      }
      if (captures) {
        await effort.click();
        await page.getByRole('option', { name: 'max', exact: true }).waitFor();
        await capture(page, 'GB2-04KFSP-effort-menu-1440');
        await page.keyboard.press('Escape');
        await page.emulateMedia({ colorScheme: 'dark' });
        await capture(page, 'GB2-04KFSP-effort-dark-1440');
        await page.emulateMedia({ colorScheme: 'light' });
      }
      // Haiku declares no effort, so Effort is disabled and the saved level is dropped.
      await choose(model, 'haiku');
      assert(await effort.isDisabled());
      await persistedAnalysis(page, settings, {
        provider: 'hotsheet-claude',
        provider_defaults: { 'hotsheet-claude': { model: 'haiku' } },
        guidance_topics: ['architecture', 'dependencies', 'error_handling', 'performance', 'testing'],
      });
      await choose(model, 'opus');
      await choose(effort, 'max');
      await page.goto(url);
      await cancelInitialSource(page);
      await openSetting(page, 'AI Tools');
      await effort.waitFor();
      assert.match(await effort.textContent(), /max/u);
      assert.match(await model.textContent(), /opus/u);
    },
    {
      // The bundled Claude Code profile is detected from a stub; listing its models never starts it.
      environment: ({ scratch }) => {
        const tools = join(scratch, 'tools');
        mkdirSync(tools, { recursive: true });
        const claude = join(tools, process.platform === 'win32' ? 'claude.exe' : 'claude');
        writeFileSync(claude, 'stub: Glassbox must not start this tool\n', { mode: 0o755 });
        return { GLASSBOX_AI_TOOL_PATH: tools };
      },
    },
  );
});

test(
  'GB2-F92J49 AI Tools hides Backup AI Providers when no other provider can be added',
  { timeout: 45_000 },
  async () => {
    await withWorkbench(
      async (page, url) => {
        await page.goto(url);
        await cancelInitialSource(page);
        const view = await openSetting(page, 'AI Tools');
        await view.getByRole('combobox', { name: 'Default AI Provider', exact: true }).waitFor();
        await view.getByRole('region', { name: 'Claude Code Defaults', exact: true }).waitFor();
        assert.equal(await view.getByText('Backup AI Providers', { exact: true }).count(), 0);
        assert.equal(await view.getByText(/^Glassbox tries these in order/u).count(), 0);
        assert.equal(await view.getByRole('button', { name: 'Add Backup Provider…', exact: true }).count(), 0);
        await capture(page, 'GB2-F92J49-single-provider-1440');
      },
      {
        // Only Claude Code is installed; its declared models never start it.
        environment: ({ scratch }) => {
          const tools = join(scratch, 'tools');
          mkdirSync(tools, { recursive: true });
          const program = join(tools, process.platform === 'win32' ? 'claude.exe' : 'claude');
          writeFileSync(program, 'stub: Glassbox must not start this tool\n', { mode: 0o755 });
          return { GLASSBOX_AI_TOOL_PATH: tools };
        },
      },
    );
  },
);

test('GB2-WJ48JJ reloading AI Tools mid-save keeps the newest change', { timeout: 60_000 }, async () => {
  await withWorkbench(
    async (page, url) => {
      // The first save is held in flight, so the next change waits in the queue when the page reloads.
      const held = Promise.withResolvers();
      let holding = true;
      await page.route('**/api/v1/settings/analysis', async (route) => {
        if (route.request().method() === 'PUT' && holding) {
          holding = false;
          await held.promise;
        }
        await route.continue().catch(() => undefined);
      });
      await page.goto(url);
      await cancelInitialSource(page);
      const view = await openSetting(page, 'AI Tools');
      const codex = view.getByRole('region', { name: 'Codex CLI Defaults', exact: true });
      const effort = codex.getByRole('combobox', { name: 'Effort', exact: true });
      await page.waitForFunction(() => !document.querySelector('[name="analysis-model:hotsheet-codex"]')?.disabled);
      for (const level of ['high', 'ultra']) {
        await effort.click();
        await codex.getByRole('option', { name: level, exact: true }).click();
        await page.waitForFunction((value) => {
          const select = document.querySelector('[name="analysis-effort:hotsheet-codex"]');
          return select !== null && 'value' in select && select.value === value;
        }, level);
      }
      await page.reload();
      held.resolve();
      const response = await page.request.get(new URL('/api/v1/settings/analysis', url).href);
      const saved = await response.json();
      assert.equal(saved.preferences.provider_defaults?.['hotsheet-codex']?.effort, 'ultra');
    },
    {
      environment: ({ scratch }) => {
        const tools = join(scratch, 'tools');
        mkdirSync(tools, { recursive: true });
        for (const name of ['claude', 'codex']) {
          const program = join(tools, process.platform === 'win32' ? `${name}.exe` : name);
          writeFileSync(program, 'stub: Glassbox must not start this tool\n', { mode: 0o755 });
        }
        return { GLASSBOX_AI_TOOL_PATH: tools };
      },
    },
  );
});

test('GB2-M95XMG AI Tools offers installed Codex and Antigravity beside Claude Code', { timeout: 45_000 }, async () => {
  await withWorkbench(
    async (page, url, _paths, settings) => {
      await page.goto(url);
      await cancelInitialSource(page);
      const view = await openSetting(page, 'AI Tools');
      const selector = view.getByRole('combobox', { name: 'Default AI Provider', exact: true });
      await selector.waitFor();
      // Claude Code stays the default when it is installed.
      assert.match(await selector.textContent(), /Claude Code/u);
      await selector.click();
      assert.deepEqual(await view.getByRole('option').allTextContents(), [
        'Disabled',
        'Antigravity',
        'Claude Code',
        'Codex CLI',
      ]);
      if (captures) await capture(page, 'GB2-M95XMG-providers-menu-1440');
      await view.getByRole('option', { name: 'Codex CLI', exact: true }).click();
      const codex = view.getByRole('region', { name: 'Codex CLI Defaults', exact: true });
      await codex.getByText('Codex CLI (default)').waitFor();
      const effort = codex.getByRole('combobox', { name: 'Effort', exact: true });
      await page.waitForFunction(() => !document.querySelector('[name="analysis-model:hotsheet-codex"]')?.disabled);
      await effort.click();
      // The provider menu, opened before, keeps its options in the page; count the open Effort menu's only.
      assert.deepEqual(await codex.getByRole('option').filter({ visible: true }).allTextContents(), [
        'Provider Default',
        'low',
        'medium',
        'high',
        'xhigh',
        'max',
        'ultra',
      ]);
      await page.getByRole('option', { name: 'ultra', exact: true }).click();
      await persistedAnalysis(page, settings, {
        provider: 'hotsheet-codex',
        provider_defaults: { 'hotsheet-codex': { effort: 'ultra' } },
        guidance_topics: ['architecture', 'dependencies', 'error_handling', 'performance', 'testing'],
      });
      // GB2-ZG6J2E: Backup AI Providers' heading sits as close to its description as each provider's heading
      // sits to its fields. Kerf beta.159 seats a ListHeader's label on its bottom edge (KF-6GT9QT); before, the
      // 44px Add action centered it 15px above the description.
      const gaps = await view.evaluate((root) => {
        const gap = (heading, title = heading) =>
          Math.round(heading.nextElementSibling.getBoundingClientRect().top - title.getBoundingClientRect().bottom);
        const backup = root.querySelector('.kui-list-header');
        return {
          backup: gap(backup, backup.querySelector('.kui-list-header__title')),
          providers: [...root.querySelectorAll('[data-analysis-provider] > * > :first-child')].map((heading) =>
            gap(heading),
          ),
        };
      });
      assert.equal(gaps.providers.length, 3);
      for (const provider of gaps.providers) assert.equal(gaps.backup, provider);
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        await view.getByRole('navigation', { name: 'Settings Categories' }).waitFor({
          state: width === 390 ? 'hidden' : 'visible',
        });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `GB2-M95XMG-ai-tools-${index}-${width}`);
      }
      if (captures) {
        await page.emulateMedia({ colorScheme: 'dark' });
        await capture(page, 'GB2-M95XMG-ai-tools-dark-1440');
      }
    },
    {
      // Stubs make the bundled profiles detectable; declared models never start them.
      environment: ({ scratch }) => {
        const tools = join(scratch, 'tools');
        mkdirSync(tools, { recursive: true });
        for (const name of ['claude', 'codex', 'agy']) {
          const program = join(tools, process.platform === 'win32' ? `${name}.exe` : name);
          writeFileSync(program, 'stub: Glassbox must not start this tool\n', { mode: 0o755 });
        }
        return { GLASSBOX_AI_TOOL_PATH: tools };
      },
    },
  );
});

test('AI Tools select an approved model and keep analysis opt-in', { timeout: 60_000 }, async () => {
  await withWorkbench(
    async (page, url, { repo }, settings) => {
      const button = (name) => page.getByRole('button', { name, exact: true });
      const combo = (name) => page.getByRole('combobox', { name, exact: true });
      const option = (name) => page.getByRole('option', { name, exact: true });
      const settingsDialog = page.locator('.settings-view');
      const destination = 'Glassbox sends text diffs to this provider only when you start an analysis.';
      // GB2-0YE5RK: the topics have their own Code Guidance page.
      const topics = settingsDialog.getByRole('group', { name: 'Topics', exact: true });
      const topic = (name) => topics.getByRole('checkbox', { name, exact: true });
      const testing = topic('Testing');
      const testingRow = testing.locator('xpath=ancestor::label');
      const requests = [];
      page.on('request', (request) => requests.push(new URL(request.url()).pathname));
      await page.goto(url);
      await cancelInitialSource(page);
      await openSetting(page, 'AI Tools');
      // GB2-NH3MXH: the only detected provider is the default before anything is saved.
      await page.getByText(destination, { exact: true }).waitFor();
      assert.match(await combo('Default AI Provider').textContent(), /Desktop Fixture/u);
      await combo('Default AI Provider').click();
      await option('Desktop Fixture').click();
      // GB2-PRF4V6: the provider's own section names it as the default.
      await page
        .getByRole('region', { name: 'Desktop Fixture Defaults', exact: true })
        .getByText('Desktop Fixture (default)')
        .waitFor();
      // GB2-2YX9T9: the provider's location is not shown.
      assert.equal(await page.getByText('Where this provider runs', { exact: true }).count(), 0);
      assert.equal(await button('Copy Path').count(), 0);
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        await settingsDialog.getByRole('navigation', { name: 'Settings Categories' }).waitFor({
          state: width === 390 ? 'hidden' : 'visible',
        });
        await capture(page, `GB2-2YX9T9-ai-settings-${index}-${width}`);
      }
      await page.emulateMedia({ colorScheme: 'dark' });
      await capture(page, 'GB2-2YX9T9-ai-settings-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      // GB2-8KRRNE: the provider's models are listed without a Load Models step.
      assert.equal(await button('Load Models').count(), 0);
      await combo('Model').click();
      await option('fixture').click();
      assert(requests.includes('/api/v1/settings/analysis/models'));
      assert.equal(await topics.count(), 0, 'AI Tools no longer lists the topics');
      const listed = requests.length;
      await openSetting(page, 'Code Guidance');
      await topics.waitFor();
      assert(!requests.slice(listed).includes('/api/v1/settings/analysis/models'), 'Code Guidance runs no provider');
      const names = ['Architecture', 'Dependencies', 'Error Handling', 'Performance', 'Testing'];
      // GB2-4Y32Y4: every topic is selected until a selection is saved.
      for (const name of names) assert(await topic(name).isChecked(), `${name} starts selected`);
      for (const name of names.slice(0, -1)) await topic(name).uncheck();
      const testRow = await testingRow.boundingBox();
      assert(testRow && testRow.width > 200);
      // GB2-JNTCQF: click the trailing label surface, away from the leading native checkbox.
      await testingRow.click({ position: { x: testRow.width - 12, y: testRow.height / 2 } });
      assert(!(await testing.isChecked()));

      const keyboardTab = browserType === webkit && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
      await topic(names[0]).focus();
      for (const name of names.slice(1)) {
        await page.keyboard.press(keyboardTab);
        assert(await topic(name).evaluate((input) => input === document.activeElement), `Tab focuses ${name}`);
      }
      for (const checked of [true, false, true]) {
        await page.keyboard.press('Space');
        assert.equal(await testing.isChecked(), checked);
        assert(await testing.evaluate((input) => input === document.activeElement));
      }
      // GB2-F9EGVV: AI Tools saves each change, so it has no Save or Cancel.
      assert.equal(await button('Save').count(), 0);
      assert.equal(await button('Cancel').count(), 0);

      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        await settingsDialog.getByRole('navigation', { name: 'Settings Categories' }).waitFor({
          state: width === 390 ? 'hidden' : 'visible',
        });
        const geometry = await topics.evaluate((group) => ({
          viewport: window.innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          group: group.getBoundingClientRect().toJSON(),
          rows: Array.from(group.querySelectorAll('input[type="checkbox"]'), (input) => ({
            checkbox: input.getBoundingClientRect().toJSON(),
            row: input.labels[0].getBoundingClientRect().toJSON(),
          })),
        }));
        const measured = JSON.stringify(geometry);
        assert.equal(geometry.viewport, width, measured);
        assert.equal(geometry.documentWidth, width, measured);
        assert.equal(geometry.rows.length, names.length, measured);
        for (const { row, checkbox } of geometry.rows) {
          assert(row.left >= 0 && row.right <= width && row.height >= 40, measured);
          assert(Math.abs(row.width - geometry.group.width) <= 1, measured);
          assert(checkbox.width > 0 && checkbox.left >= row.left && checkbox.right < row.left + 40, measured);
        }
        assert(await testing.isChecked());
        await capture(page, `ai-settings-${width}`);
        await capture(page, `GB2-JNTCQF-topics-workbench-${index}-${width}`);
      }
      const saved = {
        provider: 'desktop',
        provider_defaults: { desktop: { model: 'fixture' } },
        guidance_topics: ['testing'],
      };
      await persistedAnalysis(page, settings, saved);
      assert(!requests.includes('/api/v1/review/analysis'));

      // A new visit shows the saved choices; an edit after it saves itself too, then is undone.
      await page.goto(url);
      await cancelInitialSource(page);
      await openSetting(page, 'AI Tools');
      await combo('Model').waitFor();
      assert.match(await combo('Model').textContent(), /fixture/u);
      await openSetting(page, 'Code Guidance');
      assert(await testing.isChecked());
      await testing.uncheck();
      await persistedAnalysis(page, settings, { ...saved, guidance_topics: [] });
      await testing.check();
      await persistedAnalysis(page, settings, saved);
      await button('Settings').click();
      await settingsDialog.waitFor({ state: 'hidden' });
      await button('Choose Comparison').click();
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
      // GB2-TG55Q5: wait for the guidance job before checking the rendered step.
      const result = await completeAnalysis(page, 'guidance', () => button('Code Guidance').click());
      assert.deepEqual(result.files.find(({ path }) => path === 'bundle.ts')?.analysis, {
        kind: 'guidance',
        overview: 'Guidance emphasized testing.',
        steps: [{ side: 'after', line: 1, text: 'Read the new value.' }],
      });
      await page.getByText('Line 1 · Read the new value.', { exact: true }).waitFor();
    },
    { provider: true },
  );
});

test(
  'saved reviews restore editable discussions after restart when the file leaves the diff',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(async (page, url, { repo }, _settings, restart) => {
      const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
      const comment = page.getByRole('textbox', { name: 'Comment', exact: true });
      async function openRepository(address) {
        await page.goto(address);
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
        await button('Open Comparison').click();
      }
      const savedReviewDialog = page.getByRole('dialog', { name: 'Saved Reviews', exact: true });
      await openRepository(url);
      await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
      await commentLine(page, 1).click();
      await comment.fill('Keep this discussion after the file is unchanged.');
      const created = page.waitForResponse(
        (response) =>
          response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'create',
      );
      await button('Add Comment').click();
      assert((await created).ok());
      await writeFile(join(repo, 'bundle.ts'), 'export const revision = 1;\n');

      await openRepository(await restart());
      await page.getByRole('treeitem', { name: /flow\.dot/ }).waitFor();
      assert.equal(await page.getByRole('treeitem', { name: /bundle\.ts/ }).count(), 0);
      await button('Share Feedback').click();
      await page.getByRole('menuitem', { name: 'Saved Reviews…', exact: true }).click();
      await savedReviewDialog.getByRole('button', { name: /^(?!Actions for).*review-/ }).click();
      await savedReviewDialog.getByRole('button', { name: 'bundle.ts', exact: true }).waitFor();
      for (const width of [1440, 940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await savedReviewDialog.getByRole('button', { name: 'bundle.ts', exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `saved-reviews-${width}`);
      }
      await savedReviewDialog.getByRole('button', { name: 'bundle.ts', exact: true }).click();
      await button(/Keep this discussion after the file is unchanged/).click();
      assert.equal(await comment.inputValue(), 'Keep this discussion after the file is unchanged.');
      await page.getByRole('status').filter({ hasText: 'This comment refers to an earlier version' }).waitFor();
      const edited = page.waitForResponse(
        (response) =>
          response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'apply',
      );
      await comment.fill('Edited after restart.');
      assert((await edited).ok());
    });
  },
);

test('HS2-42A696 saved reviews delete one confirmed review and keep the others', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }, settings, restart) => {
    const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
    const feedback = join(dirname(settings), 'feedback');
    const bundles = async () => (await readdir(feedback)).filter((name) => name.startsWith('review-'));
    const dialog = page.getByRole('dialog', { name: 'Saved Reviews', exact: true });
    async function openRepository(address) {
      await page.goto(address);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
    }
    async function createReview(text) {
      await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
      await commentLine(page, 1).click();
      await page.getByRole('textbox', { name: 'Comment', exact: true }).fill(text);
      const created = page.waitForResponse(
        (response) =>
          response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'create',
      );
      await button('Add Comment').click();
      assert((await created).ok());
    }
    async function openSaved() {
      await button('Share Feedback').click();
      await page.getByRole('menuitem', { name: 'Saved Reviews…', exact: true }).click();
    }
    await openRepository(url);
    await createReview('First saved review.');
    await openRepository(await restart());
    await createReview('Second saved review.');
    await openRepository(await restart());
    assert.equal((await bundles()).length, 2);

    await openSaved();
    const restore = dialog.getByRole('button', { name: /^(?!Actions for).*review-/ });
    const actions = dialog.getByRole('button', { name: /^Actions for review-/ });
    const confirmation = page.getByRole('alertdialog', { name: 'Delete Saved Review?', exact: true });
    await restore.first().waitFor();
    assert.equal(await restore.count(), 2);
    assert.equal(await actions.count(), 2, 'each review has its own overflow menu');
    await capture(page, 'saved-reviews-delete-list');

    // Delete… in a review's menu asks first; Cancel keeps both reviews.
    await actions.first().click();
    await page.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await confirmation.waitFor();
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `saved-reviews-delete-confirm-${width}`);
    }
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await restore.count(), 2);
    assert.equal((await bundles()).length, 2);

    // Confirming removes exactly that review.
    await actions.first().click();
    await page.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    const removed = page.waitForResponse((response) => response.url().endsWith('/saved/delete'));
    await confirmation.getByRole('button', { name: 'Delete Review', exact: true }).click();
    assert((await removed).ok());
    await confirmation.waitFor({ state: 'hidden' });
    await actions.first().waitFor();
    assert.equal(await actions.count(), 1);
    assert.equal((await bundles()).length, 1);
    await capture(page, 'saved-reviews-delete-after');

    // GB2-JBF9HY: the list has one header Close, and Escape also dismisses the modal.
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await restore.waitFor();
      assert.equal(await close.count(), 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `GB2-JBF9HY-saved-reviews-${index}-${width}`);
      if (width === 390) {
        await page.emulateMedia({ colorScheme: 'dark' });
        await capture(page, 'GB2-JBF9HY-saved-reviews-dark-390');
        await page.emulateMedia({ colorScheme: 'light' });
      }
    }
    await close.click();
    await dialog.waitFor({ state: 'hidden' });
    await openSaved();
    await restore.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await openSaved();

    // The remaining review still opens, and an open review offers no delete.
    await restore.click();
    await dialog.getByText('This comparison has an open review.').waitFor();
    assert.equal(await actions.count(), 0);
    assert.equal((await bundles()).length, 1);
  });
});

test(
  'HS2-Q3X4BX image comparison keeps its mode across files and falls back clearly when unsupported',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(async (page, url, _paths, settings) => {
      const media = join(dirname(settings), 'Media');
      await mkdir(media);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: media,
          windowsHide: true,
        });
      git('init', '-q', '--initial-branch=review');
      for (const name of ['a.svg', 'c.svg']) await writeFile(join(media, name), svg('#506b91'));
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
      for (const name of ['a.svg', 'b.svg', 'c.svg']) await writeFile(join(media, name), svg('#3b7c68'));
      git('add', 'b.svg');

      const button = (name) => page.getByRole('button', { name, exact: true });
      const mode = async (name) => (await button(name).getAttribute('aria-pressed')) === 'true';
      const notice = page.getByRole('status').filter({ hasText: 'is not available for this image' });
      const open = (name) => page.getByRole('treeitem', { name: new RegExp(`${name}`) }).click();
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(media);
      await button('Open Comparison').click();

      await open('a\\.svg');
      await button('Over and Under').click();
      assert(await mode('Over and Under'));
      await open('c\\.svg');
      await button('Over and Under').waitFor();
      assert(await mode('Over and Under'), 'a supported pair keeps the chosen orientation');
      assert.equal(await notice.count(), 0);

      await open('b\\.svg');
      await notice.waitFor();
      assert.equal(await button('Over and Under').count(), 0, 'an added image cannot be stacked');
      assert(await mode('Side by Side'), 'unsupported modes fall back to Side by Side');
      await capture(page, 'media-mode-fallback');

      await open('c\\.svg');
      await button('Over and Under').waitFor();
      assert(await mode('Over and Under'), 'the choice returns when the next pair supports it');
      assert.equal(await notice.count(), 0, 'the fallback notice is cleared');
      await button('Before Image').click();
      await open('b\\.svg');
      await notice.waitFor();
      assert(await mode('Side by Side'));
      await button('After Image').click();
      assert.equal(await notice.count(), 0, 'choosing a mode clears the notice');
      await open('a\\.svg');
      await button('Before Image').waitFor();
      assert(await mode('After Image'), 'the last explicit choice follows to the next file');
    });
  },
);

test('built workbench opens a Git difftool snapshot with relative clipboard only', { timeout: 60_000 }, async () => {
  await withWorkbench(
    async (page, url) => {
      await enableTextClipboard(page, url);
      await page.goto(url);
      await page.getByRole('heading', { name: 'after.txt', exact: true }).waitFor();
      await page.locator('.text-diff').getByText('after', { exact: true }).waitFor();
      assert.equal(await page.locator('.source-dialog:modal').count(), 0);
      const menu = await openFileActions(page);
      for (const action of ['Copy Absolute Path', 'Reveal in File Manager', 'Open in Default Editor']) {
        assert(await fileCommand(menu, action).isDisabled(), action);
      }
      await fileCommand(menu, 'Copy Relative Path').click();
      await page.getByRole('status').filter({ hasText: 'Relative path copied.' }).waitFor();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(copied, 'after.txt');
      await capture(page, 'workbench-difftool');
    },
    { launchArgs: ({ before, after }) => ['--difftool', before, after] },
  );
});

test(
  'GB2-PJDHH4 Mermaid compares and previews attachments offline in the built Workbench',
  { timeout: 60_000 },
  async () => {
    const flowBefore = 'flowchart LR\n Source[Old state] --> Completion[Review complete]';
    const flowAfter = 'flowchart LR\n Source[New state] --> Completion[Review complete]';
    const sequence =
      'sequenceDiagram\n participant Reviewer\n participant Workbench\n Reviewer->>Workbench: Preview diagram';
    await withWorkbench(
      async (page, url) => {
        const button = (name) => page.getByRole('button', { name, exact: true });
        const external = [];
        const assets = [];
        await page.context().route('**/*', (route) => {
          const target = new URL(route.request().url());
          if (target.origin === url || target.protocol === 'data:') {
            assets.push(target.pathname);
            return route.continue();
          }
          external.push(target.origin);
          return route.abort();
        });
        await page.goto(url);
        await page.getByRole('heading', { name: 'after.mmd', exact: true }).waitFor();
        await button('Render Diagram').waitFor();
        assert(!assets.some((path) => path.endsWith('.wasm')));
        const worker = page.waitForResponse((response) => /\/assets\/diagram-worker-.*\.js$/u.test(response.url()));
        const engine = page.waitForResponse((response) => response.url().endsWith('.wasm'));
        await button('Render Diagram').click();
        const script = await worker;
        assert.match(script.headers()['content-security-policy'], /wasm-unsafe-eval/u);
        assert((await engine).ok());
        const picture = page.locator('img[data-media-side="after"]');
        await picture.waitFor();
        await picture.evaluate((image) => image.decode());
        assert.match(decodeURIComponent(await picture.getAttribute('src')), /New state/u);
        for (const [index, width] of [1440, 940, 390, 1440].entries()) {
          await page.setViewportSize({ width, height: 900 });
          await picture.waitFor();
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          await capture(page, `GB2-PJDHH4-comparison-${index}-${width}`);
        }
        await button('Show Diagram Source').click();
        await page.locator('.text-diff').waitFor();

        await commentLine(page, 2).click();
        const inspector = page.getByRole('region', { name: 'Discussion' });
        await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Diagram evidence.');
        await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
        await button('Attach to Thread').waitFor();
        const attach = async (name, text) => {
          const response = page.waitForResponse(
            (reply) =>
              reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'attach',
          );
          await page
            .locator('input[type="file"]')
            .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
          assert((await response).ok());
        };
        await attach('sequence.mmd', sequence);
        await button('Preview sequence.mmd').click();
        const attachment = inspector.getByRole('img', { name: 'sequence.mmd', exact: true });
        await attachment.waitFor();
        await attachment.evaluate((image) => image.decode());
        assert.match(decodeURIComponent(await attachment.getAttribute('src')), /Workbench/u);
        await capture(page, 'GB2-PJDHH4-attachment-1440');
        await page.emulateMedia({ colorScheme: 'dark' });
        await attachment.waitFor();
        await capture(page, 'GB2-PJDHH4-attachment-dark-1440');
        await page.emulateMedia({ colorScheme: 'light' });

        const malformed = 'this diagram is malformed';
        await attach('invalid.mmd', malformed);
        await button('Preview invalid.mmd').click();
        await inspector.getByText(malformed, { exact: true }).waitFor();
        assert.equal(await inspector.getByRole('img', { name: 'invalid.mmd', exact: true }).count(), 0);
        const notice = await page.request.get(new URL('/notices/merman/THIRD_PARTY_NOTICES.md', url).href);
        assert(notice.ok());
        assert.match(await notice.text(), /Merman/u);
        assert.deepEqual(external, []);
      },
      {
        launchArgs: ({ before: fixture }) => {
          const scratch = dirname(fixture);
          const before = join(scratch, 'before.mmd');
          const afterPath = join(scratch, 'after.mmd');
          writeFileSync(before, flowBefore);
          writeFileSync(afterPath, flowAfter);
          return ['--difftool', before, afterPath];
        },
        environment: () => ({ GLASSBOX_CONTENT_RENDERER: '', GLASSBOX_MERMAID_EXECUTABLE: '' }),
      },
    );
  },
);

test(
  'GB2-E6WHK0 Graphviz renders comparison and attachment previews offline in Chromium and WebKit',
  { timeout: 60_000 },
  async () => {
    const graph = (label) =>
      `digraph { subgraph cluster_review { label="Review stage"; a [label=<<B>${label}</B>>,fontname=Courier]; } a -> b [label="inspect"]; }`;
    const attachment = 'graph { layout=neato; one [label="Reviewer"]; two [label="Workbench"]; one -- two [len=2.4]; }';
    const image = 'digraph { a[image="https://offline.invalid/graph.png"]; a -> b; }';
    await withWorkbench(
      async (page, url) => {
        const button = (name) => page.getByRole('button', { name, exact: true });
        const requests = [];
        const external = [];
        await page.context().route('**/*', (route) => {
          const address = new URL(route.request().url());
          if (address.origin === url || address.protocol === 'data:') {
            requests.push(address.pathname);
            return route.continue();
          }
          external.push(address.origin);
          return route.abort();
        });
        await page.goto(url);
        await page.getByRole('heading', { name: 'after.gv', exact: true }).waitFor();
        await button('Render Diagram').waitFor();
        assert(!requests.some((request) => request.includes('graphviz-renderer')));
        const module = page.waitForResponse((response) => /\/assets\/graphviz-renderer-.*\.js$/u.test(response.url()));
        await button('Render Diagram').click();
        assert((await module).ok());
        const after = page.locator('img[data-media-side="after"]');
        await after.waitFor();
        await after.evaluate((picture) => picture.decode());
        const output = decodeURIComponent(await after.getAttribute('src'));
        const beforeOutput = decodeURIComponent(
          await page.locator('img[data-media-side="before"]').getAttribute('src'),
        );
        assert.match(beforeOutput, />b<\/text>/u);
        assert.match(output, />b<\/text>/u);
        assert.match(output, /After graph/u);
        assert.match(output, /Review stage/u);
        assert.match(output, /Courier/u);
        assert.doesNotMatch(output, /DOCTYPE/u);
        assert(
          !requests.some((request) => request.includes('merman_wasm')),
          'Graphviz does not load the Mermaid engine',
        );
        for (const [index, width] of [1440, 940, 390, 1440].entries()) {
          await page.setViewportSize({ width, height: 900 });
          await after.waitFor();
          if (width === 390) await after.scrollIntoViewIfNeeded();
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          await capture(page, `GB2-E6WHK0-comparison-${index}-${width}`);
        }
        await button('Show Diagram Source').click();
        await page.locator('.text-diff').waitFor();
        const inspector = page.getByRole('region', { name: 'Discussion' });
        await commentLine(page, 1).click();
        await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Graphviz evidence.');
        await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
        await button('Attach to Thread').waitFor();

        const attach = async (name, content) => {
          const response = page.waitForResponse(
            (reply) =>
              reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'attach',
          );
          await page.locator('input[type="file"]').setInputFiles({
            name,
            mimeType: 'text/plain',
            buffer: Buffer.from(content),
          });
          assert((await response).ok());
        };
        await attach('neato.gv', attachment);
        await button('Preview neato.gv').click();
        const preview = inspector.getByRole('img', { name: 'neato.gv', exact: true });
        await preview.waitFor();
        await preview.evaluate((picture) => picture.decode());
        assert.match(decodeURIComponent(await preview.getAttribute('src')), /Reviewer/u);
        await page.emulateMedia({ colorScheme: 'dark' });
        await capture(page, 'GB2-E6WHK0-attachment-dark-1440');
        await attach('image.dot', image);
        await button('Preview image.dot').click();
        await inspector.getByText(image, { exact: true }).waitFor();
        assert.equal(await inspector.getByRole('img', { name: 'image.dot', exact: true }).count(), 0);
        assert.deepEqual(external, []);
        const notice = await page.request.get(new URL('/notices/graphviz/THIRD-PARTY-NOTICES.txt', url).href);
        assert(notice.ok());
        assert.match(await notice.text(), /Graphviz/iu);
      },
      {
        launchArgs: ({ before: fixture }) => {
          const folder = dirname(fixture);
          const before = join(folder, 'before.gv');
          const after = join(folder, 'after.gv');
          writeFileSync(before, graph('Before graph'));
          writeFileSync(after, graph('After graph'));
          return ['--difftool', before, after];
        },
        environment: () => ({ GLASSBOX_CONTENT_RENDERER: '', GLASSBOX_GRAPHVIZ_EXECUTABLE: '' }),
      },
    );
  },
);

test('diagram source toggle keeps adjacent review modes unchanged', { timeout: 60_000 }, async () => {
  await withWorkbench(
    async (page, url, paths) => {
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(paths.repo);
      await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
      await page.getByRole('treeitem', { name: /flow\.dot/ }).click();
      await page.getByRole('button', { name: 'Render Diagram', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('img[data-media-side="after"]')?.naturalWidth > 0);
      assert.equal(await page.evaluate(() => Reflect.has(window, 'diagramScriptRan')), false);
      await page.getByRole('button', { name: 'Show Diagram Source', exact: true }).click();
      assert.equal(
        await page.getByRole('button', { name: 'Risk Analysis', exact: true }).getAttribute('aria-pressed'),
        'false',
      );
      assert.equal(
        await page.getByRole('button', { name: 'Code Guidance', exact: true }).getAttribute('aria-pressed'),
        'false',
      );
      await page.locator('.text-diff').waitFor();
    },
    { renderer: true },
  );
});

test('GB2-8S4R03 cards show analysis and render diagrams independently', { timeout: 90_000 }, async () => {
  await withWorkbench(
    async (page, url, { repo }, settings) => {
      await mkdir(settings, { recursive: true });
      await writeFile(
        join(settings, 'settings.json'),
        JSON.stringify({ version: 1, appearance: 'system', analysis: { provider: 'desktop', model: 'fixture' } }),
      );
      await page.goto(url);
      const button = (name) => page.getByRole('button', { name, exact: true });
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
      const row = (name) => page.getByRole('treeitem', { name });
      await row(/bundle\.ts/u).click();
      await row(/flow\.dot/u).click({ modifiers: ['ControlOrMeta'] });
      await row(/long\.txt/u).click({ modifiers: ['ControlOrMeta'] });
      const bundle = page.getByRole('region', { name: 'bundle.ts', exact: true });
      const diagram = page.getByRole('region', { name: 'flow.dot', exact: true });
      const other = page.getByRole('region', { name: 'long.txt', exact: true });
      const render = diagram.getByRole('button', { name: 'Render Diagram', exact: true });
      await render.waitFor();
      assert.equal(await bundle.getByRole('button', { name: 'Render Diagram', exact: true }).count(), 0);

      await completeAnalysis(page, 'risk', () => button('Risk Analysis').click());
      await bundle.getByText('Risk Analysis · Check the changed behavior.', { exact: true }).waitFor();
      await completeAnalysis(page, 'guidance', () => button('Code Guidance').click());
      const firstStep = 'Line 1 · Read the new value.';
      await bundle.getByText(firstStep, { exact: true }).waitFor();
      await other.getByText(firstStep, { exact: true }).waitFor();
      await other.getByRole('button', { name: 'Next Guidance Step', exact: true }).click();
      await other.getByText('Line 2 · Check the following line.', { exact: true }).waitFor();
      await bundle.getByText(firstStep, { exact: true }).waitFor();
      await other.getByRole('button', { name: 'Previous Guidance Step', exact: true }).click();
      await other.getByText(firstStep, { exact: true }).waitFor();

      await render.click();
      const image = diagram.locator('img[data-media-side="after"]');
      await image.waitFor();
      assert(await image.evaluate((element) => element.decode().then(() => element.naturalWidth > 0)));
      await bundle.locator('.text-diff').waitFor();
      for (const width of [1440, 940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const source = diagram.getByRole('button', { name: 'Show Diagram Source', exact: true });
        const control = await source.boundingBox();
        assert(control !== null && control.width > 0 && control.x >= 0 && control.x + control.width <= width);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `GB2-8S4R03-diagram-${width}`);
      }
      await diagram.getByRole('button', { name: 'Show Diagram Source', exact: true }).click();
      await diagram.locator('.text-diff').waitFor();
      assert.equal(await image.count(), 0);
      await capture(page, 'GB2-8S4R03-analysis-1440');
    },
    { provider: true, renderer: true },
  );
});

test(
  'changed-file history restores scroll and discards forward visits when branching',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(async (page, url, paths) => {
      const button = (name) => page.getByRole('button', { name, exact: true });
      const select = (name) => page.getByRole('treeitem', { name }).click();
      const toolbar = page.locator('header[aria-label="Comparison"]');
      const paneSelector = '[data-workbench-main][aria-label="Comparison"] .text-diff';
      const scroller = page.locator(paneSelector);
      const longContent = page.locator('.text-diff').getByText('new 0', { exact: true });
      async function assertVisitOrder(name) {
        const heading = toolbar.getByRole('heading', { name, exact: true });
        await heading.waitFor();
        // GB2-PN1BAW: sample the three visible positions together as the responsive toolbar settles.
        const geometry = await heading.evaluate((title) => {
          const header = title.closest('header');
          const bounds = (selector) => header.querySelector(selector)?.getBoundingClientRect().toJSON();
          return {
            bar: header.getBoundingClientRect().toJSON(),
            previous: bounds('[data-action="review-history-back"]'),
            next: bounds('[data-action="review-history-forward"]'),
            title: title.getBoundingClientRect().toJSON(),
          };
        });
        const { bar, previous, next, title } = geometry;
        const observed = JSON.stringify(geometry);
        assert(previous?.width > 0 && next?.width > 0 && title?.width > 0, observed);
        assert(previous.left >= bar.left && title.right <= bar.right, observed);
        assert(previous.right <= next.left + 1 && next.right <= title.left + 1, observed);
        assert(Math.abs(previous.top - next.top) <= 1 && previous.top < title.bottom, observed);
        assert(title.top < previous.bottom, observed);
      }
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(paths.repo);
      await button('Open Comparison').click();
      await select(/long\.txt/);
      await longContent.waitFor();
      assert(await button('Previous File Visit').isDisabled());
      // HS2-533A50: the comparison scroll slot is the Workbench's public `mainPane.contentClassName`.
      const slot = page.locator('[data-workbench-main][aria-label="Comparison"] .review-comparison-scroll');
      assert.equal(await slot.count(), 1);
      assert.equal(await slot.locator('.text-diff').count(), 1);
      const previousTop = await scroller.evaluate(async (element) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        element.scrollTo({ top: 420, behavior: 'instant' });
        return element.scrollTop;
      });
      assert(previousTop > 300, `The comparison should scroll. Actual offset ${previousTop}`);
      await select(/bundle\.ts/);
      await page.getByRole('heading', { name: 'bundle.ts', exact: true }).waitFor();
      await button('Symbol Outline').waitFor();
      await assertVisitOrder('bundle.ts');
      await capture(page, 'GB2-PN1BAW-file-visits-1440-text');
      await button('Previous File Visit').click();
      await longContent.waitFor();
      await page.waitForFunction(({ selector, top }) => document.querySelector(selector)?.scrollTop === top, {
        selector: paneSelector,
        top: previousTop,
      });
      await page.keyboard.press('Alt+ArrowRight');
      await page.getByRole('heading', { name: 'bundle.ts', exact: true }).waitFor();
      await page.keyboard.press('Alt+ArrowLeft');
      await longContent.waitFor();
      await select(/flow\.dot/);
      assert(await button('Next File Visit').isDisabled());
      await button('Inline').waitFor();
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        await assertVisitOrder('flow.dot');
        assert.equal(await button('Previous File Visit').isEnabled(), true);
        assert.equal(await button('Next File Visit').isDisabled(), true);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `GB2-PN1BAW-file-visits-${width}-${index}`);
        await capture(page, `history-${width}`);
      }
      // HS2-533A50: without a text diff the Workbench's public slot is the scroll container itself.
      await page.setViewportSize({ width: 1440, height: 260 });
      await select(/mark\.svg/);
      await page.getByRole('heading', { name: 'mark.svg', exact: true }).waitFor();
      // The first restore of a visit returns the slot to its top, so scroll only once the image is on screen.
      await page.waitForFunction(
        () => document.querySelector('.review-comparison-scroll img[data-media-side]')?.naturalWidth > 0,
      );
      const slotTop = await slot.evaluate(async (element) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        element.scrollTo({ top: 60, behavior: 'instant' });
        return element.scrollTop;
      });
      assert(slotTop > 0, `The comparison slot should scroll. Actual offset ${slotTop}`);
      // GB2-XZ3H0G: returning to the changed image restores the slot offset although the image lays out late.
      await select(/bundle\.ts/);
      await page.getByRole('heading', { name: 'bundle.ts', exact: true }).waitFor();
      // The held style keeps the images out of layout, as a slow decode does, until the test releases them.
      const hold = await page.addStyleTag({ content: '.review-comparison-scroll > * { display: none !important; }' });
      await button('Previous File Visit').click();
      await page.getByRole('heading', { name: 'mark.svg', exact: true }).waitFor();
      // The image element exists once the content is ready, so the restore runs within the next frames.
      await page.locator('.review-comparison-scroll img[data-media-side]').first().waitFor({ state: 'attached' });
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          ),
      );
      await hold.evaluate((element) => {
        element.remove();
      });
      await page.waitForFunction(
        (top) =>
          document.querySelector('[data-workbench-main][aria-label="Comparison"] .review-comparison-scroll')
            ?.scrollTop === top,
        slotTop,
      );
      await page.setViewportSize({ width: 1440, height: 900 });
      await button('Change').click();
      await button('Open Comparison').click();
      await page.getByRole('heading', { name: 'Review', exact: true }).waitFor();
      assert(await button('Previous File Visit').isDisabled());
    });
  },
);

test(
  'GB2-TKS6TB shows real plugin previews for comparison sides and discussion attachments',
  { timeout: 90_000 },
  async () => {
    let executable;
    await withWorkbench(
      async (page, url, { repo }) => {
        const binaryPath = join(repo, 'drawing.psd');
        let previewRequests = 0;
        page.on('request', (request) => {
          if (request.url().endsWith('/api/v1/review/renderer-preview')) previewRequests += 1;
        });
        await writeFile(binaryPath, Buffer.from([0, 255, 16]));
        const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo });
        git('add', 'drawing.psd');
        git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'add drawing');
        await writeFile(binaryPath, 'bad-preview');
        await writeFile(join(repo, 'long.txt'), 'attachment-note');

        const setting = (path, data) => page.request.put(new URL('/api/v1/settings/' + path, url).href, { data });
        assert((await setting('renderer-registration/synthetic', { name: 'Preview Fixture', executable })).ok());
        for (const file_type of ['.psd', '.txt']) {
          assert((await setting('renderer-association', { file_type, renderer: 'synthetic' })).ok());
        }
        await page.goto(url);
        const button = (name) => page.getByRole('button', { name, exact: true });
        const file = (name) => page.getByRole('treeitem', { name });
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
        await button('Open Comparison').click();
        await file(/drawing\.psd/u).click();
        const showBefore = button('Show Before Plugin Preview');
        await showBefore.waitFor();
        assert.equal(previewRequests, 0, 'the file response already indicates preview availability');
        await showBefore.click();
        const before = page.getByRole('img', { name: 'Before image', exact: true });
        await before.waitFor();
        assert(await before.evaluate((element) => element.decode().then(() => element.naturalWidth > 0)));
        assert.match(await before.getAttribute('src'), /^data:image\/svg\+xml;base64,/u);
        assert.equal(previewRequests, 2, 'one revision check and one render request');
        await button('Show After Plugin Preview').click();
        await page.getByText('Plugin Preview Unavailable', { exact: true }).waitFor();
        await before.waitFor();
        await page.getByText('Binary File Changed', { exact: true }).waitFor();
        await button('Hide Before Plugin Preview').click();
        await before.waitFor({ state: 'detached' });

        await file(/long\.txt/u).click({ modifiers: ['ControlOrMeta'] });
        const textCard = page.getByRole('region', { name: 'long.txt', exact: true });
        await textCard.getByRole('button', { name: 'Show After Plugin Preview', exact: true }).click();
        await textCard.getByRole('img', { name: 'After image', exact: true }).waitFor();
        await textCard.getByText('attachment-note', { exact: true }).waitFor();
        for (const width of [1440, 940, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForFunction((viewport) => {
            const main = document.querySelector('[data-workbench-main]')?.getBoundingClientRect();
            if (main === undefined) return false;
            if (viewport === 390) return main.left < 1 && main.right > viewport - 1;
            if (viewport === 940) return main.left > 200 && main.right > viewport - 1;
            return main.left > 200 && main.right < viewport - 250;
          }, width);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          await capture(page, `GB2-TKS6TB-comparison-${width}`);
        }
        await page.emulateMedia({ colorScheme: 'dark' });
        await capture(page, 'GB2-TKS6TB-comparison-dark-1440');
        await page.emulateMedia({ colorScheme: 'light' });
        await file(/bundle\.ts/u).click();
        await commentLine(page, 1).click();
        const inspector = page.getByRole('region', { name: 'Discussion' });
        await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Synthetic report.');
        await button('Add Comment').click();
        await button('Attach to Thread').waitFor();
        const saved = page.waitForResponse(
          (response) =>
            response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'attach',
        );
        await page.locator('input[type="file"]').setInputFiles({
          name: 'report.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('attachment-note'),
        });
        assert((await saved).ok());
        await button('Show Plugin Preview for report.txt').click();
        await inspector.getByRole('img', { name: 'report.txt image', exact: true }).waitFor();
        await capture(page, 'GB2-TKS6TB-attachment-1440');
        await button('Hide Plugin Preview for report.txt').click();
        await inspector.getByRole('img', { name: 'report.txt image', exact: true }).waitFor({ state: 'detached' });
      },
      {
        environment: ({ scratch }) => {
          executable = join(scratch, `preview-fixture${process.platform === 'win32' ? '.exe' : ''}`);
          if (!existsSync(executable)) {
            const fixture = join(root, 'crates', 'glassbox-server', 'tests', 'fixtures', 'image_renderer.rs');
            execFileSync('rustc', ['--cfg', 'renderer_fixture_image_only', fixture, '-o', executable], {
              windowsHide: true,
            });
          }
          return {};
        },
      },
    );
  },
);

test(
  'GB2-T6MTGV displays static documents in isolated comparison and attachment frames',
  { timeout: 90_000 },
  async () => {
    let executable;
    await withWorkbench(
      async (page, url, { repo }) => {
        const report = join(repo, 'drawing.report');
        await writeFile(report, Buffer.from([0, 255, 16]));
        const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo });
        git('add', 'drawing.report');
        git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'add report');
        await writeFile(report, 'invalid-html');
        await writeFile(join(repo, 'long.txt'), 'quarterly report');

        const setting = (path, data) => page.request.put(new URL('/api/v1/settings/' + path, url).href, { data });
        assert(
          (await setting('renderer-registration/static-report', { name: 'Static Report Fixture', executable })).ok(),
        );
        for (const file_type of ['.report', '.txt']) {
          assert((await setting('renderer-association', { file_type, renderer: 'static-report' })).ok());
        }
        let attemptedExternal = 0;
        await page.route('https://preview.example.invalid/**', (route) => {
          attemptedExternal += 1;
          return route.abort();
        });

        async function assertDocument(surface, title) {
          const activeUrl = page.url();
          const selector = `iframe[title="${title}"]`;
          const frame = surface.locator(selector);
          await frame.waitFor({ state: 'visible' });
          assert.equal(await frame.getAttribute('sandbox'), '');
          assert.equal(await frame.getAttribute('referrerpolicy'), 'no-referrer');
          const contents = surface.frameLocator(selector);
          const heading = contents.getByRole('heading', { name: 'Static report', exact: true });
          assert.equal(await heading.evaluate((element) => element.ownerDocument.defaultView.origin), 'null');
          await contents.getByRole('table', { name: 'Totals', exact: true }).waitFor();
          assert.equal(await contents.getByRole('cell', { name: 'North', exact: true }).count(), 1);
          const graphic = contents.getByRole('img', { name: 'Embedded sample', exact: true });
          assert(await graphic.evaluate((element) => element.decode().then(() => element.naturalWidth > 0)));
          await contents.getByAltText('External fixture', { exact: true }).waitFor({ state: 'hidden' });
          assert.equal(
            await contents.locator('script, a[href], form, meta[http-equiv="refresh"], [src^="http"]').count(),
            0,
          );
          await contents.getByText('External reference', { exact: true }).click();
          assert.equal(attemptedExternal, 0);
          assert.equal(page.context().pages().length, 1);
          assert.equal(page.url(), activeUrl);
          return frame;
        }
        await page.goto(url);
        const button = (name) => page.getByRole('button', { name, exact: true });
        const file = (name) => page.getByRole('treeitem', { name });
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
        await button('Open Comparison').click();
        await file(/drawing\.report/u).click();
        await button('Show Before Plugin Preview').click();
        const before = await assertDocument(page, 'Before document preview');
        await button('Show After Plugin Preview').click();
        await page.getByText('Plugin Preview Unavailable', { exact: true }).waitFor();
        await before.waitFor({ state: 'visible' });
        await page.getByText('Binary File Changed', { exact: true }).waitFor();

        await file(/long\.txt/u).click({ modifiers: ['ControlOrMeta'] });
        const card = page.getByRole('region', { name: 'long.txt', exact: true });
        await card.getByRole('button', { name: 'Show After Plugin Preview', exact: true }).click();
        const textDocument = await assertDocument(card, 'After document preview');
        await card.getByText('quarterly report', { exact: true }).waitFor();
        for (const width of [1440, 940, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await page.waitForFunction((viewport) => {
            const main = document.querySelector('[data-workbench-main]')?.getBoundingClientRect();
            if (main === undefined) return false;
            if (viewport === 390) return main.left < 1 && main.right > viewport - 1;
            if (viewport === 940) return main.left > 200 && main.right > viewport - 1;
            return main.left > 200 && main.right < viewport - 250;
          }, width);
          const bounds = await textDocument.boundingBox();
          assert(bounds !== null && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= width);
          await capture(page, `GB2-T6MTGV-static-document-${width}`);
        }
        await page.emulateMedia({ colorScheme: 'dark' });
        await capture(page, 'GB2-T6MTGV-static-document-dark-1440');
        await page.emulateMedia({ colorScheme: 'light' });
        await card.getByRole('button', { name: 'Hide After Plugin Preview', exact: true }).click();
        await textDocument.waitFor({ state: 'detached' });
        await card.getByText('quarterly report', { exact: true }).waitFor();

        await file(/bundle\.ts/u).click();
        await commentLine(page, 1).click();
        const inspector = page.getByRole('region', { name: 'Discussion' });
        await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Synthetic report.');
        await button('Add Comment').click();
        await button('Attach to Thread').waitFor();
        const saved = page.waitForResponse(
          (response) =>
            response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'attach',
        );
        await page.locator('input[type="file"]').setInputFiles({
          name: 'report.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('quarterly attachment'),
        });
        assert((await saved).ok());
        await button('Show Plugin Preview for report.txt').click();
        await assertDocument(inspector, 'report.txt document preview');
        await capture(page, 'GB2-T6MTGV-static-attachment-1440');
        assert.equal(attemptedExternal, 0);
      },
      {
        environment: ({ scratch }) => {
          executable = join(scratch, `static-preview-fixture${process.platform === 'win32' ? '.exe' : ''}`);
          const fixture = join(root, 'crates', 'glassbox-server', 'tests', 'fixtures', 'html_renderer.rs');
          execFileSync('rustc', [fixture, '-o', executable], { windowsHide: true });
          return {};
        },
      },
    );
  },
);

// HS2-3G613V: attachments preview only when the host verifies them, and open externally only on request.
test(
  'HS2-3G613V attachments preview safely, refuse unsupported files and open externally on request',
  { timeout: 90_000 },
  async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAGAAAAA4CAIAAACNJ2r1AAAAfklEQVR42u3ZQQ0AIAwDwElECZqQwxsHOJmJkSzkkgro7tnFmKsk+9ySdOsTgAABAgQIECBAgAABAgQIUDugXw+r6gMIECBAgAABAgQIECBAgAD1AzJ32IMAAQIECBAgQIAAAQIECJDfvD0IECBAgAABAgQIECBAgAABetonAb5KaNnzVwUHAAAAAElFTkSuQmCC',
      'base64',
    );
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
    let log = '';
    await withWorkbench(
      async (page, url, { repo }) => {
        const button = (name) => page.getByRole('button', { name, exact: true });
        const inspector = page.getByRole('region', { name: 'Discussion' });
        await page.goto(url);
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
        await button('Open Comparison').click();
        await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
        await commentLine(page, 1).click();
        await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Attachments.');
        await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
        await button('Attach to Thread').waitFor();
        const files = page.locator('input[type="file"]');
        const attach = async (name, mimeType, buffer) => {
          const saved = page.waitForResponse(
            (response) =>
              response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'attach',
          );
          await files.setInputFiles({ name, mimeType, buffer });
          assert((await saved).ok());
        };
        await attach('shot.png', 'image/png', png);
        await attach('notes.pdf', 'application/pdf', pdf);
        await attach('renamed.jpg', 'image/jpeg', png);
        await attach('notes.txt', 'text/plain', Buffer.from('plain'));

        // A verified image shows a real thumbnail decoded from the host's bytes.
        const thumbnail = inspector.getByRole('img', { name: 'shot.png', exact: true });
        await thumbnail.waitFor();
        await page.waitForFunction(() => document.querySelector('img[alt="shot.png"]')?.naturalWidth > 0);
        assert.match(await thumbnail.getAttribute('src'), /^blob:/u);
        assert.equal(await thumbnail.getAttribute('data-expanded'), 'false');
        await button('Enlarge shot.png').click();
        assert.equal(await thumbnail.getAttribute('data-expanded'), 'true');
        await button('Shrink shot.png').click();
        assert.equal(await thumbnail.getAttribute('data-expanded'), 'false');

        // A PDF shows only when asked, as an embedded document or, where the engine cannot, a clear fallback.
        assert.equal(await inspector.locator('object[type="application/pdf"]').count(), 0);
        await button('Preview notes.pdf').click();
        await page.waitForFunction(
          () =>
            document.querySelector('object[type="application/pdf"]') !== null ||
            document.body.textContent.includes('cannot show PDF previews'),
        );
        await button('Shrink notes.pdf').click();

        // A renamed image and a text file are not verified: no preview, no open action.
        assert.equal(await inspector.getByText('Preview unavailable for this file type.').count(), 2);
        for (const name of ['renamed.jpg', 'notes.txt']) {
          assert.equal(await button(`Open ${name} Externally`).count(), 0, name);
        }
        assert.equal(await inspector.getByRole('img', { name: 'renamed.jpg' }).count(), 0);

        // Opening is explicit and hands the platform a private copy under a generated name.
        assert.equal(
          await page.locator('[role="status"]', { hasText: 'Opened in the default application.' }).count(),
          0,
        );
        await button('Open shot.png Externally').click();
        await page.locator('[role="status"]', { hasText: 'Opened in the default application.' }).waitFor();
        // The opener stand-in records the launch; wait on the log rather than a fixed delay.
        let lines = [];
        for (let attempt = 0; attempt < 200 && lines.length === 0; attempt += 1) {
          lines = existsSync(log) ? (await readFile(log, 'utf8')).split('\n').filter(Boolean) : [];
          if (lines.length === 0) await delay(25);
        }
        assert.equal(lines.length, 1, 'only the verified image was handed to the opener');
        const [launched, size] = lines[0].split('\t');
        assert.match(basename(launched), /^attachment-\d+\.png$/u);
        assert.equal(Number(size), png.length);
        for (const width of [1440, 940, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await capture(page, `attachments-${width}`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });

        // A preview the host no longer has reports it instead of leaving a spinner.
        await page.route('**/api/v1/review/discussion/attachment', (route) => route.fulfill({ status: 404, body: '' }));
        await attach('late.png', 'image/png', png);
        await inspector.getByText('This attachment could not be previewed.').waitFor();
        await page.unroute('**/api/v1/review/discussion/attachment');
      },
      {
        environment: ({ scratch }) => {
          const opener = join(scratch, `attachment-opener${process.platform === 'win32' ? '.exe' : ''}`);
          if (!existsSync(opener)) {
            const fixture = join(root, 'crates', 'glassbox-server', 'tests', 'fixtures', 'attachment_opener.rs');
            execFileSync('rustc', [fixture, '-o', opener], { windowsHide: true });
          }
          log = join(scratch, 'opened.log');
          return { GLASSBOX_ATTACHMENT_OPENER: opener, GLASSBOX_OPENER_LOG: log };
        },
      },
    );
  },
);

test('GB2-XKXKJ7 Review Storage applies validated retention only after confirmation', { timeout: 45_000 }, async () => {
  await withWorkbench(async (page, url) => {
    await page.goto(url);
    await cancelInitialSource(page);
    const view = await openSetting(page, 'Review Storage');
    const selector = view.getByRole('combobox', { name: 'Keep Saved Reviews', exact: true });
    const apply = view.getByRole('button', { name: /^Apply Retention/u });
    const confirmation = page.getByRole('alertdialog', { name: 'Apply Automatic Retention?', exact: true });
    const select = async (name) => {
      await selector.click();
      await view.getByRole('option', { name, exact: true }).click();
    };
    const limit = (name) => view.getByRole('spinbutton', { name, exact: true });
    const response = (method) =>
      page.waitForResponse(
        (reply) => reply.url().endsWith('/api/v1/feedback/storage/retention') && reply.request().method() === method,
      );

    await limit('Number of Reviews').waitFor();
    assert.equal(await limit('Number of Reviews').inputValue(), '50');
    assert(await apply.isDisabled());
    await select('Keep for a Number of Days');
    const days = limit('Number of Days');
    await days.fill('0');
    assert(await apply.isDisabled());
    await days.fill('12');
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await days.click({ trial: true });
      assert.equal(await days.inputValue(), '12');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `GB2-XKXKJ7-retention-${index}-${width}`);
    }
    if (captures) {
      await page.setViewportSize({ width: 2048, height: 1128 });
      await days.click({ trial: true });
      await capture(page, 'GB2-XKXKJ7-retention-2048');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.setViewportSize({ width: 390, height: 900 });
    }
    await apply.click();
    await confirmation.waitFor();
    await confirmation.getByText(/Copied AI instructions/).waitFor();
    await capture(page, 'GB2-XKXKJ7-retention-dark-confirmation-390');
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await days.inputValue(), '12');
    await apply.click();
    const saved = response('PUT');
    await confirmation.getByRole('button', { name: 'Apply Retention', exact: true }).click();
    const reply = await saved;
    assert(reply.ok());
    assert.deepEqual(reply.request().postDataJSON(), { policy: { kind: 'days', days: 12 }, confirmed: true });
    await view.getByText('Retention Updated', { exact: true }).waitFor();
    await closeSettings(view);
    await openSetting(page, 'Review Storage');
    await days.waitFor();
    assert.equal(await days.inputValue(), '12');
    await select('Keep Until Cleared');
    const manual = response('PUT');
    await apply.click();
    assert((await manual).ok());
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await days.count(), 0);
  });
});

// Review Storage uses a dedicated category and a modal confirmation for destructive actions.
test(
  'GB2-9RC6EJ Review Storage shows saved-review counts, confirms each cleanup scope, and keeps open reviews',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const button = (name) => page.getByRole('button', { name, exact: true });
      const dialog = page.locator('.settings-view');
      const confirmation = page.getByRole('alertdialog', { name: /^Clear (All Saved|Saved Project) Reviews\?$/u });
      await page.goto(url);
      await cancelInitialSource(page);
      const clearAll = dialog.getByRole('button', { name: 'Clear All', exact: true });
      await openSetting(page, 'Review Storage');
      await dialog.getByText('0 B · 0 reviews', { exact: true }).waitFor();
      assert(await clearAll.isDisabled());
      await closeSettings(dialog);
      await button('Choose Comparison').click();
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
      await commentLine(page, 1).click();
      const inspector = page.getByRole('region', { name: 'Discussion' });
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Storage check.');
      const created = page.waitForResponse(
        (response) =>
          response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'create',
      );
      await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
      assert((await created).ok());

      await openSetting(page, 'Review Storage');
      await dialog.getByText('Saved Reviews', { exact: true }).waitFor();
      await dialog.getByText('By Project', { exact: true }).waitFor();
      const totals = dialog.getByText(/^\d+(\.\d+)? \w+ · 1 review$/);
      assert.equal(await totals.count(), 2);
      const refresh = dialog.locator('header').getByRole('button', { name: 'Refresh', exact: true });
      assert.equal(await refresh.locator('svg').count(), 1); // GB2-9F0ZA7
      const refreshed = page.waitForResponse((response) => response.url().endsWith('/api/v1/feedback/storage'));
      await refresh.click();
      assert((await refreshed).ok());
      // GB2-SWK512: rows name the project; the full location is under Project locations with Copy Path.
      await dialog.getByText('Project locations', { exact: true }).click();
      await dialog.getByRole('button', { name: 'Copy Path of Fieldnotes', exact: true }).waitFor();
      assert.match(await dialog.locator('text=/Fieldnotes$/').last().innerText(), /Fieldnotes$/u);
      await dialog.getByText('Project locations', { exact: true }).click();
      for (const width of [1440, 940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await dialog.getByRole('combobox', { name: 'Keep Saved Reviews', exact: true }).waitFor();
        await page.evaluate(() => document.fonts.ready);
        await clearAll.click({ trial: true });
        assert.equal(await dialog.locator('footer').count(), 0);
        // GB2-ZKBF9Y: sample both boxes in one layout after the responsive change has settled.
        const boxes = await totals
          .first()
          .or(clearAll)
          .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON()));
        assert.equal(boxes.length, 2);
        const [summaryBox, clearAllBox] = boxes;
        const geometry = `at ${width}px (${JSON.stringify(boxes)})`;
        assert(summaryBox.width > 0 && clearAllBox.width > 0, `Both summary controls fit ${geometry}`);
        assert(summaryBox.right < clearAllBox.left, `Clear All follows the total ${geometry}`);
        assert(
          Math.abs(summaryBox.y + summaryBox.height / 2 - clearAllBox.y - clearAllBox.height / 2) <= 1,
          `GB2-807KF5: the total and its Clear All action share a row ${geometry}`,
        );
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `GB2-9RC6EJ-storage-${width}`);
      }
      if (captures) {
        await page.setViewportSize({ width: 2048, height: 1128 });
        await clearAll.click({ trial: true });
        await capture(page, 'GB2-9RC6EJ-storage-2048');
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.setViewportSize({ width: 940, height: 900 });
        await clearAll.click({ trial: true });
        await capture(page, 'GB2-9RC6EJ-storage-dark-940');
        await page.emulateMedia({ colorScheme: 'light' });
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      await dialog.getByRole('button', { name: /^Clear Fieldnotes/ }).click();
      await confirmation.getByText('Clear Saved Project Reviews?', { exact: true }).waitFor();
      await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
      await dialog.getByText('Saved Reviews', { exact: true }).waitFor();
      await clearAll.click();
      await confirmation.getByText('Clear All Saved Reviews?', { exact: true }).waitFor();
      assert.equal(await confirmation.getByRole('button', { name: 'Refresh', exact: true }).count(), 0);
      await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
      await totals.first().waitFor();
      await clearAll.click();
      await confirmation.getByText('Clear All Saved Reviews?', { exact: true }).waitFor();
      await assertDialogInset(
        confirmation,
        'Copied AI instructions for deleted reviews will stop working. Reviews open in Glassbox are kept.',
      );
      await capture(page, 'GB2-9RC6EJ-confirmation-1440');
      await confirmation.getByRole('button', { name: 'Clear Saved Reviews', exact: true }).click();
      await dialog.getByText('Open Reviews Kept', { exact: true }).waitFor();
      await closeSettings(dialog);
      await openSetting(page, 'Review Storage');
      await dialog.waitFor();
      await page.goBack();
      await dialog.waitFor({ state: 'hidden' });
    });
  },
);

test('GB2-EDHX7F shows the labeled primary Share Feedback action at the right end of the footer', async () => {
  await withWorkbench(async (page, url, { repo }) => {
    await page.setViewportSize({ width: 2048, height: 1068 });
    await page.goto(url);
    await cancelInitialSource(page);
    const footer = page.locator('footer[aria-label="Review Actions"]');
    const share = footer.getByRole('button', { name: 'Share Feedback', exact: true });
    const label = share.getByText('Share Feedback', { exact: true });
    const menu = page.getByRole('menu', { name: 'Share Feedback', exact: true });
    await share.waitFor();
    assert(await share.isDisabled());
    await capture(page, 'GB2-EDHX7F-unavailable-2048');

    await page.getByRole('button', { name: 'Choose Comparison', exact: true }).click();
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await page.getByRole('treeitem', { name: /bundle\.ts/u }).click();
    await page.getByRole('heading', { name: 'bundle.ts', exact: true }).waitFor();
    await page.locator('.text-diff').waitFor();
    for (const [state, width, height] of [
      ['wide', 2048, 1068],
      ['medium', 940, 900],
      ['compact', 390, 900],
      ['restored', 2048, 1068],
    ]) {
      await page.setViewportSize({ width, height });
      await page.mouse.move(0, 0);
      await label.waitFor();
      const trigger = await share.boundingBox();
      const visibleLabel = await label.boundingBox();
      assert(trigger && visibleLabel && visibleLabel.width > 20 && visibleLabel.height > 8);
      const { right, inset } = await footer.evaluate((element) => ({
        right: element.getBoundingClientRect().right,
        inset: Number.parseFloat(getComputedStyle(element).paddingInlineEnd),
      }));
      assert(right - trigger.x - trigger.width >= -1 && right - trigger.x - trigger.width <= inset + 8);
      const background = await share.evaluate((element) => getComputedStyle(element).backgroundColor);
      assert.notEqual(background, 'rgba(0, 0, 0, 0)');
      await capture(page, `GB2-EDHX7F-${state}-${width}`);

      if (state === 'wide') await share.click();
      else await share.press('Enter');
      await menu.waitFor();
      await menu.getByRole('menuitem', { name: 'Copy AI Instruction', exact: true }).waitFor();
      await menu.getByRole('menuitem', { name: /Send to Hot Sheet 2/u }).waitFor();
      await menu.getByRole('menuitem', { name: /Saved Reviews/u }).waitFor();
      const popup = await menu.boundingBox();
      assert(popup && popup.x >= 0 && popup.x + popup.width <= width + 1 && popup.y >= 0);
      assert(popup.y + popup.height <= trigger.y + 1);
      await capture(page, `GB2-EDHX7F-menu-${state}-${width}`);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      assert(await share.evaluate((element) => element === document.activeElement));

      if (state === 'compact') {
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches);
        await share.press('Enter');
        await menu.waitFor();
        await capture(page, 'GB2-EDHX7F-menu-dark-390');
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden' });
        await page.emulateMedia({ colorScheme: 'light' });
      }
    }
  });
});

test('Send to Hot Sheet 2 opens as one dialog with its sections and closes', { timeout: 60_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const button = (name) => page.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog', { name: 'Send to Hot Sheet 2' });
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await button('Open Comparison').click();
    await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
    await button('Share Feedback').click();
    await page.getByRole('menuitem', { name: /Send to Hot Sheet 2/ }).click();
    for (const heading of ['Hot Sheet Project', 'Ticket', 'Review', 'Included Feedback']) {
      await dialog.getByText(heading, { exact: true }).waitFor();
    }
    await dialog.getByRole('textbox', { name: 'Title', exact: true }).waitFor();
    // GB2-8JB784: nothing was sent, so nothing failed; the missing project names itself, the disabled button says
    // why, and the empty feedback says what to do next.
    await dialog.getByText('None chosen', { exact: true }).waitFor();
    await dialog.getByText(/for this project\. Use Change Project to choose one\./u).waitFor();
    await dialog.getByText('Choose a Hot Sheet project first.', { exact: true }).waitFor();
    await dialog
      .getByText('No feedback has been recorded yet. Add a comment on a line in the diff to include it.', {
        exact: true,
      })
      .waitFor();
    assert.equal(await dialog.getByRole('alert').count(), 0, 'no failure is reported before an attempt');
    assert.equal(await dialog.getByText('Could Not Send Feedback').count(), 0);
    assert(await button('Create Ticket').isDisabled());
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).waitFor();
      await assertDialogInset(dialog, 'Hot Sheet Project');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `export-${width}`);
    }
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  });
});

test(
  'GB2-EZ11TB the export picker uses recent and searched tickets from the selected project',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(
      async (page, url, { repo }) => {
        const store = `${repo}.hs2`;
        await mkdir(store);
        await writeFile(join(store, 'hotsheet-store.json'), '{}');
        await page.goto(url);
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
        await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
        await page.getByRole('treeitem', { name: /bundle\.ts/ }).click();
        await page.getByRole('button', { name: 'Share Feedback', exact: true }).click();
        await page.getByRole('menuitem', { name: /Send to Hot Sheet 2/ }).click();
        const dialog = page.getByRole('dialog', { name: 'Send to Hot Sheet 2' });
        await dialog.getByText('Fieldnotes.hs2', { exact: true }).waitFor();
        await dialog.getByRole('button', { name: 'Add to Existing Ticket', exact: true }).click();
        const field = dialog.getByRole('textbox', { name: 'Ticket', exact: true });
        const recent = dialog.getByRole('button', { name: 'Recent', exact: true });
        const recentTicket = page.getByRole('menuitem', { name: /Make review bundle writes atomic/ });
        const submit = dialog.getByRole('button', { name: 'Add to Ticket', exact: true });
        const layouts = [
          [1440, 'modal'],
          [940, 'modal'],
          [390, 'fullscreen'],
          [1440, 'modal'],
        ];
        async function resizePicker(width, presentation) {
          await page.setViewportSize({ width, height: 900 });
          const presented = dialog.and(page.locator(`dialog[data-presentation="${presentation}"]`));
          await presented.waitFor();
          return presented;
        }
        for (const [index, [width, presentation]] of layouts.entries()) {
          const presented = await resizePicker(width, presentation);
          // GB2-XF7QG5: the resize and Kerf presentation update can straddle locator calls.
          const geometry = await presented.evaluate((form) => ({
            viewportWidth: window.innerWidth,
            presentation: form.dataset.presentation,
            input: form.querySelector('input[name="export-reference"]')?.getBoundingClientRect().toJSON(),
            trigger: form.querySelector('[data-export-recent] button')?.getBoundingClientRect().toJSON(),
          }));
          const { input, trigger } = geometry;
          assert(input && trigger, JSON.stringify(geometry));
          const gap = trigger.left - input.right;
          const measured = JSON.stringify({ width, ...geometry, gap });
          assert.equal(geometry.viewportWidth, width, measured);
          assert(input.width > 200 && trigger.width > 65 && gap >= 0 && gap < 24, measured);
          assert(input.top < trigger.bottom && trigger.top < input.bottom, measured);
          assert(input.left >= 0 && trigger.right <= width, measured);
          await recent.click();
          await recentTicket.waitFor();
          assert.equal(await page.getByRole('menuitem', { name: /Verify the release guide/ }).count(), 0);
          const item = await recentTicket.boundingBox();
          assert(item && item.x >= 0 && item.x + item.width <= width);
          await capture(page, `GB2-EZ11TB-recent-${index}-${width}`);
          await page.keyboard.press('End');
          const last = page.getByRole('menuitem', { name: /Review sample 0/ });
          assert(await last.evaluate((entry) => document.activeElement === entry));
          const end = await last.boundingBox();
          assert(end && end.y >= 0 && end.y + end.height <= 900);
          await page.keyboard.press('Escape');
          await recentTicket.waitFor({ state: 'hidden' });
        }
        await recent.click();
        await recentTicket.click();
        assert.equal(await field.inputValue(), 'FN-4QX8M2');
        assert(await submit.isEnabled());

        await field.fill('release guide');
        const result = dialog.getByRole('button', { name: /Verify the release guide/ });
        await result.waitFor();
        assert(await submit.isDisabled());
        for (const [width, presentation] of layouts) {
          const presented = await resizePicker(width, presentation);
          const visibleResult = result.and(presented.getByRole('button'));
          await visibleResult.waitFor();
          assert.equal(await field.inputValue(), 'release guide');
          const { row, viewportWidth } = await visibleResult.evaluate((item) => ({
            row: item.getBoundingClientRect().toJSON(),
            viewportWidth: window.innerWidth,
          }));
          const measured = JSON.stringify({ width, presentation, viewportWidth, row });
          assert.equal(viewportWidth, width, measured);
          assert(row.width > 0 && row.left >= 0 && row.right <= width, measured);
          await capture(page, `GB2-EZ11TB-search-${width}`);
          if (width === 390) {
            await page.emulateMedia({ colorScheme: 'dark' });
            await result.waitFor();
            await capture(page, 'GB2-EZ11TB-search-dark-390');
            await page.emulateMedia({ colorScheme: 'light' });
          }
        }
        await result.focus();
        await page.keyboard.press('Enter');
        assert.equal(await field.inputValue(), 'FN-7RX6CA');
        assert(await field.evaluate((input) => input === document.activeElement));
        assert(await submit.isEnabled());

        await field.fill('there is no such title');
        await dialog.getByText('No Matching Tickets', { exact: true }).waitFor();
        await field.fill('https://example.invalid/tickets/FN-7RX6CA');
        assert(await submit.isEnabled(), 'pasted direct references keep their existing behavior');
        await dialog.getByRole('button', { name: 'New Ticket', exact: true }).click();
        await field.waitFor({ state: 'hidden' });
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
      },
      {
        environment: ({ scratch }) => {
          const fixture = join(root, 'crates', 'glassbox-server', 'tests', 'fixtures', 'hotsheet_tickets.rs');
          const executable = join(scratch, `hotsheet-cli${process.platform === 'win32' ? '.exe' : ''}`);
          execFileSync('rustc', ['--edition=2024', fixture, '-o', executable], { windowsHide: true });
          return { HOTSHEET_CLI: executable, HOTSHEET_STORE: '' };
        },
      },
    );
  },
);

// HS2-DZ8ZR6: reveal unchanged lines around hunks and toward the file's ends, against a real host and repository.
test(
  'HS2-DZ8ZR6 reveals unchanged context repeatedly in both layouts and refuses a changed source',
  {
    timeout: 90_000,
  },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const context = join(dirname(repo), 'Context');
      await mkdir(context);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: context,
          windowsHide: true,
        });
      const lines = (change = {}) =>
        Array.from({ length: 120 }, (_, index) => change[index + 1] ?? `line ${index + 1}`).join('\n') + '\n';
      git('init', '-q', '--initial-branch=review');
      await writeFile(join(context, 'ctx.txt'), lines());
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
      await writeFile(join(context, 'ctx.txt'), lines({ 30: 'changed 30', 90: 'changed 90' }));

      const button = (name) => page.getByRole('button', { name, exact: true });
      const cell = (line) => page.locator(`.diff-cell[data-after-line="${line}"]`).first();
      const controls = (gap) => page.locator(`.context-expander[data-gap="${gap}"]`);
      const reveal = async (gap, label, first, last) => {
        const response = page.waitForResponse((reply) => reply.url().endsWith('/api/v1/review/context'));
        await controls(gap).getByRole('button', { name: label, exact: true }).click();
        assert((await response).ok());
        await cell(first).waitFor();
        await cell(last).waitFor();
      };
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(context);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /ctx\.txt/ }).click();
      await button('Inline').click();
      await page.locator('.diff-cell[data-after-line="30"]').waitFor();

      // Head, middle and tail each start collapsed; the first line of the file is not shown.
      assert.equal(await page.locator('.context-expander').count(), 3);
      assert.equal(await cell(1).count(), 0);
      assert.equal(await page.locator('.text-diff__range').count(), 2);
      assert.deepEqual(await controls(1).getByRole('button').allTextContents(), [
        'Show 20 Above',
        'Show 20 Below',
        'Show All 53',
      ]);
      assert.equal(await controls(0).getByRole('button', { name: 'Show 20 Below' }).count(), 0);
      assert.equal(await controls(2).getByRole('button', { name: 'Show 20 Above' }).count(), 0);

      // Repeated expansion grows from the previous change; the lines it adds are numbered on both sides.
      await reveal(1, 'Show 20 Below', 34, 53);
      assert.equal(await cell(54).count(), 0);
      await reveal(1, 'Show 20 Below', 54, 73);
      assert.deepEqual(await controls(1).getByRole('button').allTextContents(), ['Show 13 Lines']);
      assert.equal(await page.locator('[data-after-line="34"][data-before-line="34"]').count(), 1);
      // Revealed lines take comments like the diff's own lines, and the thread shows under its line (GB2-5QQPPW).
      assert.equal(await commentLine(page, 30).count(), 1);
      const inspector = page.getByRole('region', { name: 'Discussion' });
      await commentLine(page, 34).click();
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('On a revealed line.');
      const created = page.waitForResponse(
        (reply) => reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'create',
      );
      await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
      assert((await created).ok());
      const revealedThread = page.locator('.text-diff [data-action^="discussion-show"]');
      await revealedThread.first().waitFor();
      assert.equal(
        await revealedThread
          .first()
          .evaluate((element) => element.closest('.line-discussion').previousElementSibling.dataset.afterLine),
        '34',
      );

      // Closing the last hidden lines merges the hunks: no control and no header between them.
      await reveal(1, 'Show 13 Lines', 74, 86);
      assert.equal(await controls(1).count(), 0);
      assert.equal(await page.locator('.text-diff__range').count(), 1);

      // The ends of the file: above the first change and below the last.
      await reveal(0, 'Show 20 Above', 7, 26);
      assert.equal(await cell(6).count(), 0);
      await controls(0).getByRole('button', { name: 'Show 6 Lines' }).click();
      await cell(1).waitFor();
      assert.equal(await controls(0).count(), 0);
      await reveal(2, 'Show All 27', 94, 120);
      assert.equal(await page.locator('.context-expander').count(), 0);
      assert.equal(await page.locator('.text-diff__range').count(), 0);
      await capture(page, 'context-inline-1440');

      // Side by side shows the same revealed rows on both sides; narrow widths keep the page from scrolling sideways.
      await button('Side by Side').click();
      assert.equal(await page.locator('.diff-cell[data-side="before"][data-before-line="60"]').count(), 1);
      assert.equal(await page.locator('.diff-cell[data-side="after"][data-after-line="60"]').count(), 1);
      for (const width of [940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await cell(60).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `context-split-${width}`);
      }

      // A source that changed after the file opened is refused without disturbing what is shown.
      await page.reload();
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(context);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /ctx\.txt/ }).click();
      await page.locator('.diff-cell[data-after-line="30"]').first().waitFor();
      await reveal(1, 'Show 20 Below', 34, 53);
      await capture(page, 'context-partial-1440');
      await writeFile(join(context, 'ctx.txt'), lines({ 5: 'edited 5', 30: 'changed 30', 90: 'changed 90' }));
      const refused = page.waitForResponse((reply) => reply.url().endsWith('/api/v1/review/context'));
      await controls(1).getByRole('button', { name: 'Show 20 Above', exact: true }).click();
      assert.equal((await refused).status(), 409);
      await page.getByText('Could Not Show Lines', { exact: true }).waitFor();
      await page.getByText(/changed after it was opened/u).waitFor();
      await cell(53).waitFor();
      assert.equal(await cell(67).count(), 0, 'the refused lines never join the stale diff');
      await capture(page, 'context-refused-1440');
    });
  },
);

// HS2-30ZEFE: Find within the lines the diff shows, against a real host and repository.
test('HS2-30ZEFE finds, steps and clears matches across layouts, context and files', { timeout: 90_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const folder = join(dirname(repo), 'Finder');
    await mkdir(folder);
    const git = (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
        cwd: folder,
        windowsHide: true,
      });
    const lines = (change = {}) =>
      Array.from({ length: 120 }, (_, index) => change[index + 1] ?? `line ${index + 1}`).join('\n') + '\n';
    const shared = { 32: 'a Needle in context', 60: 'hidden needle 60' };
    git('init', '-q', '--initial-branch=review');
    await writeFile(join(folder, 'find.txt'), lines(shared));
    await writeFile(join(folder, 'other.txt'), 'one\ntwo\nthree\n');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
    await writeFile(join(folder, 'find.txt'), lines({ ...shared, 30: 'changed needle 30', 90: 'changed NEEDLE 90' }));
    await writeFile(join(folder, 'other.txt'), 'one\nneedle other\nthree\n');

    const button = (name) => page.getByRole('button', { name, exact: true });
    const marks = page.locator('.text-diff mark[data-find]');
    const current = page.locator('.text-diff mark[data-find="current"]');
    const field = page.getByRole('searchbox', { name: 'Find in Diff' });
    const matchControls = page.locator('[aria-label="Previous Match"], [aria-label="Next Match"]');
    const findGroup = page.locator('header[aria-label="Comparison"]').getByRole('group', {
      name: 'Find in Diff',
      exact: true,
    });
    async function assertFindAtRight() {
      // GB2-91D7DY: wait for and measure the visible group in the same frame after a resize.
      const sample = await page.waitForFunction(() => {
        const selector = 'header[aria-label="Comparison"] [data-component="toolbar-control-group"]';
        const group = [...document.querySelectorAll(`${selector}[aria-label="Find in Diff"]`)].find((element) =>
          element.checkVisibility(),
        );
        if (!group) return null;
        const { right, width, height } = group.getBoundingClientRect();
        return {
          edge: right,
          width,
          height,
          boundary: group.closest('header').getBoundingClientRect().right,
          siblings: Array.from(group.parentElement.children)
            .filter((peer) => peer !== group && peer.checkVisibility())
            .map((peer) => ({ name: peer.getAttribute('aria-label'), right: peer.getBoundingClientRect().right })),
        };
      });
      const geometry = await sample.jsonValue();
      await sample.dispose();
      const observed = JSON.stringify(geometry);
      assert(geometry.width > 0 && geometry.height > 0, observed);
      assert(geometry.edge > 0 && geometry.edge <= geometry.boundary, observed);
      assert(
        geometry.siblings.every(({ right }) => right <= geometry.edge + 1),
        observed,
      );
      assert(geometry.boundary - geometry.edge <= 20, observed);
    }
    // The readout can also sit in a polite live region, so wait for a visible element with exactly this text.
    const readout = (text) => ({
      waitFor: () =>
        page.waitForFunction(
          ({ source, flags }) => {
            const pattern = new RegExp(source, flags);
            return [...document.querySelectorAll('*')].some(
              (element) =>
                element.children.length === 0 &&
                pattern.test(element.textContent?.trim() ?? '') &&
                element.checkVisibility(),
            );
          },
          text instanceof RegExp
            ? { source: text.source, flags: text.flags }
            : { source: `^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, flags: '' },
        ),
    });
    const currentLine = () =>
      current.first().evaluate((mark) => mark.closest('.diff-cell').getAttribute('data-after-line'));
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
    await button('Open Comparison').click();
    await page.getByRole('treeitem', { name: /find\.txt/ }).click();
    await button('Inline').click();
    await page.locator('.diff-cell[data-after-line="30"]').waitFor();

    // GB2-B4GDNE: closed Find mounts neither navigation action.
    assert.equal(await marks.count(), 0);
    assert.equal(await matchControls.count(), 0);
    await capture(page, 'GB2-B4GDNE-find-closed-1440');
    for (const width of [1440, 940, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await findGroup.getByRole('button', { name: 'Find in Diff', exact: true }).waitFor();
      await assertFindAtRight();
      await capture(page, `GB2-WSVY2Y-find-collapsed-${width}`);
    }

    // Ctrl+F opens the field with focus in it; the matches ignore case and cover the lines shown.
    const retainedGroup = await findGroup.elementHandle();
    await page.keyboard.press('Control+f');
    await field.waitFor();
    assert.equal(await findGroup.evaluate((element, original) => element === original, retainedGroup), true);
    await retainedGroup.dispose();
    assert.equal(await button('Previous Match').isDisabled(), true);
    assert.equal(await button('Next Match').isDisabled(), true);
    await assertFindAtRight();
    await page.keyboard.type('needle');
    await readout('1 of 3').waitFor();
    assert.equal(await marks.count(), 3);
    assert.equal(await current.count(), 1);
    assert.equal(await currentLine(), '30');
    await capture(page, 'GB2-WSVY2Y-find-open-1440');
    await capture(page, 'find-inline-1440');
    await page.emulateMedia({ colorScheme: 'dark' });
    await capture(page, 'find-inline-dark-1440');
    await page.emulateMedia({ colorScheme: 'light' });

    // Enter and Shift+Enter step forward and back, wrapping at both ends; the buttons do the same.
    await page.keyboard.press('Enter');
    await readout('2 of 3').waitFor();
    assert.equal(await currentLine(), '32');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await readout('1 of 3').waitFor();
    await page.keyboard.press('Shift+Enter');
    await readout('3 of 3').waitFor();
    assert.equal(await currentLine(), '90');
    await button('Previous Match').click();
    await readout('2 of 3').waitFor();
    await button('Next Match').click();
    await readout('3 of 3').waitFor();

    // Stepping scrolls the diff to the match.
    const visible = () =>
      current.first().evaluate((mark) => {
        const box = mark.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= window.innerHeight;
      });
    assert(await visible());

    // Lines the diff hides are not searched until they are revealed, and revealing keeps the position.
    await page
      .locator('.context-expander[data-gap="1"]')
      .getByRole('button', { name: 'Show All 53', exact: true })
      .click();
    await readout('3 of 4').waitFor();
    assert.equal(await marks.count(), 4);

    // The split layout shows a context line on both sides, marked on each, and counts it once.
    await button('Side by Side').click();
    await page.locator('.text-diff[data-layout="split"] mark[data-find]').first().waitFor();
    // Context lines 32 and 60 are marked on both sides; added lines 30 and 90 on one.
    assert.equal(await marks.count(), 6);
    await readout('3 of 4').waitFor();
    for (const width of [940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await field.waitFor();
      await assertFindAtRight();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (width === 390) {
        await button('Next Match').click();
        await readout('4 of 4').waitFor();
        await button('Previous Match').click();
        await readout('3 of 4').waitFor();
      }
      await capture(page, `GB2-B4GDNE-find-open-${width}`);
      await capture(page, `GB2-WSVY2Y-find-open-${width}`);
      await capture(page, `find-split-${width}`);
    }

    // Another file keeps the query and starts at its first match.
    await page.getByRole('treeitem', { name: /other\.txt/ }).click();
    await readout('1 of 1').waitFor();
    assert.equal(await marks.count(), 1);
    await page.getByRole('treeitem', { name: /find\.txt/ }).click();
    await readout('1 of 3').waitFor();

    // A query with no matches says so, marks nothing and disables stepping.
    await field.fill('zzzz');
    await readout('No matches').waitFor();
    assert.equal(await marks.count(), 0);
    assert.equal(await button('Next Match').isDisabled(), true);
    await capture(page, 'find-none-1440');

    // Escape clears the query, the marks and the readout; the field stays for another search.
    await field.fill('line 3');
    await readout(/^\d+ of \d+$/).waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelectorAll('.text-diff mark[data-find]').length === 0);
    assert.equal(await field.evaluate((element) => element.textContent?.trim()), '');
    assert.equal(await button('Next Match').isDisabled(), true);
    await field.and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await field.waitFor({ state: 'hidden' });
    await matchControls.first().waitFor({ state: 'detached' });
    assert.equal(await matchControls.count(), 0);
    await findGroup.getByRole('button', { name: 'Find in Diff', exact: true }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Control+f');
    await field.waitFor();
    await field.and(page.locator(':focus')).waitFor();
    assert.equal(await button('Previous Match').isDisabled(), true);
    assert.equal(await button('Next Match').isDisabled(), true);
  });
});

// HS2-FTEQVQ: per-file review progress, persisted by the host with the comparison and rechecked against the file.
test(
  'HS2-FTEQVQ marks files reviewed, keeps them across reopening and drops a mark when the file changes',
  {
    timeout: 90_000,
  },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const folder = join(dirname(repo), 'Progress');
      await mkdir(folder);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: folder,
          windowsHide: true,
        });
      git('init', '-q', '--initial-branch=review');
      await writeFile(join(folder, 'a.txt'), 'one\n');
      await writeFile(join(folder, 'b.txt'), 'two\n');
      await writeFile(join(folder, 'c.txt'), 'three\n');
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
      await writeFile(join(folder, 'a.txt'), 'one changed\n');
      await writeFile(join(folder, 'b.txt'), 'two changed\n');

      const button = (name) => page.getByRole('button', { name, exact: true });
      const bar = page.getByRole('progressbar', { name: 'Files Reviewed' });
      const row = (name) => page.getByRole('treeitem', { name });
      const open = async () => {
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
        await button('Open Comparison').click();
        await row(/a\.txt/).waitFor();
      };
      const summary = () => bar.getAttribute('aria-valuetext');
      const mark = async (name = 'Mark Reviewed') => fileCommand(await openFileActions(page), name).click();
      const expectMarkCommand = async (name) => {
        const menu = await openFileActions(page);
        await fileCommand(menu, name).waitFor();
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden' });
      };
      const saved = () => page.waitForResponse((reply) => reply.url().endsWith('/api/v1/review/progress/mark'));
      await page.goto(url);
      await open();

      // Nothing is reviewed at first; the mark button needs a loaded file.
      await bar.waitFor();
      assert.equal(await summary(), '0 of 2');
      await row(/a\.txt/).click();
      await page.locator('.text-diff').waitFor();
      await expectMarkCommand('Mark Reviewed');

      // Marking a file shows it on its row and in the count.
      const marking = saved();
      await mark();
      assert((await marking).ok());
      await bar.and(page.locator('[aria-valuetext="1 of 2"]')).waitFor();
      await expectMarkCommand('Mark as Unreviewed');
      assert.equal(await summary(), '1 of 2');
      assert.equal(await bar.getAttribute('value'), '1');
      assert.equal(await bar.getAttribute('max'), '2');
      assert.equal(
        await row(/a\.txt/)
          .locator('[title="Reviewed"]')
          .count(),
        1,
      );
      assert.equal(
        await row(/b\.txt/)
          .locator('[title="Reviewed"]')
          .count(),
        0,
      );
      await capture(page, 'progress-reviewed-1440');

      // Reopening keeps the mark with the comparison.
      await page.reload();
      await open();
      await bar.waitFor();
      await page.waitForFunction(() => /Files Reviewed\s+1 of 2/u.test(document.body.innerText));
      assert.equal(
        await row(/a\.txt/)
          .locator('[title="Reviewed"]')
          .count(),
        1,
      );

      // A file that changed after it was marked is no longer counted and says so.
      await writeFile(join(folder, 'a.txt'), 'one changed again\n');
      await page.reload();
      await open();
      await row(/a\.txt/)
        .locator('[title="Changed Since Reviewed"]')
        .waitFor();
      assert.equal(await summary(), '0 of 2');
      assert.equal(
        await row(/a\.txt/)
          .locator('[title="Changed Since Reviewed"]')
          .count(),
        1,
      );
      assert.equal(
        await row(/a\.txt/)
          .locator('[title="Reviewed"]')
          .count(),
        0,
      );
      await row(/a\.txt/).click();
      await page.locator('.text-diff').waitFor();
      await expectMarkCommand('Mark Reviewed');
      await capture(page, 'progress-changed-1440');

      // Reviewing the new content marks it again; pressing again clears it.
      const again = saved();
      await mark();
      assert((await again).ok());
      await page.waitForFunction(() => /Files Reviewed\s+1 of 2/u.test(document.body.innerText));
      assert.equal(
        await row(/a\.txt/)
          .locator('[title="Reviewed"]')
          .count(),
        1,
      );
      const clearing = saved();
      await mark('Mark as Unreviewed');
      assert((await clearing).ok());
      await page.waitForFunction(() => /Files Reviewed\s+0 of 2/u.test(document.body.innerText));
      await expectMarkCommand('Mark Reviewed');

      // Another comparison of the same repository starts with its own, empty progress.
      const marked = saved();
      await mark();
      assert((await marked).ok());
      await page.waitForFunction(() => /Files Reviewed\s+1 of 2/u.test(document.body.innerText));
      await button('Change').click();
      await page.getByRole('combobox', { name: 'Git Changes' }).click();
      await page.getByRole('option', { name: /Staged/ }).click();
      await button('Open Comparison').click();
      await page.getByText('No Changed Files', { exact: true }).waitFor();
      assert.equal(await bar.count(), 0, 'no progress is shown for a comparison without files');

      // The narrow layout keeps the control and the count reachable.
      await page.reload();
      await open();
      for (const width of [940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        // A narrow workbench keeps Changed Files in an overlay; open it to see the progress and the row marks.
        const railState = (open) =>
          page.waitForFunction((expected) => {
            const rail = document.querySelector('[aria-label="Changed Files"]');
            const shown = rail !== null && !rail.inert && rail.getAttribute('aria-hidden') !== 'true';
            return shown === expected;
          }, open);
        if (width < 600) {
          await railState(false);
          await button('Show Files').first().click();
        }
        await railState(true);
        await bar.waitFor();
        await row(/a\.txt/)
          .locator('[title="Reviewed"]')
          .waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `progress-${width}`);
      }
    });
  },
);

test(
  'GB2-B9XP5J keeps Files Reviewed at the rail footer while the changed-file list scrolls',
  { timeout: 60_000 },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const names = Array.from({ length: 28 }, (_, index) => `sample-${String(index + 1).padStart(2, '0')}.txt`);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: repo,
          windowsHide: true,
        });
      await Promise.all(names.map((name) => writeFile(join(repo, name), 'before\n')));
      git('add', '--', ...names);
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'long file list');
      await Promise.all(names.map((name) => writeFile(join(repo, name), 'after\n')));

      const button = (name) => page.getByRole('button', { name, exact: true });
      const rail = page.locator('[data-workbench-rail="left"]');
      const navigator = rail.locator('.review-navigator');
      const port = navigator.locator('..');
      const bar = rail.getByRole('progressbar', { name: 'Files Reviewed' });
      const tail = navigator.getByRole('treeitem', { name: /sample-28\.txt/u });
      const total = names.length + 4;
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await button('Open Comparison').click();
      await bar.and(page.locator(`[aria-valuetext="0 of ${total}"]`)).waitFor();
      await navigator.getByRole('treeitem', { name: /bundle\.ts/u }).click();
      // GB2-1NX9F5: the selected content revision enables Mark Reviewed.
      await page.locator('.text-diff').waitFor();
      const mark = fileCommand(await openFileActions(page), 'Mark Reviewed');
      await mark.click({ trial: true });
      const [marked] = await Promise.all([
        page.waitForResponse((reply) => reply.url().endsWith('/api/v1/review/progress/mark')),
        mark.click(),
      ]);
      assert(marked.ok());
      assert.equal(marked.request().postDataJSON().path, 'bundle.ts');
      await bar.and(page.locator(`[aria-valuetext="1 of ${total}"]`)).waitFor();
      await port.evaluate((element) => (element.scrollTop = 0));
      await capture(page, 'GB2-B9XP5J-footer-overview-1440');

      // GB2-XGBMB7: record delivery without changing the trusted pointer or the scroller's default behavior.
      const wheelProbe = await port.evaluateHandle((scroller) => {
        const controller = new AbortController();
        const options = { capture: true, passive: true, signal: controller.signal };
        let pointer = null;
        const events = [];
        const describe = (target) =>
          target instanceof Element
            ? {
                tag: target.localName,
                role: target.getAttribute('role'),
                rail: target.closest('[data-workbench-rail]')?.getAttribute('data-workbench-rail') ?? null,
                insideScroller: scroller.contains(target),
              }
            : null;
        document.addEventListener(
          'mousemove',
          (event) => {
            if (event.isTrusted) pointer = { x: event.clientX, y: event.clientY };
          },
          options,
        );
        document.addEventListener(
          'wheel',
          (event) => {
            events.push({
              trusted: event.isTrusted,
              x: event.clientX,
              y: event.clientY,
              deltaY: event.deltaY,
              deltaMode: event.deltaMode,
              target: describe(event.target),
              hitTarget: describe(document.elementFromPoint(event.clientX, event.clientY)),
              throughScroller: event.composedPath().includes(scroller),
            });
          },
          options,
        );
        return {
          reset: () => (events.length = 0),
          snapshot: () => ({
            pointer,
            hitTarget: pointer === null ? null : describe(document.elementFromPoint(pointer.x, pointer.y)),
            events,
          }),
          stop: () => controller.abort(),
        };
      });
      const measure = () =>
        bar.evaluate((element) => {
          const rail = element.closest('[data-workbench-rail="left"]');
          const viewport = rail.querySelector('.review-navigator').parentElement;
          return {
            viewportWidth: window.innerWidth,
            rail: rail.getBoundingClientRect().toJSON(),
            scroll: viewport.getBoundingClientRect().toJSON(),
            footer: element.closest('footer')?.getBoundingClientRect().toJSON(),
            scrollTop: viewport.scrollTop,
            scrollHeight: viewport.scrollHeight,
            clientHeight: viewport.clientHeight,
          };
        });
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await wheelProbe.evaluate((probe) => probe.reset());
        await page.setViewportSize({ width, height: 900 });
        if (width === 390) {
          await rail.and(page.locator('[aria-hidden="true"]')).waitFor({ state: 'attached' });
          await button('Show Files').first().click();
        }
        await bar.waitFor();
        if (width === 390) {
          // GB2-EJ3NA6: a visible scrollbar can still be sliding with the rail's content.
          await rail.evaluate(async (panel) => {
            const sliding = panel
              .getAnimations({ subtree: true })
              .filter(
                (animation) => animation instanceof CSSTransition && animation.transitionProperty === 'transform',
              );
            await Promise.allSettled(sliding.map((animation) => animation.finished));
          });
        }
        await port.hover();
        await port.evaluate((element) => (element.scrollTop = 0));
        const before = await measure();
        const geometry = JSON.stringify(before);
        assert.equal(before.viewportWidth, width, geometry);
        assert(before.footer?.height > 0 && before.scroll.bottom <= before.footer.top + 1, geometry);
        assert(Math.abs(before.footer.bottom - before.rail.bottom) <= 1, geometry);
        assert(before.scrollHeight > before.clientHeight && before.scrollTop === 0, geometry);
        assert(before.scroll.left >= -1 && before.scroll.right <= width, geometry);

        await page.mouse.wheel(0, before.scrollHeight);
        await page
          .waitForFunction(() => {
            const scroller = document.querySelector('[data-workbench-rail="left"] .review-navigator')?.parentElement;
            return scroller !== undefined && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
          })
          .catch(async (cause) => {
            const after = await measure();
            const wheel = await wheelProbe.evaluate((probe) => probe.snapshot());
            throw new Error(`Changed Files did not scroll to the bottom: ${JSON.stringify({ before, after, wheel })}`, {
              cause,
            });
          });
        const after = await measure();
        const last = await tail.boundingBox();
        const observed = JSON.stringify({ before, after, last });
        assert(after.scrollTop > before.scrollTop, observed);
        assert(Math.abs(after.footer.top - before.footer.top) <= 1, observed);
        assert(last && last.y >= after.scroll.top && last.y + last.height <= after.footer.top + 1, observed);
        assert.equal(await bar.getAttribute('aria-valuetext'), `1 of ${total}`);
        await capture(page, `GB2-B9XP5J-footer-scrolled-${index}-${width}`);
        if (width === 390) {
          await page.emulateMedia({ colorScheme: 'dark' });
          await page.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches);
          await capture(page, 'GB2-B9XP5J-footer-scrolled-dark-390');
          await page.emulateMedia({ colorScheme: 'light' });
          await page.waitForFunction(() => matchMedia('(prefers-color-scheme: light)').matches);
        }
      }
      await wheelProbe.evaluate((probe) => probe.stop());
      await wheelProbe.dispose();
    });
  },
);

// HS2-TGAGQ4: a line comment moves to another line or side, validated by the host, and cancelling changes nothing.
test(
  'HS2-TGAGQ4 GB2-63FWQ6 GB2-3M3676 a line click or the line cursor opens the intended row and a saved thread can move',
  {
    timeout: 90_000,
  },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const folder = join(dirname(repo), 'Mover');
      await mkdir(folder);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: folder,
          windowsHide: true,
        });
      const lines = (change = {}) =>
        Array.from({ length: 12 }, (_, index) => change[index + 1] ?? `line ${index + 1}`).join('\n') + '\n';
      git('init', '-q', '--initial-branch=review');
      await writeFile(join(folder, 'm.txt'), lines());
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
      await writeFile(join(folder, 'm.txt'), lines({ 3: 'changed 3', 9: 'changed 9' }));

      const button = (name) => page.getByRole('button', { name, exact: true });
      const inspector = page.getByRole('region', { name: 'Discussion' });
      const thread = page.locator('.text-diff [data-action^="discussion-show"]');
      // The row of the diff that holds the inline thread, as its after-side line number.
      const rowOf = () =>
        thread
          .first()
          .evaluate((element) => element.closest('.line-discussion').previousElementSibling.dataset.afterLine);
      const submit = () =>
        page.waitForResponse(
          (reply) => reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'move',
        );
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /m\.txt/ }).click();
      await page.locator('.diff-cell[data-after-line="3"]').first().waitFor();

      // GB2-3M3676: keyboard focus on a diff without a cursor puts the cursor on the first line in view.
      const textDiff = page.getByRole('region', { name: 'Text Diff', exact: true });
      const cursor = page.locator('.text-diff .diff-cell[data-cursor]');
      const cursorFocused = () =>
        page.waitForFunction(() => document.activeElement?.matches('.text-diff .diff-cell[data-cursor]') === true);
      await textDiff.focus();
      await cursorFocused();
      assert.match(await cursor.getAttribute('aria-label'), /^Comment on (Before|After) Line 1$/u);
      assert.equal(await textDiff.getAttribute('tabindex'), '-1', 'the cursor line is the one Tab stop');

      // GB2-63FWQ6 GB2-3M3676: a click one pixel inside either edge of adjacent rows opens the row it lands on.
      const filesRail = page.getByRole('complementary', { name: 'Changed Files', exact: true });
      const inspectorRail = page.getByRole('complementary', { name: 'Inspector', exact: true });
      const editor = inspector.getByRole('textbox', { name: 'Comment', exact: true });
      for (const width of [1440, 940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        // A split cell is already visible while the Inspector switches to its overlay.
        await Promise.all([
          filesRail.waitFor({ state: width === 390 ? 'hidden' : 'visible' }),
          inspectorRail.waitFor({ state: width < 1080 ? 'hidden' : 'visible' }),
        ]);
        const inline = width === 390;
        await page.locator(`.diff-cell[data-side="${inline ? 'both' : 'after'}"][data-after-line="3"]`).waitFor();
        for (const [side, line, edge] of [
          ['After', 3, 'end'],
          ['After', 4, 'start'],
          ['Before', 4, 'start'],
        ]) {
          const cell = page.locator(
            `.diff-cell[data-side="${inline ? 'both' : side.toLowerCase()}"][data-${side.toLowerCase()}-line="${line}"]`,
          );
          const point = await cell.evaluate((row, edge) => {
            const bounds = row.getBoundingClientRect();
            return {
              x: bounds.x + bounds.width / 2,
              y: edge === 'start' ? Math.ceil(bounds.top + 1) : Math.floor(bounds.bottom - 1),
            };
          }, edge);
          const owns = await cell.evaluate(
            (row, { x, y }) => document.elementFromPoint(x, y)?.closest('.diff-cell') === row,
            point,
          );
          assert(owns, `${side} line ${line} owns its ${edge} edge at ${width}px`);
          await page.mouse.click(point.x, point.y);
          // Inline shows the unchanged line 4 once, for its after side.
          const shown = inline ? 'After' : side;
          await inspector.getByText(`m.txt · ${shown} line ${line}`, { exact: true }).waitFor();
          if (side === 'After' && line === 3) await capture(page, `GB2-3M3676-line-click-${width}`);
          await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();
          if (width < 1080) {
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: 'Show Inspector', exact: true }).first().waitFor();
          }
        }
      }

      // Selecting text never opens the editor: not a drag, nor the click that clears it, nor Cmd/Ctrl-click.
      const code = (line) => page.locator(`.diff-cell[data-side="after"][data-after-line="${line}"] code`);
      const [from, to] = await Promise.all([code(5).boundingBox(), code(6).boundingBox()]);
      assert(from && to);
      await page.mouse.move(from.x + 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width - 2, to.y + to.height / 2, { steps: 5 });
      await page.mouse.up();
      assert.match(await page.evaluate(() => String(document.getSelection())), /line 5/u);
      const clearing = await code(7).boundingBox();
      assert(clearing);
      await page.mouse.click(clearing.x + 2, clearing.y + clearing.height / 2);
      await code(7).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
      assert.equal(await editor.count(), 0, 'no editor opened');

      // GB2-3M3676: the cursor follows the last line clicked. Arrows move it, and Enter comments.
      await code(4).click();
      await inspector.getByText('m.txt · After line 4', { exact: true }).waitFor();
      await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      await cursor.focus();
      await cursorFocused();
      await page.keyboard.press('ArrowLeft');
      await cursorFocused();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('aria-label') === 'Comment on Before Line 4',
      );
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowUp');
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('aria-label') === 'Comment on After Line 3',
      );
      assert(await cursor.evaluate((cell) => cell.matches(':focus-visible')));
      assert.equal(
        await page.locator('#glassbox-line-cursor-text').textContent(),
        'changed 3',
        'the cursor line is described by its text',
      );
      // GB2-TXVC77: Home and End reach the first and last line on the cursor's side.
      const focusedOn = (label) =>
        page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, label);
      await page.keyboard.press('End');
      await focusedOn('Comment on After Line 12');
      await page.keyboard.press('ArrowLeft');
      await focusedOn('Comment on Before Line 12');
      await page.keyboard.press('Home');
      await focusedOn('Comment on Before Line 1');
      await page.keyboard.press('Home');
      await focusedOn('Comment on Before Line 1');
      await page.keyboard.press('ArrowRight');
      await focusedOn('Comment on After Line 1');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await focusedOn('Comment on After Line 3');
      // One Tab stop: leaving backwards and coming back returns to the cursor line.
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await cursorFocused();
      assert.equal(await cursor.getAttribute('aria-label'), 'Comment on After Line 3');
      await capture(page, 'GB2-3M3676-line-cursor-1440');
      await page.keyboard.press('Enter');
      await inspector.getByText('m.txt · After line 3', { exact: true }).waitFor();
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Check the new wording.');
      const created = page.waitForResponse(
        (reply) => reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'create',
      );
      await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
      assert((await created).ok());
      await thread.first().waitFor();
      await inspector.getByRole('textbox', { name: 'Reply', exact: true }).fill('Reworded.');
      const replied = page.waitForResponse(
        (reply) =>
          reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.change?.kind === 'reply',
      );
      await inspector.getByRole('button', { name: 'Post Reply', exact: true }).click();
      assert((await replied).ok());
      await page.getByText('1 reply', { exact: true }).waitFor();
      assert.equal(await rowOf(), '3');
      const anchor = inspector.getByText('m.txt · After line 3', { exact: true });
      const moveComment = inspector.getByRole('button', { name: 'Move Comment', exact: true });
      const replyAuthor = inspector.getByRole('textbox', { name: 'Reply Author', exact: true });
      for (const width of [1440, 940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const overlay = width < 1080;
        if (overlay) {
          await inspector.waitFor({ state: 'hidden' });
          await thread.first().click();
        }
        await anchor.waitFor();
        assert.equal(await anchor.evaluate((element) => getComputedStyle(element).marginLeft), '8px'); // GB2-QXWCK5
        await capture(page, `GB2-QXWCK5-discussion-anchor-workbench-${width}`);
        await moveComment.hover();
        assert(await moveComment.evaluate((element) => element.matches(':hover')));
        const [moveBox, authorBox] = await Promise.all([
          moveComment.boundingBox(),
          replyAuthor.locator('..').boundingBox(),
        ]);
        assert(moveBox && authorBox);
        assert(Math.abs(moveBox.x - authorBox.x) <= 1); // GB2-S112TA
        await capture(page, `GB2-S112TA-move-comment-hover-workbench-${width}`);
        if (overlay) {
          await page.keyboard.press('Escape');
          await inspector.waitFor({ state: 'hidden' });
        }
      }

      // Cancel leaves the thread where it was.
      await moveComment.focus();
      await page.keyboard.press('Enter');
      const line = inspector.getByRole('spinbutton', { name: 'Move to Line' });
      assert.equal(await line.inputValue(), '3');
      await line.fill('5');
      await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();
      await inspector.getByRole('button', { name: 'Move Comment', exact: true }).waitFor();
      assert.equal(await rowOf(), '3');

      // A line the diff does not show is refused by the host and the form stays for another try.
      await inspector.getByRole('button', { name: 'Move Comment', exact: true }).click();
      await line.fill('99');
      const refused = submit();
      await inspector.getByRole('button', { name: 'Move', exact: true }).click();
      assert.equal((await refused).status(), 409);
      await inspector.getByRole('alert').filter({ hasText: 'has changed' }).waitFor();
      assert.equal(await rowOf(), '3');
      assert.equal(await line.inputValue(), '99');
      await capture(page, 'move-refused-1440');

      // The keyboard moves it: Enter in the line field submits.
      await line.fill('5');
      const moving = submit();
      await line.press('Enter');
      assert((await moving).ok());
      await page.waitForFunction(
        () => document.querySelector('.text-diff .line-discussion')?.previousElementSibling?.dataset.afterLine === '5',
      );
      assert.equal(await rowOf(), '5');
      await page.getByText('1 reply', { exact: true }).waitFor();
      assert.equal(
        await inspector.getByRole('spinbutton', { name: 'Move to Line' }).count(),
        0,
        'the form closes once saved',
      );
      assert.equal(
        await inspector.getByRole('textbox', { name: 'Reply Author' }).inputValue(),
        'You',
        'the closed form leaves the reply fields alone',
      );
      await capture(page, 'move-done-1440');

      // Another side: the removed line only exists before the change.
      await inspector.getByRole('button', { name: 'Move Comment', exact: true }).click();
      await inspector.getByRole('combobox', { name: 'Move to Side' }).click();
      await page.getByRole('option', { name: 'Before', exact: true }).click();
      await line.fill('3');
      const sideMove = submit();
      await inspector.getByRole('button', { name: 'Move', exact: true }).click();
      assert((await sideMove).ok());
      await page.waitForFunction(
        () => document.querySelector('.text-diff .line-discussion')?.previousElementSibling?.dataset.afterLine === '3',
      );
      assert.match(await inspector.innerText(), /Before line 3/u);

      // The move survives a reload, replies included.
      await page.reload();
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /m\.txt/ }).click();
      await thread.first().waitFor();
      await thread.first().click();
      await page.getByText('1 reply', { exact: true }).first().waitFor();
      assert.match(await inspector.innerText(), /Before line 3/u);

      // Narrow widths keep the form reachable without sideways scrolling.
      await inspector.getByRole('button', { name: 'Move Comment', exact: true }).click();
      for (const width of [940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `move-${width}`);
      }
    });
  },
);

// HS2-RV5BD8: a stale line comment is offered a new line only for one shown match, and only on confirmation.
test(
  'HS2-RV5BD8 suggests a new line for a stale comment and keeps ambiguous or missing ones stale',
  {
    timeout: 90_000,
  },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const folder = join(dirname(repo), 'Relocator');
      await mkdir(folder);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: folder,
          windowsHide: true,
        });
      const write = (lines) => writeFile(join(folder, 'r.txt'), lines.join('\n') + '\n');
      git('init', '-q', '--initial-branch=review');
      await write(['one', 'two', 'needle line', 'four', 'five', 'six', 'seven', 'eight']);
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
      await write(['one', 'two', 'needle line', 'four', 'five', 'SIX', 'seven', 'eight']);

      const button = (name) => page.getByRole('button', { name, exact: true });
      const thread = page.locator('.text-diff [data-action^="discussion-show"]');
      const inspector = page.getByRole('region', { name: 'Discussion' });
      const open = async () => {
        await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
        await button('Open Comparison').click();
        await page.getByRole('treeitem', { name: /r\.txt/ }).click();
        await page.locator('.text-diff').waitFor();
      };
      const rowOf = () =>
        thread
          .first()
          .evaluate((element) => element.closest('.line-discussion').previousElementSibling.dataset.afterLine);
      const openStale = async () => {
        await page
          .getByRole('region', { name: 'Stale Discussions' })
          .locator('[data-action^="discussion-show"]')
          .first()
          .click();
        await inspector.getByText('refers to an earlier version').waitFor();
      };
      await page.goto(url);
      await open();
      await page.locator('.diff-cell[data-after-line="3"]').first().waitFor();
      await commentLine(page, 3).click();
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Rename this.');
      const created = page.waitForResponse(
        (reply) => reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'create',
      );
      await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
      assert((await created).ok());
      await thread.first().waitFor();
      assert.equal(await rowOf(), '3');

      // More than one line now matches, so nothing is offered and the comment stays stale.
      await write(['one', 'needle line', 'two', 'needle line', 'four', 'five', 'SIX', 'eight']);
      await page.reload();
      await open();
      await openStale();
      await inspector.getByRole('button', { name: 'Suggest New Line', exact: true }).click();
      await inspector.getByText('More than one line matches').waitFor();
      assert.equal(await inspector.getByRole('button', { name: 'Move Here', exact: true }).count(), 0);
      await capture(page, 'relocate-ambiguous-1440');
      await inspector.getByRole('button', { name: 'Dismiss', exact: true }).click();
      await inspector.getByRole('button', { name: 'Suggest New Line', exact: true }).waitFor();

      // No line reads the same any more, so again nothing is offered.
      await write(['one', 'two', 'needle lines', 'four', 'five', 'SIX', 'seven', 'eight']);
      await page.reload();
      await open();
      await openStale();
      await inspector.getByRole('button', { name: 'Suggest New Line', exact: true }).click();
      await inspector.getByText('No line matches the commented text').waitFor();
      assert.equal(await inspector.getByRole('button', { name: 'Move Here', exact: true }).count(), 0);

      // One shown match is offered; Dismiss leaves everything as it was.
      await write(['one', 'two', 'four', 'five', 'needle line', 'SIX', 'seven', 'eight']);
      await page.reload();
      await open();
      await openStale();
      await inspector.getByRole('button', { name: 'Suggest New Line', exact: true }).click();
      await inspector.getByText('now at After line 5').waitFor();
      await capture(page, 'relocate-suggestion-1440');
      await inspector.getByRole('button', { name: 'Dismiss', exact: true }).click();
      await inspector.getByText('refers to an earlier version').waitFor();

      // The file changes again before the person confirms: the host refuses and the comment stays stale.
      await inspector.getByRole('button', { name: 'Suggest New Line', exact: true }).click();
      await inspector.getByText('now at After line 5').waitFor();
      await write(['one', 'two', 'four', 'five', 'other text', 'SIX', 'seven', 'eight']);
      const refused = page.waitForResponse(
        (reply) => reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'move',
      );
      await inspector.getByRole('button', { name: 'Move Here', exact: true }).click();
      assert.equal((await refused).status(), 409);
      await inspector.getByRole('alert').waitFor();
      await inspector.getByText('refers to an earlier version').waitFor();

      // Confirming a fresh suggestion moves the comment onto the current version.
      await write(['one', 'two', 'four', 'five', 'needle line', 'SIX', 'seven', 'eight']);
      await page.reload();
      await open();
      await openStale();
      await inspector.getByRole('button', { name: 'Suggest New Line', exact: true }).click();
      await inspector.getByText('now at After line 5').waitFor();
      const moved = page.waitForResponse(
        (reply) => reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'move',
      );
      await inspector.getByRole('button', { name: 'Move Here', exact: true }).click();
      assert((await moved).ok());
      await page.waitForFunction(
        () => document.querySelector('.text-diff .line-discussion')?.previousElementSibling?.dataset.afterLine === '5',
      );
      assert.equal(await rowOf(), '5');
      assert.equal(
        await inspector.getByText('refers to an earlier version').count(),
        0,
        'the comment is current again',
      );
      assert.equal(await inspector.getByRole('button', { name: 'Suggest New Line', exact: true }).count(), 0);
      await capture(page, 'relocate-done-1440');
    });
  },
);

// HS2-9MZ32M: a saved image region is redrawn with keyboard and pointer, and a whole image can be commented.
test(
  'HS2-9MZ32M comments on a whole image and redraws its region by keyboard and pointer',
  {
    timeout: 90_000,
  },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const folder = join(dirname(repo), 'Regions');
      await mkdir(folder);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: folder,
          windowsHide: true,
        });
      const drawing = (fill) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#e7eaef"/><circle cx="160" cy="90" r="62" fill="${fill}"/></svg>`;
      git('init', '-q', '--initial-branch=review');
      await writeFile(join(folder, 'mark.svg'), drawing('#506b91'));
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
      await writeFile(join(folder, 'mark.svg'), drawing('#3b7c68'));

      const button = (name) => page.getByRole('button', { name, exact: true });
      const inspector = page.getByRole('region', { name: 'Discussion' });
      const after = page.locator('[data-media-region-side="after"]');
      const saved = page.locator('.media-diff__region:not(.media-diff__region--draft)');
      const draft = page.locator('.media-diff__region--draft');
      const sent = (kind) =>
        page.waitForResponse(
          (reply) => reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === kind,
        );
      const region = () =>
        saved.first().evaluate((element) => {
          const box = element.getBoundingClientRect();
          const frame = element.parentElement.getBoundingClientRect();
          return {
            left: (box.left - frame.left) / frame.width,
            top: (box.top - frame.top) / frame.height,
            width: box.width / frame.width,
            height: box.height / frame.height,
          };
        });
      const close = (actual, expected) => {
        for (const key of Object.keys(expected)) {
          assert(Math.abs(actual[key] - expected[key]) < 0.03, `${key}: ${actual[key]} vs ${expected[key]}`);
        }
      };
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /mark\.svg/ }).click();
      await page.getByRole('img', { name: 'After image' }).waitFor();

      // A whole-image comment is a region over the full image.
      await button('Comment on Whole After Image').click();
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('The palette changed.');
      const created = sent('create');
      await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
      assert((await created).ok());
      await inspector.getByText(/After image region/u).waitFor();
      await saved.first().waitFor();
      close(await region(), { left: 0, top: 0, width: 1, height: 1 });
      await capture(page, 'region-whole-1440');

      // Keyboard: shrink then move the region, and save with Enter.
      await inspector.getByRole('button', { name: 'Edit Region', exact: true }).click();
      await draft.waitFor();
      await after.focus();
      for (let step = 0; step < 6; step++) await page.keyboard.press('Shift+ArrowLeft');
      for (let step = 0; step < 6; step++) await page.keyboard.press('Shift+ArrowUp');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowDown');
      const keyboardSave = sent('move');
      await page.keyboard.press('Enter');
      assert((await keyboardSave).ok());
      await draft.waitFor({ state: 'detached' });
      close(await region(), { left: 0.05, top: 0.05, width: 0.7, height: 0.7 });
      await inspector.getByText('The palette changed.').first().waitFor();
      await capture(page, 'region-keyboard-1440');

      // Cancel leaves the saved region alone.
      await inspector.getByRole('button', { name: 'Edit Region', exact: true }).click();
      await draft.waitFor();
      await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();
      await draft.waitFor({ state: 'detached' });
      close(await region(), { left: 0.05, top: 0.05, width: 0.7, height: 0.7 });

      // Pointer: drag a new rectangle over the image.
      await inspector.getByRole('button', { name: 'Edit Region', exact: true }).click();
      await draft.waitFor();
      const frame = await after.boundingBox();
      const at = (x, y) => [frame.x + frame.width * x, frame.y + frame.height * y];
      const pointerSave = sent('move');
      await page.mouse.move(...at(0.4, 0.3));
      await page.mouse.down();
      await page.mouse.move(...at(0.55, 0.5), { steps: 4 });
      await page.mouse.move(...at(0.8, 0.9), { steps: 4 });
      await page.mouse.up();
      assert((await pointerSave).ok());
      await draft.waitFor({ state: 'detached' });
      close(await region(), { left: 0.4, top: 0.3, width: 0.4, height: 0.6 });
      await capture(page, 'region-pointer-1440');

      // The image changes before the person saves: the host refuses, and the draft returns for another try.
      await writeFile(join(folder, 'mark.svg'), drawing('#8a3b3b'));
      await inspector.getByRole('button', { name: 'Edit Region', exact: true }).click();
      await draft.waitFor();
      await after.focus();
      const refused = sent('move');
      await page.keyboard.press('Enter');
      assert.equal((await refused).status(), 409);
      await inspector.getByRole('alert').filter({ hasText: 'has changed' }).waitFor();
      await draft.waitFor();
      close(await region(), { left: 0.4, top: 0.3, width: 0.4, height: 0.6 });
      await capture(page, 'region-refused-1440');
    });
  },
);

test(
  'GB2-EP9QE5 GB2-PV6GH4 Plugins lists local registrations and explicit associations only',
  { timeout: 90_000 },
  async () => {
    await withWorkbench(async (page, url) => {
      await page.goto(url);
      await cancelInitialSource(page);
      const settings = await openSetting(page, 'Plugins');
      await settings.getByText('No Plugins Installed', { exact: true }).waitFor();
      assert.equal(await settings.getByText('Built In', { exact: true }).count(), 0);
      assert.equal(await settings.getByText('Diagram Formats', { exact: true }).count(), 0);
      const launch = (name) => settings.getByRole('button', { name, exact: true }).click();
      const dialog = (name) => page.getByRole('dialog', { name, exact: true });
      for (const [name, executable] of [
        [
          'Drawing Fixture',
          join(process.platform === 'win32' ? 'C:\\fixtures' : '/fixtures', 'graphics', 'drawing-renderer'),
        ],
        [
          'Report Fixture',
          join(process.platform === 'win32' ? 'C:\\fixtures' : '/fixtures', 'reports', 'report-renderer'),
        ],
      ]) {
        await launch('Install Plugin…');
        const install = dialog('Install Plugin');
        await install.getByRole('textbox', { name: 'Plugin Name', exact: true }).fill(name);
        const path = install.getByRole('textbox', { name: 'Executable Path', exact: true });
        await path.fill(executable);
        await path.press('Enter');
        await install.waitFor({ state: 'detached' });
        await settings.getByText(name, { exact: true }).waitFor();
      }
      await launch('Associate File Type…');
      const associate = dialog('Associate File Type');
      await associate.getByRole('textbox', { name: 'File Extension or MIME Type', exact: true }).fill('.drawing');
      await associate.getByRole('button', { name: 'Associate', exact: true }).click();
      await associate.waitFor({ state: 'detached' });
      await capture(page, 'GB2-PV6GH4-plugins-with-association-1440');
      await page.setViewportSize({ width: 2048, height: 1128 });
      await capture(page, 'GB2-PV6GH4-plugins-with-association-2048');
      await page.emulateMedia({ colorScheme: 'dark' });
      await capture(page, 'GB2-PV6GH4-plugins-dark-2048');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.setViewportSize({ width: 1440, height: 900 });
      const association = settings.getByRole('button', { name: /\.drawing/u });
      await association.click();
      const edit = dialog('Edit File Type Association');
      await edit.getByText('Currently associated with Drawing Fixture.', { exact: true }).waitFor();
      for (const width of [1440, 940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const rect = await edit.boundingBox();
        assert(rect !== null && rect.width > 0 && rect.x >= 0 && rect.x + rect.width <= width);
        await capture(page, `GB2-EP9QE5-associate-${width}`);
      }
      await edit.getByRole('combobox', { name: 'Plugin', exact: true }).click();
      await page.getByRole('option', { name: 'Report Fixture', exact: true }).click();
      await edit.getByRole('button', { name: 'Associate', exact: true }).click();
      await edit.waitFor({ state: 'detached' });
      await association.click();
      await edit.getByText('Currently associated with Report Fixture.', { exact: true }).waitFor();
      await edit.getByRole('button', { name: 'Clear Association', exact: true }).click();
      await settings.getByText('No File Type Associations', { exact: true }).waitFor();
      const response = await page.request.get(new URL('/api/v1/settings/renderer-registry', url).href);
      const registry = await response.json();
      assert.equal(Object.keys(registry.registrations).length, 2);
      assert.deepEqual(registry.associations, {});
      assert.equal(await settings.getByText('Built In', { exact: true }).count(), 0);
      await capture(page, 'GB2-PV6GH4-plugins-1440');
      await settings.getByRole('button', { name: 'Actions for Report Fixture', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Remove Plugin…', exact: true }).click();
      const remove = page.getByRole('alertdialog', { name: 'Remove Plugin', exact: true });
      await remove.waitFor();
      await capture(page, 'GB2-EP9QE5-remove-1440');
      await remove.getByRole('button', { name: 'Remove', exact: true }).click();
      await remove.waitFor({ state: 'detached' });
      await settings.getByText('Report Fixture', { exact: true }).waitFor({ state: 'detached' });
    });
  },
);

test('GB2-C1S8YM the local adapter notices installed Java without searching PATH', async () => {
  await withWorkbench(
    async (page, url, _paths, settings) => {
      const home = join(dirname(settings), 'java-home');
      const java = join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
      await page.goto(url);
      await cancelInitialSource(page);
      await openSetting(page, 'Plugins');
      await page.getByRole('button', { name: 'Legacy Diagram Renderer', exact: true }).click();
      const view = page.getByRole('dialog', { name: 'Legacy Diagram Renderer' });
      const plantuml = view.locator('[data-renderer-format="plantuml"]');
      await plantuml.getByText('Needs Setup', { exact: true }).waitFor();
      await writeFile(java, 'synthetic executable metadata', { mode: 0o700 });
      await view.getByRole('button', { name: 'Check Again', exact: true }).click();
      await plantuml.getByText('Ready', { exact: true }).waitFor();
      // GB2-8YY3TM: a found path is the field's placeholder, not a saved value.
      const javaField = plantuml.getByRole('textbox', { name: 'Java executable', exact: true });
      assert.equal(await javaField.inputValue(), '');
      assert.equal(await javaField.getAttribute('placeholder'), java);
      await plantuml.getByText('Found automatically.', { exact: true }).waitFor();
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        await view.waitFor();
        await plantuml.getByText('Found automatically.', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `GB2-C1S8YM-discovery-${index}-${width}`);
      }
      if (captures) {
        await page.setViewportSize({ width: 2048, height: 1128 });
        await capture(page, 'GB2-C1S8YM-discovery-2048');
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.setViewportSize({ width: 940, height: 900 });
        await capture(page, 'GB2-C1S8YM-discovery-dark-940');
      }
    },
    {
      environment: ({ scratch }) => {
        const adapter = join(scratch, `glassbox-render-local${process.platform === 'win32' ? '.exe' : ''}`);
        const javaHome = join(scratch, 'java-home');
        const jar = join(scratch, 'plantuml.jar');
        mkdirSync(join(javaHome, 'bin'), { recursive: true });
        writeFileSync(adapter, 'synthetic adapter metadata');
        writeFileSync(jar, 'synthetic jar');
        return {
          GLASSBOX_CONTENT_RENDERER: adapter,
          GLASSBOX_JAVA_EXECUTABLE: undefined,
          JAVA_HOME: javaHome,
          PATH: scratch,
          GLASSBOX_PLANTUML_JAR: jar,
        };
      },
    },
  );
});

// HS2-Q9TXER: the Plugins settings page reports what the host can render with and what is missing.
test(
  'HS2-Q9TXER shows renderer readiness, guides setup and notices a tool installed since launch',
  {
    timeout: 90_000,
  },
  async () => {
    const open = async (page, url) => {
      await page.goto(url);
      await cancelInitialSource(page);
      return openSetting(page, 'Plugins');
    };
    const openLegacy = async (page, url) => {
      await open(page, url);
      await page.getByRole('button', { name: 'Legacy Diagram Renderer', exact: true }).click();
      return page.getByRole('dialog', { name: 'Legacy Diagram Renderer' });
    };
    const readiness = async (page, url) => {
      const response = await page.request.get(new URL('/api/v1/settings/renderers', url).href);
      assert(response.ok());
      return response.json();
    };
    const format = (dialog, id) => dialog.locator(`[data-renderer-format="${id}"]`);

    const field = (scope, label) => scope.getByRole('textbox', { name: label, exact: true });
    const commit = async (input, value) => {
      await input.fill(value);
      await input.press('Enter');
    };
    const savedPlugins = async (settings) =>
      JSON.parse(await readFile(join(settings, 'settings.json'), 'utf8').catch(() => '{}')).plugins;

    // GB2-PV6GH4: built-in capabilities still report readiness, while the page lists only explicit setup.
    await withWorkbench(async (page, url, _paths, settings) => {
      const view = await open(page, url);
      await view.getByText('No Plugins Installed', { exact: true }).waitFor();
      assert.equal(await view.getByText('Built In', { exact: true }).count(), 0);
      assert.equal(await field(view, 'Renderer Path').count(), 0);
      const defaults = await readiness(page, url);
      assert.equal(defaults.formats.find(({ id }) => id === 'mermaid').state, 'builtin');

      const adapter = join(
        dirname(settings),
        process.platform === 'win32' ? 'glassbox-render-local.exe' : 'glassbox-render-local',
      );
      await writeFile(adapter, 'synthetic adapter metadata');
      const endpoint = new URL('/api/v1/settings/plugins/renderer', url).href;
      assert.equal((await page.request.put(endpoint, { data: { path: 'relative/renderer' } })).status(), 400);
      assert.equal((await page.request.put(endpoint, { data: { path: adapter } })).status(), 204);
      await view.getByRole('button', { name: 'Check Again', exact: true }).click();
      await view.getByRole('button', { name: 'Legacy Diagram Renderer', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Legacy Diagram Renderer' });
      const rendererPath = field(dialog, 'Renderer Path');
      await rendererPath.waitFor();
      assert.equal(await rendererPath.inputValue(), adapter);
      assert.equal(await dialog.getByRole('button', { name: 'Choose Renderer Path…', exact: true }).count(), 0);
      assert.deepEqual(await savedPlugins(settings), { renderer: adapter });

      await commit(rendererPath, 'relative/renderer');
      await dialog.getByText('Enter an absolute path.', { exact: true }).waitFor();
      assert.equal(await rendererPath.inputValue(), 'relative/renderer');
      assert.deepEqual(await savedPlugins(settings), { renderer: adapter });
      await commit(rendererPath, adapter);
      await dialog.getByText('Enter an absolute path.', { exact: true }).waitFor({ state: 'detached' });
      await commit(rendererPath, '');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await savedPlugins(settings), undefined);
      assert.equal((await readiness(page, url)).formats.find(({ id }) => id === 'mermaid').state, 'builtin');
      await closeSettings(view);
      const reopened = await openSetting(page, 'Plugins');
      await page.goBack();
      await reopened.waitFor({ state: 'hidden' });
    });

    // A custom renderer owns its tools, so its formats are not checked; its variable owns the path.
    await withWorkbench(
      async (page, url) => {
        const dialog = await openLegacy(page, url);
        const rendererPath = field(dialog, 'Renderer Path');
        assert.equal(await rendererPath.isEditable(), false);
        assert.notEqual(await rendererPath.inputValue(), '');
        await dialog.getByText('Using the path specified in GLASSBOX_CONTENT_RENDERER.', { exact: true }).waitFor();
        for (const { state } of (await readiness(page, url)).formats) assert.equal(state, 'unchecked');
        assert.equal(await dialog.locator('[data-renderer-format]').count(), 0);
      },
      { renderer: true },
    );

    // The local adapter: each format reports its own tools, and Check Again notices one installed later.
    const tools = (scratch) => ({
      adapter: join(scratch, process.platform === 'win32' ? 'glassbox-render-local.exe' : 'glassbox-render-local'),
      dot: join(scratch, 'dot'),
      java: join(scratch, 'java'),
      jar: join(scratch, 'plantuml.jar'),
      mmdc: join(scratch, 'mmdc'),
    });
    await withWorkbench(
      async (page, url, _paths, settings) => {
        const scratch = dirname(settings);
        const dialog = await openLegacy(page, url);
        await format(dialog, 'graphviz').getByText('Ready', { exact: true }).waitFor();
        await format(dialog, 'mermaid').getByText('Needs Setup', { exact: true }).waitFor();
        // Variables own their paths: read-only, naming the variable.
        const dot = field(format(dialog, 'graphviz'), 'Graphviz dot executable');
        assert.equal(await dot.inputValue(), tools(scratch).dot);
        assert.equal(await dot.isEditable(), false);
        await format(dialog, 'graphviz')
          .getByText('Using the path specified in GLASSBOX_GRAPHVIZ_EXECUTABLE.', { exact: true })
          .waitFor();
        const mermaid = field(format(dialog, 'mermaid'), 'Mermaid CLI executable');
        assert.equal(await mermaid.inputValue(), '');
        assert.equal(await mermaid.isEditable(), true);
        const jar = field(format(dialog, 'plantuml'), 'PlantUML jar');
        assert.equal(await jar.inputValue(), tools(scratch).jar);
        await format(dialog, 'plantuml').getByText('File not found.', { exact: true }).waitFor();
        assert.equal(await dialog.getByText('How to set this up', { exact: true }).count(), 0);
        const homebrew = format(dialog, 'mermaid').getByText('Use Homebrew', { exact: true });
        const hasHomebrew = (await homebrew.count()) === 1;
        const checkAgain = dialog.locator('header').getByRole('button', { name: 'Check Again', exact: true });
        assert.equal(await checkAgain.locator('svg').count(), 1); // GB2-XQPTPS
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        for (const width of [1440, 940, 390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await dialog.waitFor();
          // GB2-F3666W: one browser task samples both edges after the responsive change.
          const geometry = await dialog.evaluate((element) => ({
            viewport: window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            disclosures: Array.from(element.querySelectorAll('summary'), (summary) => {
              const row = summary.closest('[data-component="content-item"]');
              const label = row?.querySelector('strong');
              const labelBox = label?.getBoundingClientRect();
              const summaryBox = summary.getBoundingClientRect();
              return {
                format: row?.getAttribute('data-renderer-format'),
                disclosure: summary.textContent?.trim(),
                labelLeft: labelBox?.left,
                labelWidth: labelBox?.width,
                summaryLeft: summaryBox.left,
                summaryWidth: summaryBox.width,
              };
            }),
            // GB2-8YY3TM: every path field fits its row and starts on the row's text edge.
            fields: Array.from(element.querySelectorAll('[data-plugin-path] input'), (input) => {
              const row = input.closest('[data-component="content-item"]');
              const label = row?.querySelector('strong') ?? input.closest('[data-plugin-path]')?.querySelector('label');
              return {
                input: input.getBoundingClientRect().toJSON(),
                row: row?.getBoundingClientRect().toJSON(),
                labelLeft: label?.getBoundingClientRect().left,
              };
            }),
          }));
          const observed = JSON.stringify(geometry);
          assert.equal(geometry.viewport, width, observed);
          assert.equal(geometry.scrollWidth, width, observed);
          assert.deepEqual(
            geometry.disclosures.map(({ format, disclosure }) => [format, disclosure]),
            hasHomebrew ? [['mermaid', 'Use Homebrew']] : [],
            observed,
          );
          // GB2-VNW790: the nested disclosure's leading edge aligns with the owning row text.
          for (const { labelLeft, labelWidth, summaryLeft, summaryWidth } of geometry.disclosures) {
            assert(labelWidth > 0 && summaryWidth > 0, `the rendered edges have width: ${observed}`);
            assert(Math.abs(labelLeft - summaryLeft) <= 1, `the disclosure has one content inset: ${observed}`);
          }
          assert.equal(geometry.fields.length, 5, observed);
          for (const { input, row } of geometry.fields) {
            assert(input.width > 0 && row && input.left >= row.left && input.right <= row.right, observed);
          }
          await capture(page, `GB2-W6XE14-guidance-${width}`);
        }

        if (captures) {
          await page.setViewportSize({ width: 2048, height: 1128 });
          await format(dialog, 'mermaid').getByRole('link', { name: 'Install Mermaid', exact: true }).waitFor();
          await capture(page, 'GB2-W6XE14-guidance-2048');
          await page.emulateMedia({ colorScheme: 'dark' });
          await page.setViewportSize({ width: 940, height: 900 });
          await format(dialog, 'mermaid').getByRole('link', { name: 'Install Mermaid', exact: true }).waitFor();
          await capture(page, 'GB2-W6XE14-guidance-dark-940');
          await page.emulateMedia({ colorScheme: 'light' });
          await page.setViewportSize({ width: 1440, height: 900 });
        }
        const installMermaid = format(dialog, 'mermaid').getByRole('link', { name: 'Install Mermaid', exact: true });
        assert.equal(await installMermaid.getAttribute('href'), 'https://github.com/mermaid-js/mermaid-cli');
        if (hasHomebrew) {
          await homebrew.click();
          await format(dialog, 'mermaid').getByText('brew install mermaid-cli', { exact: true }).waitFor();
          await capture(page, 'GB2-W6XE14-homebrew-1440');
        }
        // Typing a path saves it on commit, and the row reads it back as ready.
        await writeFile(tools(scratch).mmdc, 'synthetic executable metadata', { mode: 0o700 });
        await commit(mermaid, tools(scratch).mmdc);
        await format(dialog, 'mermaid').getByText('Ready', { exact: true }).waitFor();
        assert.equal(
          await field(format(dialog, 'mermaid'), 'Mermaid CLI executable').inputValue(),
          tools(scratch).mmdc,
        );
        assert.deepEqual(await savedPlugins(settings), { mermaid: tools(scratch).mmdc });
        await capture(page, 'renderers-setup-1440');
        // Installing the jar after launch is noticed by Check Again.
        await writeFile(tools(scratch).jar, 'jar');
        await checkAgain.click();
        await format(dialog, 'plantuml').getByText('Ready', { exact: true }).waitFor();
        assert.equal(await dialog.getByText(/A changed setting needs a restart/u).count(), 0);
      },
      {
        environment: ({ scratch }) => {
          const path = tools(scratch);
          for (const file of [path.adapter, path.dot, path.java]) writeFileSync(file, 'x');
          return {
            GLASSBOX_CONTENT_RENDERER: path.adapter,
            GLASSBOX_GRAPHVIZ_EXECUTABLE: path.dot,
            GLASSBOX_JAVA_EXECUTABLE: path.java,
            GLASSBOX_PLANTUML_JAR: path.jar,
          };
        },
      },
    );
  },
);

// GB2-6W6YAX: a new line comment's field takes focus when it opens, from a pointer or the keyboard.
test('GB2-6W6YAX focuses the line comment field when it opens', async () => {
  await withWorkbench(async (page, url, { repo }) => {
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await page.getByRole('treeitem', { name: /bundle\.ts/u }).click();
    const add = commentLine(page, 1);
    const field = page
      .getByRole('region', { name: 'Discussion' })
      .getByRole('textbox', { name: 'Comment', exact: true });
    const focused = () => field.evaluate((element) => element === document.activeElement);
    for (const width of [1440, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await add.waitFor();
      // A real pointer click on the control.
      await add.hover();
      const box = await add.boundingBox();
      assert(box !== null && box.width > 0);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'discussion-text');
      await page.keyboard.type('Typed at once');
      assert.equal(await field.inputValue(), 'Typed at once');
      await capture(page, `GB2-6W6YAX-pointer-${width}`);
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await field.waitFor({ state: 'detached' });
      // The keyboard: Enter on the control.
      await add.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'discussion-text');
      assert(await focused());
      assert.equal(await field.inputValue(), '', 'a new comment starts empty');
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await field.waitFor({ state: 'detached' });
    }
  });
});

// GB2-1AFY7W: starting another comment does not discard a new comment that has text.
test('GB2-1AFY7W keeps a non-empty comment draft when another line is chosen', async () => {
  await withWorkbench(async (page, url, { repo }) => {
    await writeFile(join(repo, 'notes.txt'), 'one\ntwo\nthree\n');
    execFileSync('git', ['add', 'notes.txt'], { cwd: repo, windowsHide: true });
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await page.getByRole('treeitem', { name: /notes\.txt/u }).click();
    const inspector = page.getByRole('region', { name: 'Discussion' });
    const field = inspector.getByRole('textbox', { name: 'Comment', exact: true });
    const start = async (line) => {
      const add = commentLine(page, line);
      await add.hover();
      await add.click();
    };
    await start(1);
    await inspector.getByText('After line 1').waitFor();
    // An empty new comment moves to the next line chosen.
    await start(2);
    await inspector.getByText('After line 2').waitFor();
    await field.fill('Half-written thought');
    // With text, another line leaves the draft where it is.
    await start(3);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await inspector.getByText('After line 3').count(), 0);
    await inspector.getByText('After line 2').waitFor();
    assert.equal(await field.inputValue(), 'Half-written thought');
    await capture(page, 'GB2-1AFY7W-kept-draft-1440');
    // Whitespace alone is not work to keep.
    await field.fill('   ');
    await start(3);
    await inspector.getByText('After line 3').waitFor();
    assert.equal(await field.inputValue(), '');
  });
});

// GB2-CZRG57: a drag selection in a long diff keeps its start while the diff scrolls past the rendered rows.
test('GB2-CZRG57 keeps a long drag selection in a windowed diff', { timeout: 180_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const folder = join(dirname(repo), 'Selection Review');
    await mkdir(folder);
    const git = (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
        cwd: folder,
        windowsHide: true,
      });
    const text = (tag) =>
      `${Array.from({ length: 5_000 }, (_, index) => `item${index} = ${tag}${index};`).join('\n')}\n`;
    git('init', '-q', '--initial-branch=review');
    await writeFile(join(folder, 'items.txt'), text('old'));
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
    await writeFile(join(folder, 'items.txt'), text('new'));
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await page.getByRole('treeitem', { name: /items\.txt/u }).click();
    const diff = page.locator('.text-diff[data-virtual]');
    const start = diff.getByText('item3 = old3;', { exact: true });
    await start.waitFor();
    const frames = () =>
      page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    // A real pointer drag from line 4 while the diff scrolls far past the first rendered rows. Line 4 is measured
    // once its place holds for a frame, so a late layout change cannot move another line under the pointer.
    let from = null;
    for (let attempt = 0; attempt < 20 && from === null; attempt++) {
      const before = await start.boundingBox();
      await frames();
      const after = await start.boundingBox();
      if (before !== null && after !== null && before.x === after.x && before.y === after.y) from = after;
    }
    const box = await diff.boundingBox();
    assert(from !== null && box !== null, 'line 4 settles in place');
    // Press at the left edge of the first glyph: with narrower CI fonts a press 4px in lands after the "i".
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    const pressed = await page.evaluate(() => ({
      text: getSelection().anchorNode?.parentElement?.closest('.diff-cell')?.textContent ?? '',
      scrollTop: document.querySelector('.text-diff[data-virtual]')?.scrollTop,
    }));
    assert.match(pressed.text, /item3 = old3;/u, `the press lands on line 4: ${JSON.stringify(pressed)}`);
    await page.mouse.move(box.x + box.width / 4, box.y + box.height - 10, { steps: 4 });
    for (let step = 0; step < 16; step++) {
      await page.mouse.wheel(0, 600);
      await frames();
      await page.mouse.move(box.x + box.width / 4 + (step % 2), box.y + box.height - 10);
    }
    await page.mouse.up();
    await frames();
    const selected = await page.evaluate(() => getSelection().toString());
    assert.match(selected, /^item3 = old3;|item3 = old3;/u, 'the selection still starts at line 4');
    const lines = selected.split('\n').filter((line) => /item\d+ = old\d+;/u.test(line)).length;
    assert(lines > 300, `the selection reaches far past the first window: ${lines} lines`);
    assert(await start.evaluate((element) => element.isConnected), 'the starting row stays rendered');
    await capture(page, 'GB2-CZRG57-long-selection-1440');
    // Without a selection, scrolling on drops the rows far above the viewport again.
    await page.evaluate(() => getSelection().removeAllRanges());
    await diff.hover();
    await page.mouse.wheel(0, 20_000);
    await start.waitFor({ state: 'detached' });
  });
});

// GB2-51GSNA: the Changed Files tree selects several files with the platform's modifier keys; the comparison shows
// the active one.
test('GB2-51GSNA selects several changed files with modifier keys', { timeout: 120_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    const row = (name) => page.getByRole('treeitem', { name: new RegExp(`${name.replace('.', '\\.')}`, 'u') });
    const title = page.locator('header[aria-label="Comparison"] [role="heading"][aria-level="1"]');
    const selected = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('[role="treeitem"][aria-selected="true"]'), (item) =>
          item.textContent.trim().replace(/\s*[MAD]$/u, ''),
        ),
      );
    await row('bundle.ts').click();
    await page.locator('.text-diff').waitFor();
    assert.deepEqual(await selected(), ['bundle.ts']);
    assert.equal((await title.innerText()).trim(), 'bundle.ts');

    // Cmd-click on macOS, Ctrl-click elsewhere, adds a file and opens it.
    await row('flow.dot').click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 2);
    assert.deepEqual(await selected(), ['bundle.ts', 'flow.dot']);
    // GB2-NXF851: the comparison shows both files.
    await page.waitForFunction(() =>
      document.querySelector('header[aria-label="Comparison"] [aria-level="1"]')?.textContent.includes('2 Files'),
    );
    // The same gesture removes it; the remaining file is shown.
    await row('flow.dot').click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 1);
    assert.deepEqual(await selected(), ['bundle.ts']);
    await page.waitForFunction(() =>
      document.querySelector('header[aria-label="Comparison"] [aria-level="1"]')?.textContent.includes('bundle.ts'),
    );

    // Shift-click selects the visible range from the anchor (a plain click sets it) and keeps the open file.
    await row('bundle.ts').click();
    await row('mark.svg').click({ modifiers: ['Shift'] });
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 4);
    assert.deepEqual(await selected(), ['bundle.ts', 'flow.dot', 'long.txt', 'mark.svg']);
    await page.waitForFunction(() =>
      document.querySelector('header[aria-label="Comparison"] [aria-level="1"]')?.textContent.includes('4 Files'),
    );
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await capture(page, `GB2-51GSNA-range-${index}-${width}`);
    }
    await row('mark.svg').waitFor();

    // A context menu inside the group keeps it; outside it, it selects just that row.
    await row('long.txt').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Mark 4 Files Reviewed', exact: true }).waitFor();
    assert.deepEqual(await selected(), ['bundle.ts', 'flow.dot', 'long.txt', 'mark.svg']);
    await page.keyboard.press('Escape');
    await page.getByRole('menuitem', { name: 'Mark 4 Files Reviewed', exact: true }).waitFor({ state: 'hidden' });

    // A plain click replaces the selection.
    await row('long.txt').click();
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 1);
    assert.deepEqual(await selected(), ['long.txt']);

    // The keyboard extends from the anchor.
    await row('long.txt').focus();
    await page.keyboard.press('Shift+ArrowUp');
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 2);
    assert.deepEqual(await selected(), ['flow.dot', 'long.txt']);

    // Going back through file history opens one file and leaves the set.
    await page.getByRole('button', { name: 'Previous File Visit', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 1);
    assert.deepEqual(await selected(), ['bundle.ts']);
  });
});

// GB2-CT90CY: the Changed Files menus act on every selected file.
test('GB2-CT90CY file actions apply to every selected file', { timeout: 120_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    await enableTextClipboard(page, url);
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    const row = (name) => page.getByRole('treeitem', { name: new RegExp(name.replace('.', '\\.'), 'u') });
    const reviewed = (count) =>
      page.waitForFunction(
        (expected) => new RegExp(`Files Reviewed\\s+${expected} of 4`, 'u').test(document.body.innerText),
        count,
      );
    await row('bundle.ts').click();
    await page.locator('.text-diff').waitFor();
    await reviewed(0);
    await row('flow.dot').click({ modifiers: ['Shift'] });
    await row('mark.svg').click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 3);

    // The toolbar menu counts the files and disables commands that open one file at a time.
    let menu = await openFileActions(page);
    for (const name of ['Mark 3 Files Reviewed', 'Copy 3 Relative Paths', 'Copy 3 Absolute Paths']) {
      assert.equal(await fileCommand(menu, name).isDisabled(), false, name);
    }
    for (const name of ['Reveal in File Manager', 'Open in Default Editor']) {
      assert.equal(await fileCommand(menu, name).isDisabled(), true, name);
    }
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 390) await page.getByRole('button', { name: 'Show Files', exact: true }).click();
      if (index > 0) menu = await openFileActions(page);
      assert.equal(await page.locator('[role="treeitem"][aria-selected="true"]').count(), 3);
      await capture(page, `GB2-CT90CY-menu-${index}-${width}`);
      if (index < 3) {
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden' });
      }
    }
    await fileCommand(menu, 'Mark 3 Files Reviewed').click();
    await reviewed(3);

    // The context menu inside the group acts on the group too.
    await row('flow.dot').click({ button: 'right' });
    const context = page.getByRole('menuitem', { name: 'Mark 3 Files as Unreviewed', exact: true });
    await context.waitFor();
    assert.equal(await page.locator('[role="treeitem"][aria-selected="true"]').count(), 3);
    await page.getByRole('menuitem', { name: 'Copy 3 Relative Paths', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '3 relative paths copied.' }).waitFor();
    // The Windows clipboard stores line breaks as CRLF.
    assert.deepEqual((await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/u), [
      'bundle.ts',
      'flow.dot',
      'mark.svg',
    ]);
    await fileCommand(await openFileActions(page), 'Copy 3 Absolute Paths').click();
    await page.getByRole('status').filter({ hasText: '3 absolute paths copied.' }).waitFor();
    const absolute = (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/u);
    const checkout = await realpath(repo);
    assert.deepEqual(
      absolute.map((path) => path.replaceAll('\\', '/')),
      ['bundle.ts', 'flow.dot', 'mark.svg'].map((name) => join(checkout, name).replaceAll('\\', '/')),
    );
    await fileCommand(await openFileActions(page), 'Mark 3 Files as Unreviewed').click();
    await reviewed(0);

    // The marks persist with the comparison: reload, select two, and mark only those.
    await row('long.txt').click();
    await row('mark.svg').click({ modifiers: ['ControlOrMeta'] });
    await fileCommand(await openFileActions(page), 'Mark 2 Files Reviewed').click();
    await reviewed(2);
    await page.reload();
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await reviewed(2);
  });
});

// GB2-N7C83S: a card's lines show their threads and take comments anchored to that card's file and revision.
test('GB2-N7C83S cards show threads under their lines and comment on the card file', { timeout: 120_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    const row = (name) => page.getByRole('treeitem', { name: new RegExp(name.replace('.', '\\.'), 'u') });
    const inspector = page.getByRole('region', { name: 'Discussion', exact: true });
    const card = (path) => page.locator(`[data-selected-file][aria-label="${path}"]`);
    const line = (path, number, side = 'after') =>
      card(path).locator(`.diff-cell:is([data-side="${side}"], [data-side="both"])[data-${side}-line="${number}"]`);
    const comment = async (text) => {
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill(text);
      const created = page.waitForResponse(
        (response) =>
          response.url().endsWith('/discussion') && response.request().postDataJSON().operation?.kind === 'create',
      );
      await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
      const response = await created;
      assert(response.ok(), await response.text());
      return response.request().postDataJSON();
    };

    // A thread saved on long.txt while it is the one file shows under its line once long.txt is a card.
    await row('long.txt').click();
    await commentLine(page, 2).click();
    await inspector.getByText('long.txt · After line 2', { exact: true }).waitFor();
    await comment('Synthetic note on the long file.');
    await row('bundle.ts').click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(() => document.querySelectorAll('[data-selected-file]').length === 2);
    await card('long.txt').getByText('Synthetic note on the long file.').waitFor();

    // A click on the other card's line comments on that card's file at its revision; the cards stay.
    await line('bundle.ts', 1).click();
    await inspector.getByText('bundle.ts · After line 1', { exact: true }).waitFor();
    const created = await comment('Synthetic note on the bundle.');
    assert.equal(created.selection.path, 'bundle.ts');
    assert.equal(created.operation.anchor.path, 'bundle.ts');
    assert.deepEqual(created.operation.anchor.target, { kind: 'line', start: 1, end: 1 });
    assert.equal(typeof created.operation.anchor.revision, 'string');
    await card('bundle.ts').getByText('Synthetic note on the bundle.').waitFor();
    assert.equal(await page.locator('[data-selected-file]').count(), 2);
    assert.equal(await page.locator('[role="treeitem"][aria-selected="true"]').count(), 2);

    // Opening a thread under the other card shows that thread alone, in its own file.
    await card('long.txt').getByText('Synthetic note on the long file.').click();
    await inspector.getByText('long.txt · After line 2', { exact: true }).waitFor();
    assert.equal(
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).inputValue(),
      'Synthetic note on the long file.',
    );
    assert.equal(await inspector.getByText('This comment refers to an earlier version of the file.').count(), 0);

    // An unsaved new comment stays open when a line of another card is clicked (GB2-1AFY7W).
    await line('long.txt', 5).click();
    await inspector.getByText('long.txt · After line 5', { exact: true }).waitFor();
    await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Draft in progress');
    await line('bundle.ts', 1).click();
    await inspector.getByText('long.txt · After line 5', { exact: true }).waitFor();
    assert.equal(
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).inputValue(),
      'Draft in progress',
    );
    await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();

    // The line cursor reaches a card's lines from the keyboard, and Enter comments on that card's file.
    await line('bundle.ts', 1).click();
    await inspector.getByText('bundle.ts · After line 1', { exact: true }).waitFor();
    await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();
    await line('long.txt', 3).click();
    await inspector.getByText('long.txt · After line 3', { exact: true }).waitFor();
    await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();
    await card('long.txt').locator('.diff-cell[data-cursor]').first().focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Comment on After Line 4');
    assert(
      await page.evaluate(
        () => document.activeElement?.closest('[data-selected-file]')?.getAttribute('aria-label') === 'long.txt',
      ),
    );
    await page.keyboard.press('Enter');
    await inspector.getByText('long.txt · After line 4', { exact: true }).waitFor();
    await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();
    await card('bundle.ts').getByText('Synthetic note on the bundle.').click();
    await inspector.getByText('bundle.ts · After line 1', { exact: true }).waitFor();
    // The card's own revision is current, so its thread is not stale.
    assert.equal(await inspector.getByText('This comment refers to an earlier version of the file.').count(), 0);
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      // A narrow window lays the Inspector over the cards; close it to see them.
      if (width === 390) {
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Show Inspector', exact: true }).first().waitFor();
      }
      // Resizing re-renders the cards, so find the thread afresh.
      await card('bundle.ts').getByText('Synthetic note on the bundle.').waitFor();
      await page.evaluate(() =>
        document.querySelector('[data-selected-file] .line-discussion')?.scrollIntoView({ block: 'nearest' }),
      );
      await capture(page, `GB2-N7C83S-card-threads-${width}`);
    }
  });
});

// GB2-K06SPH: one Find runs through every shown card in list order, rendering a long card's row as it is reached.
test('GB2-K06SPH Find steps through matches across cards and long cards', { timeout: 120_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    // A long card that renders only the rows near the viewport, with one match at its very end.
    const huge = Array.from({ length: 3000 }, (_, index) => `line ${index + 1}\n`);
    huge[2999] = 'needle at the end\n';
    await writeFile(join(repo, 'huge.txt'), huge.join(''));
    const long = Array.from({ length: 100 }, (_, index) => `new ${index}\n`);
    long[49] = 'a needle in the middle\n';
    await writeFile(join(repo, 'long.txt'), long.join(''));
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    const row = (name) => page.getByRole('treeitem', { name: new RegExp(name.replace('.', '\\.'), 'u') });
    const toolbar = page.getByRole('region', { name: 'Comparison', exact: true });
    const field = toolbar.getByRole('searchbox', { name: 'Find in Diff' });
    const readout = (text) =>
      page.waitForFunction(
        (expected) =>
          [...document.querySelectorAll('*')].some(
            (element) =>
              element.children.length === 0 && element.textContent?.trim() === expected && element.checkVisibility(),
          ),
        text,
      );
    // The card that holds the current match, and whether that match is within the viewport.
    const current = () =>
      page.evaluate(() => {
        const marks = document.querySelectorAll('[data-selected-file] mark[data-find="current"]');
        const mark = marks[0];
        if (marks.length !== 1 || mark === undefined) return { count: marks.length };
        const box = mark.getBoundingClientRect();
        return {
          count: 1,
          card: mark.closest('[data-selected-file]')?.getAttribute('aria-label'),
          shown: box.top >= 0 && box.bottom <= window.innerHeight,
        };
      });
    await row('huge.txt').click();
    await page.locator('.text-diff').waitFor();
    await row('long.txt').click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(() => document.querySelectorAll('[data-selected-file] .text-diff').length === 2);

    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f');
    await field.waitFor();
    await field.fill('needle');
    await readout('1 of 2');
    // The list puts long.txt first, so its match is the first; the new huge.txt follows.
    await page.waitForFunction(
      () => document.querySelectorAll('[data-selected-file] mark[data-find="current"]').length === 1,
    );
    await page.waitForFunction(() => {
      const mark = document.querySelector('[data-selected-file] mark[data-find="current"]');
      const box = mark?.getBoundingClientRect();
      return box !== undefined && box.top >= 0 && box.bottom <= window.innerHeight;
    });
    assert.deepEqual(await current(), { count: 1, card: 'long.txt', shown: true });
    assert.equal(
      await page.locator('[data-selected-file][aria-label="huge.txt"] mark[data-find]').count(),
      0,
      'the long card has not rendered its last row yet',
    );

    await page.keyboard.press('Enter');
    await readout('2 of 2');
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-selected-file] mark[data-find="current"]')
          ?.closest('[data-selected-file]')
          ?.getAttribute('aria-label') === 'huge.txt',
    );
    await page.waitForFunction(() => {
      const box = document.querySelector('[data-selected-file] mark[data-find="current"]')?.getBoundingClientRect();
      return box !== undefined && box.top >= 0 && box.bottom <= window.innerHeight;
    });
    assert.deepEqual(await current(), { count: 1, card: 'huge.txt', shown: true });
    await capture(page, 'GB2-K06SPH-find-long-card-1440');
    // Next wraps back to the first card; Previous Match does the same in reverse.
    await page.keyboard.press('Enter');
    await readout('1 of 2');
    await toolbar.getByRole('button', { name: 'Previous Match', exact: true }).click();
    await readout('2 of 2');
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await page.evaluate(() =>
        document.querySelector('[data-selected-file] mark[data-find="current"]')?.scrollIntoView({ block: 'center' }),
      );
      await capture(page, `GB2-K06SPH-find-cards-${width}`);
    }
    // A query with no match says so.
    await field.fill('absent text');
    await readout('No matches');
    assert(await toolbar.getByRole('button', { name: 'Next Match', exact: true }).isDisabled());
  });
});

// GB2-NXF851: several selected files show as cards in a sunken comparison, in the order of the list.
test('GB2-NXF851 shows every selected file as a card in a sunken comparison', { timeout: 120_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    // A new file long enough that its card renders only the rows near the viewport (GB2-2N5PPJ).
    await writeFile(join(repo, 'huge.txt'), Array.from({ length: 3000 }, (_, index) => `line ${index + 1}\n`).join(''));
    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    const row = (name) => page.getByRole('treeitem', { name: new RegExp(name.replace('.', '\\.'), 'u') });
    const title = page.locator('header[aria-label="Comparison"] [role="heading"][aria-level="1"]');
    const cards = page.locator('[data-selected-file]');
    await row('long.txt').click();
    await page.locator('.text-diff').waitFor();
    // Toggled in reverse list order; the cards still follow the list.
    await row('bundle.ts').click({ modifiers: ['ControlOrMeta'] });
    await row('mark.svg').click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(() => document.querySelectorAll('[data-selected-file]').length === 3);
    assert.equal((await title.innerText()).trim(), '3 Files');
    assert.deepEqual(await cards.evaluateAll((items) => items.map((item) => item.getAttribute('aria-label'))), [
      'bundle.ts',
      'long.txt',
      'mark.svg',
    ]);
    // Each card loads its own content: a text diff, and both sides of an image (GB2-JP199Z).
    await cards.nth(0).locator('.text-diff').waitFor();
    const media = cards.nth(2);
    await media.locator('img[data-media-side="before"]').waitFor();
    await media.locator('img[data-media-side="after"]').waitFor();
    assert.equal(await media.getByRole('button', { name: 'Open This File', exact: true }).count(), 0);
    assert.equal(
      await page
        .locator('.selected-files-view')
        .evaluate((view) => view.closest('[data-appearance]')?.dataset.appearance),
      'sunken',
    );
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const box = await cards.nth(0).boundingBox();
      assert.ok(box !== null && box.width > 200, `the first card has room at ${width}`);
      await capture(page, `GB2-NXF851-cards-${index}-${width}`);
    }
    // Layout applies to every card.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Inline', exact: true }).click();
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('[data-selected-file] .text-diff')).every(
        (diff) => diff.dataset.layout === 'inline',
      ),
    );
    await page.getByRole('button', { name: 'Side by Side', exact: true }).click();

    // An image card's Focus shows one side in that card, and Exit Focus brings both back (GB2-JP199Z).
    await media.scrollIntoViewIfNeeded();
    await media.locator('img[data-media-side="after"]').evaluate((image) => image.decode());
    await capture(page, 'GB2-JP199Z-media-card-1440');
    assert.equal(
      await page.getByRole('button', { name: 'Comment on Whole After Image', exact: true }).count(),
      0,
      'no one file is the comment target while several show',
    );
    assert.equal(await media.locator('.media-diff__region').count(), 0, 'region comments stay with one file');
    await media.getByRole('button', { name: 'Focus Before Image', exact: true }).click();
    await media.locator('img[data-media-side="after"]').waitFor({ state: 'detached' });
    await media.locator('img[data-media-side="before"]').waitFor();
    await capture(page, 'GB2-JP199Z-media-card-focus-1440');
    await media.getByRole('button', { name: 'Exit Focus', exact: true }).click();
    await media.locator('img[data-media-side="after"]').waitFor();
    for (const width of [940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      // Measure once the resized layout has settled.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const [card, after] = await Promise.all([
        media.boundingBox(),
        media.locator('img[data-media-side="after"]').boundingBox(),
      ]);
      assert.ok(card !== null && after !== null && after.width > 0, `the image shows at ${width}`);
      assert.ok(after.x + after.width <= card.x + card.width + 0.5, `the image stays inside its card at ${width}`);
      // The images share the card's inset with its title, not an inset of their own.
      const [heading, before] = await Promise.all([
        media.getByRole('heading', { name: 'mark.svg' }).boundingBox(),
        media.locator('[data-media-region-side="before"]').boundingBox(),
      ]);
      assert.ok(
        Math.abs(heading.x - before.x) <= 1,
        `the image lines up with the card title at ${width}: ${JSON.stringify([heading, before])}`,
      );
      if (width === 390) {
        await media.scrollIntoViewIfNeeded();
        await capture(page, 'GB2-JP199Z-media-card-390');
      }
    }

    // A long card shows its whole diff in place, rendering only the rows near the pane's viewport (GB2-2N5PPJ).
    await row('huge.txt').click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(() => document.querySelectorAll('[data-selected-file]').length === 4);
    const huge = page.locator('[data-selected-file][aria-label="huge.txt"]');
    const windowed = huge.locator('.text-diff[data-virtual]');
    await windowed.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Open This File', exact: true }).count(), 0);
    const cells = () => windowed.locator('.diff-cell').count();
    assert.ok((await cells()) < 1_000, `only part of the card renders: ${await cells()} cells`);
    assert.equal(
      await windowed.evaluate((diff) => diff.scrollHeight - diff.clientHeight),
      0,
      'the card does not scroll on its own',
    );
    const pane = async (action) =>
      huge.evaluate((card, step) => {
        let scroller = card.parentElement;
        while (scroller !== null && !/(auto|scroll)/u.test(getComputedStyle(scroller).overflowY)) {
          scroller = scroller.parentElement;
        }
        // The card's bottom, not the pane's: more cards load as the pane nears its end, which moves it.
        if (step === 'end')
          scroller.scrollTop += card.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
        if (step === 'card')
          scroller.scrollTop += card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        return scroller.scrollTop;
      }, action);
    const settle = () =>
      page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const lastLine = windowed.locator('.diff-cell[data-after-line="3000"]');
    const visible = async (locator) => {
      const [box, port] = await Promise.all([
        locator.boundingBox(),
        page.locator('.selected-files-view').evaluate((view) => {
          let scroller = view.parentElement;
          while (scroller !== null && !/(auto|scroll)/u.test(getComputedStyle(scroller).overflowY)) {
            scroller = scroller.parentElement;
          }
          const { top, bottom } = scroller.getBoundingClientRect();
          return { top, bottom };
        }),
      ]);
      return box !== null && box.y + box.height > port.top && box.y < port.bottom;
    };
    for (let attempt = 0; attempt < 10 && !((await lastLine.count()) > 0 && (await visible(lastLine))); attempt++) {
      await pane('end');
      await settle();
    }
    assert.ok(await visible(lastLine), 'the last line shows at the end of the card');
    assert.ok((await cells()) < 1_000, `the end renders a window too: ${await cells()} cells`);
    await capture(page, 'GB2-2N5PPJ-long-card-end-1440');
    // Back to the top of the card: its first lines render again.
    const firstLine = windowed.locator('.diff-cell[data-after-line="1"]');
    for (let attempt = 0; attempt < 10 && !((await firstLine.count()) > 0 && (await visible(firstLine))); attempt++) {
      await pane('card');
      await settle();
    }
    assert.ok(await visible(firstLine), 'the first line shows at the top of the card');
    // Narrow and back: the rows still follow the viewport.
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settle();
      await settle();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await pane('card');
      await settle();
      await settle();
      assert.ok(await visible(firstLine), `the card's first line shows at ${width}`);
      if (width === 390) await capture(page, 'GB2-2N5PPJ-long-card-390');
    }

    // A click on the file in the list shows that file alone, with its own tools.
    await row('huge.txt').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-selected-file]').length === 0);
    assert.equal((await title.innerText()).trim(), 'huge.txt');
    await page.locator('.text-diff[data-virtual]').waitFor();
    assert.deepEqual(
      await page.locator('[role="treeitem"][aria-selected="true"]').evaluateAll((items) => items.length),
      1,
    );
    assert.notEqual(
      await page
        .locator('header[aria-label="Comparison"]')
        .evaluate((header) => header.closest('[data-appearance]')?.dataset.appearance),
      'sunken',
    );
  });
});

// GB2-SS93CC: a long diff renders only the rows near the viewport, yet scrolling, Find, comments, layout changes
// and returning to the file reach every row.
test('GB2-SS93CC virtualizes a 20,000-line diff and keeps every row reachable', { timeout: 180_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const lines = 20_000;
    const folder = join(dirname(repo), 'Long Review');
    await mkdir(folder);
    const git = (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
        cwd: folder,
        windowsHide: true,
      });
    const text = (tag) =>
      `${Array.from({ length: lines }, (_, index) => `const value${index} = ${tag}${index};`).join('\n')}\n`;
    git('init', '-q', '--initial-branch=review');
    await writeFile(join(folder, 'long.ts'), text('old'));
    await writeFile(join(folder, 'short.txt'), 'a\n');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
    await writeFile(join(folder, 'long.ts'), text('new'));
    await writeFile(join(folder, 'short.txt'), 'b\n');

    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    const diff = page.locator('.text-diff[data-virtual]');
    const code = (value) => diff.getByText(value, { exact: true });
    const inView = (locator) =>
      locator.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const region = element.closest('.text-diff').getBoundingClientRect();
        return box.bottom > region.top && box.top < region.bottom;
      });
    await page.getByRole('treeitem', { name: /short\.txt/u }).waitFor();
    const clicked = Date.now();
    const pageClicked = await page.evaluate(() => performance.now());
    await page.getByRole('treeitem', { name: /long\.ts/u }).click();
    await code('const value0 = new0;').waitFor();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const firstFrame = Date.now() - clicked;
    const response = await page.evaluate(
      (start) =>
        Math.max(
          0,
          ...performance
            .getEntriesByType('resource')
            .filter((entry) => entry.startTime >= start)
            .map((entry) => entry.responseEnd - start),
        ),
      pageClicked,
    );
    const elements = () => diff.evaluate((element) => element.getElementsByTagName('*').length);
    console.log(
      `GB2-SS93CC click to frame ${firstFrame} ms, response ${Math.round(response)} ms, ${await elements()} elements`,
    );
    // Rendering every row took 6.1 s after the response (docs/benchmarks/2026-12-09-long-diff-rendering.md). The
    // server's diff time varies with machine load, so the budget covers only what the page does with it.
    assert(firstFrame - response < 1_500, `rendered ${Math.round(firstFrame - response)} ms after the response`);
    assert((await elements()) < 20_000, `only the window renders: ${await elements()} elements`);
    assert.equal(await code('const value19999 = new19999;').count(), 0);
    await capture(page, 'GB2-SS93CC-top-1440');

    // Scrolling to the end renders the last rows; the scroll height settles as rows are measured.
    const last = code('const value19999 = new19999;');
    for (let attempt = 0; attempt < 10 && ((await last.count()) === 0 || !(await inView(last))); attempt++) {
      await diff.evaluate((element) => element.scrollTo({ top: element.scrollHeight, behavior: 'instant' }));
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    await last.waitFor();
    assert(await inView(last), 'the last line is on screen');
    assert((await elements()) < 20_000);
    await capture(page, 'GB2-SS93CC-end-1440');

    // A wheel scroll back up moves through rows without losing its place.
    const before = await diff.evaluate((element) => element.scrollTop);
    await diff.hover();
    await page.mouse.wheel(0, -2_000);
    await page.waitForFunction((top) => {
      const element = document.querySelector('.text-diff[data-virtual]');
      return element !== null && element.scrollTop < top - 1_000;
    }, before);

    // Find reaches a match far outside the rendered rows.
    await page.keyboard.press('Control+f');
    const find = page.getByRole('searchbox', { name: 'Find in Diff' });
    await find.fill('new7500;');
    const match = diff.locator('mark[data-find="current"]').first();
    await match.waitFor();
    await page.waitForFunction(() => {
      const mark = document.querySelector('mark[data-find="current"]');
      const region = document.querySelector('.text-diff');
      if (mark === null || region === null) return false;
      const box = mark.getBoundingClientRect();
      const bounds = region.getBoundingClientRect();
      return box.top >= bounds.top && box.bottom <= bounds.bottom;
    });
    assert.match(await match.evaluate((element) => element.closest('.diff-cell').textContent), /value7500 = new7500;/u);
    await capture(page, 'GB2-SS93CC-find-1440');

    // A comment on that far line renders with its row and survives leaving the rows and coming back.
    const add = commentLine(page, 7501);
    await add.click();
    const editor = page.getByRole('textbox', { name: 'Comment', exact: true });
    await editor.fill('Synthetic far-line note');
    await page.getByRole('button', { name: 'Add Comment', exact: true }).click();
    await diff.getByText('Synthetic far-line note').first().waitFor();
    await diff.evaluate((element) => element.scrollTo({ top: 0, behavior: 'instant' }));
    await code('const value0 = new0;').waitFor();
    assert.equal(await diff.getByText('Synthetic far-line note').count(), 0, 'the far comment leaves with its row');
    await find.fill('new7500;');
    await page.keyboard.press('Enter');
    await diff.getByText('Synthetic far-line note').first().waitFor();

    // GB2-TXVC77: End and Home move the line cursor to rows the window has not rendered, and Enter comments there.
    const focusedOn = (label) =>
      page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, label);
    await diff.locator('.diff-cell[data-cursor]').focus();
    await focusedOn('Comment on After Line 7501');
    await page.keyboard.press('End');
    await focusedOn('Comment on After Line 20000');
    assert(await inView(page.locator('.text-diff .diff-cell[data-cursor]')), 'the last line is on screen');
    assert((await elements()) < 20_000, 'End keeps the diff windowed');
    await capture(page, 'GB2-TXVC77-end-long-diff-1440');
    await page.keyboard.press('Home');
    await focusedOn('Comment on After Line 1');
    assert(await inView(page.locator('.text-diff .diff-cell[data-cursor]')), 'the first line is on screen');
    await page.keyboard.press('ArrowLeft');
    await focusedOn('Comment on Before Line 1');
    await page.keyboard.press('End');
    await focusedOn('Comment on Before Line 20000');
    await page.keyboard.press('Enter');
    const farInspector = page.getByRole('region', { name: 'Discussion' });
    await farInspector.getByText('long.ts · Before line 20000', { exact: true }).waitFor();
    await farInspector.getByRole('button', { name: 'Cancel', exact: true }).click();
    await editor.waitFor({ state: 'detached' });

    // The inline layout has twice the rows and stays windowed.
    await page.getByRole('button', { name: 'Inline', exact: true }).click();
    await page.locator('.text-diff[data-virtual][data-layout="inline"]').waitFor();
    assert((await elements()) < 20_000);
    await capture(page, 'GB2-SS93CC-inline-1440');

    // Returning to the file restores where it was.
    await diff.evaluate((element) => element.scrollTo({ top: element.scrollHeight / 2, behavior: 'instant' }));
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const firstShown = async () =>
      diff.evaluate((element) => {
        const top = element.getBoundingClientRect().top;
        const cell = Array.from(element.querySelectorAll('.diff-cell[data-diff-row]')).find(
          (candidate) => candidate.getBoundingClientRect().bottom > top,
        );
        return Number(cell?.dataset.diffRow);
      });
    const middle = await firstShown();
    assert(middle > 10_000, `the middle of the diff: ${middle}`);
    await page.getByRole('treeitem', { name: /short\.txt/u }).click();
    await page.locator('.text-diff').getByText('b', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Previous File Visit', exact: true }).click();
    await diff.waitFor();
    await page.waitForFunction(async () => true);
    for (let attempt = 0; attempt < 20 && Math.abs((await firstShown()) - middle) > 2; attempt++) {
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    }
    assert(Math.abs((await firstShown()) - middle) <= 2, `returned near row ${middle}: ${await firstShown()}`);
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert(Number.isFinite(await firstShown()), 'rows still render after resizing');
      await capture(page, `GB2-SS93CC-resize-${index}-${width}`);
    }
  });
});

// HS2-XJWGYD: both images pan and zoom together, one side can be focused and left again, regions keep their place.
test(
  'HS2-XJWGYD synchronizes pan and zoom gestures across unequal images and focuses one side',
  {
    timeout: 90_000,
  },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const folder = join(dirname(repo), 'Gestures');
      await mkdir(folder);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: folder,
          windowsHide: true,
        });
      // The before image is wide and the after image square, so their scrollable ranges differ.
      const drawing = (width, height, fill) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#e7eaef"/><circle cx="${width / 2}" cy="${height / 2}" r="${height / 3}" fill="${fill}"/></svg>`;
      git('init', '-q', '--initial-branch=review');
      await writeFile(join(folder, 'mark.svg'), drawing(640, 360, '#506b91'));
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
      await writeFile(join(folder, 'mark.svg'), drawing(400, 400, '#3b7c68'));

      const button = (name) => page.getByRole('button', { name, exact: true });
      const before = page.locator('[data-media-region-side="before"]');
      const after = page.locator('[data-media-region-side="after"]');
      const zoomOf = () =>
        page
          .locator('.media-diff__image')
          .first()
          .evaluate((element) => element.style.width);
      const position = (locator) =>
        locator.evaluate((element) => ({
          x: element.scrollLeft / Math.max(1, element.scrollWidth - element.clientWidth),
          y: element.scrollTop / Math.max(1, element.scrollHeight - element.clientHeight),
          reach: element.scrollHeight - element.clientHeight,
        }));
      const regionFraction = () =>
        page
          .locator('.media-diff__region:not(.media-diff__region--draft)')
          .first()
          .evaluate((region) => {
            const image = region.closest('.media-diff__image').querySelector('img').getBoundingClientRect();
            const box = region.getBoundingClientRect();
            return {
              left: (box.left - image.left) / image.width,
              top: (box.top - image.top) / image.height,
              width: box.width / image.width,
              height: box.height / image.height,
            };
          });
      const close = (actual, expected, tolerance = 0.03) => {
        for (const key of Object.keys(expected)) {
          assert(Math.abs(actual[key] - expected[key]) <= tolerance, `${key}: ${actual[key]} vs ${expected[key]}`);
        }
      };
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
      await button('Open Comparison').click();
      await page.getByRole('treeitem', { name: /mark\.svg/ }).click();
      await page.getByRole('img', { name: 'After image' }).waitFor();
      await page.getByRole('img', { name: 'Before image' }).waitFor();

      // A saved region on the after image, drawn with the keyboard.
      await button('Add Region Comment').click();
      await after.focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      const inspector = page.getByRole('region', { name: 'Discussion' });
      await inspector.getByRole('textbox', { name: 'Comment', exact: true }).fill('Check the circle.');
      const created = page.waitForResponse(
        (reply) => reply.url().endsWith('/discussion') && reply.request().postDataJSON().operation?.kind === 'create',
      );
      await inspector.getByRole('button', { name: 'Add Comment', exact: true }).click();
      assert((await created).ok());
      await page.locator('.media-diff__region:not(.media-diff__region--draft)').first().waitFor();
      const saved = await regionFraction();
      close(saved, { left: 0.4, top: 0.4, width: 0.3, height: 0.3 });

      // Ctrl with the wheel zooms both images together, in steps, up to the toolbar's limit.
      assert.equal(await zoomOf(), '100%');
      const frame = await after.boundingBox();
      await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
      await page.keyboard.down('Control');
      for (let step = 0; step < 8; step++) await page.mouse.wheel(0, -100);
      await page.keyboard.up('Control');
      await page.waitForFunction(() => document.querySelector('.media-diff__image')?.style.width === '300%');
      assert.deepEqual(
        await page
          .locator('.media-diff__image')
          .evaluateAll((elements) => elements.map((element) => element.style.width)),
        ['300%', '300%'],
      );
      close(await regionFraction(), saved);
      await capture(page, 'gestures-zoom-1440');

      // Panning one pane moves the other to the same relative spot, whichever pane is dragged.
      await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
      await page.mouse.wheel(0, 200);
      await page.waitForFunction(() => document.querySelector('[data-media-region-side="after"]').scrollTop > 0);
      await page.waitForFunction(() => document.querySelector('[data-media-region-side="before"]').scrollTop > 0);
      const afterPan = await position(after);
      const beforePan = await position(before);
      assert(afterPan.reach > 0 && beforePan.reach > 0 && afterPan.reach !== beforePan.reach, 'the ranges differ');
      close(beforePan, { x: afterPan.x, y: afterPan.y }, 0.04);
      const side = await before.boundingBox();
      const previous = await after.evaluate((element) => element.scrollTop);
      await page.mouse.move(side.x + side.width / 2, side.y + side.height / 2);
      await page.mouse.wheel(0, 150);
      await page.waitForFunction(
        (earlier) => document.querySelector('[data-media-region-side="after"]').scrollTop !== earlier,
        previous,
      );
      const synced = await position(before);
      close(await position(after), { x: synced.x, y: synced.y }, 0.04);
      close(await regionFraction(), saved);
      await capture(page, 'gestures-pan-1440');

      // Focus shows one side alone at the same zoom; Exit Focus and Escape bring the earlier view back.
      await button('Focus After Image').click();
      await before.waitFor({ state: 'detached' });
      await button('Exit Focus').waitFor();
      assert.equal(await zoomOf(), '300%');
      close(await regionFraction(), saved);
      await page.keyboard.down('Control');
      await page.mouse.move(frame.x + frame.width / 2, frame.y + 100);
      await page.mouse.wheel(0, 100);
      await page.keyboard.up('Control');
      await page.waitForFunction(() => document.querySelector('.media-diff__image')?.style.width === '275%');
      close(await regionFraction(), saved);
      await capture(page, 'gestures-focus-1440');
      await button('Exit Focus').click();
      await before.waitFor();
      await after.waitFor();
      assert.equal(await zoomOf(), '300%', 'leaving focus restores the zoom it started from');
      assert.equal(await button('Exit Focus').count(), 0);
      close(await regionFraction(), saved);

      await button('Focus Before Image').click();
      await after.waitFor({ state: 'detached' });
      await before.focus();
      await page.keyboard.press('Escape');
      await after.waitFor();
      assert.equal(await button('Exit Focus').count(), 0);

      // Choosing a mode from the toolbar is not a focus, so there is nothing to exit.
      await button('After Image').click();
      await before.waitFor({ state: 'detached' });
      assert.equal(await button('Exit Focus').count(), 0);
      await button('Side by Side').click();
      for (const width of [940, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      }
    });
  },
);

// HS2-E3YMJ5: the symbol outline jumps to declarations on the chosen side of a split comparison.
test(
  'GB2-ECR1PB GB2-46WFDK GB2-G9DS96 the symbol outline follows file visits and opens at every width',
  { timeout: 90_000 },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: repo,
          windowsHide: true,
        });
      await writeFile(
        join(repo, 'outline.ts'),
        'export function alpha() { return 1; }\nexport class Box {\n  open() { return 1; }\n}\nexport function beta() { return 2; }\n',
      );
      await writeFile(join(repo, 'notes.md'), '# Notes\n');
      await writeFile(join(repo, 'gone.ts'), 'export function vanished() { return 0; }\n');
      git('add', 'outline.ts', 'notes.md', 'gone.ts');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'outline fixtures');
      // After: two header lines push every declaration down, and one function is new.
      await writeFile(
        join(repo, 'outline.ts'),
        '// header\n// header two\nexport function alpha() { return 1; }\nexport class Box {\n  open() { return 1; }\n}\nexport function beta() { return 2; }\nexport function gamma() { return 3; }\n',
      );
      await writeFile(join(repo, 'notes.md'), '# Notes\nmore\n');
      await rm(join(repo, 'gone.ts'));
      const dialog = page.getByRole('dialog', { name: 'Symbol Outline' });
      const tree = dialog.getByRole('tree', { name: 'Symbols' });
      const symbol = (name) => tree.getByRole('treeitem', { name: new RegExp(`^${name}\\b`, 'u') });
      const outlineButton = page.getByRole('button', { name: 'Symbol Outline', exact: true });
      const filename = page.getByRole('heading', { name: 'outline.ts', exact: true });
      const target = page.locator('[data-definition-target]');
      const openOutline = async () => {
        await outlineButton.click();
        await dialog.waitFor();
        await tree.waitFor();
      };
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(repo);
      await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();

      // After is the default side, with nested members and the declaration that exists only there.
      await page.getByRole('treeitem', { name: /outline\.ts/u }).click();
      for (const [state, width] of [
        ['wide', 1440],
        ['medium', 940],
        ['narrow', 390],
        ['restored', 1440],
      ]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForFunction((expected) => window.innerWidth === expected, width);
        await filename.waitFor();
        if (width === 390) {
          await page.getByRole('button', { name: 'More Tools', exact: true }).click();
          assert.equal(await outlineButton.isVisible(), false);
          const menuOutline = page.getByRole('menuitem', { name: 'Symbol Outline', exact: true });
          await menuOutline.waitFor();
          await capture(page, 'GB2-ECR1PB-outline-390-compact-menu');
          await menuOutline.click();
          await symbol('gamma').waitFor();
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });
        } else {
          await outlineButton.waitFor();
          assert.equal(await outlineButton.isEnabled(), true);
          // GB2-BFDT87: wait for measurable controls and sample their order in the same frame.
          const sample = await page.waitForFunction(() => {
            const toolbar = document.querySelector('header[aria-label="Comparison"]');
            if (!toolbar) return null;
            const parts = ['Previous File Visit', 'Next File Visit', 'Symbol Outline'].map((label) =>
              toolbar.querySelector(`button[aria-label="${label}"]`),
            );
            parts.push(toolbar.querySelector('[role="heading"][aria-level="1"]'));
            const boxes = parts.map((element) => element?.getBoundingClientRect().toJSON());
            return boxes.every((box) => box?.width > 0 && box.height > 0) ? boxes : null;
          });
          const layout = await sample.jsonValue();
          await sample.dispose();
          const observed = JSON.stringify(layout);
          for (let index = 1; index < layout.length; index += 1) {
            const previous = layout[index - 1];
            const current = layout[index];
            assert(previous.right <= current.left + 1, observed);
            assert(current.top < previous.bottom && previous.top < current.bottom, observed);
          }
          await capture(page, `GB2-ECR1PB-outline-${width}-${state}`);
        }
      }
      await page.emulateMedia({ colorScheme: 'dark' });
      await capture(page, 'GB2-ECR1PB-outline-1440-dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await openOutline();
      await dialog.getByText('Choosing a symbol shows outline.ts on the After side.').waitFor();
      assert.deepEqual(
        await tree.getByRole('treeitem').evaluateAll((items) => items.map((item) => item.getAttribute('aria-level'))),
        ['1', '1', '2', '1', '1'],
      );
      await symbol('gamma').waitFor();
      await symbol('open').waitFor();
      await capture(page, 'outline-after-1440');
      await symbol('alpha').click();
      await dialog.waitFor({ state: 'hidden' });
      await target.waitFor();
      assert.equal(await target.getAttribute('data-after-line'), '3');

      // Before lists the earlier lines and reveals on the Before side; the target side is named in the dialog.
      await openOutline();
      await dialog.locator('[data-segment-value="before"]').click();
      await dialog.getByText('Choosing a symbol shows outline.ts on the Before side.').waitFor();
      await tree.getByRole('treeitem', { name: /^alpha\s+Line 1\b/u }).waitFor();
      assert.equal(await symbol('gamma').count(), 0, 'a declaration that exists only After is not listed Before');
      await capture(page, 'outline-before-1440');
      await symbol('alpha').click();
      await dialog.waitFor({ state: 'hidden' });
      await target.waitFor();
      assert.equal(await target.getAttribute('data-before-line'), '1');

      // Filtering keeps a match with its container, and the keyboard reaches a row and chooses it.
      await openOutline();
      await dialog.locator('[data-segment-value="after"]').click();
      await symbol('gamma').waitFor();
      await dialog.getByRole('searchbox', { name: 'Filter Symbols' }).fill('ope');
      await symbol('Box').waitFor();
      await symbol('open').waitFor();
      assert.equal(await symbol('alpha').count(), 0);
      await dialog.getByRole('searchbox', { name: 'Filter Symbols' }).fill('');
      await symbol('beta').focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await dialog.waitFor({ state: 'hidden' });
      await target.waitFor();
      assert.equal(
        await target.getAttribute('data-after-line'),
        '8',
        'ArrowDown from beta chose gamma on the After side',
      );

      // Layout: wide to narrow to wide with the dialog open.
      await openOutline();
      const sides = dialog.getByRole('group', { name: 'Show Symbols From', exact: true });
      const close = dialog.getByRole('button', { name: 'Close', exact: true });
      for (const [layout, width] of [
        ['wide', 1440],
        ['medium', 940],
        ['narrow', 390],
        ['restored-wide', 1440],
      ]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await symbol('gamma').waitFor();
        // GB2-3M2D1K: WebKit can sample the buttons mid-layout just after a resize; wait for two frames to agree.
        const group = await sides.elementHandle();
        const settled = await page.waitForFunction((element) => {
          const boxes = Array.from(element.querySelectorAll('button'), (control) => {
            const { width, y } = control.getBoundingClientRect();
            return { width, y };
          });
          const sample = JSON.stringify(boxes);
          const stable = boxes.length === 2 && boxes.every((box) => box.width > 0) && sample === element.dataset.sample;
          element.dataset.sample = sample;
          return stable ? boxes : null;
        }, group);
        await group.dispose();
        const [before, after] = await settled.jsonValue();
        await settled.dispose();
        assert(before && after && before.width > 0);
        assert(Math.abs(before.width - after.width) <= 1, 'the two sides share the available width');
        assert.equal(before.y, after.y);
        assert.equal(
          await sides.getByRole('button', { name: 'After', exact: true }).getAttribute('aria-pressed'),
          'true',
        );
        assert.equal(await close.count(), 1);
        await capture(page, `GB2-G9DS96-outline-${layout}`);
      }
      await close.click();
      await dialog.waitFor({ state: 'hidden' });
      await openOutline();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });

      // A deleted file has only its Before side; an unsupported file has no outline.
      await page.getByRole('treeitem', { name: /gone\.ts/u }).click();
      await openOutline();
      await dialog.getByText('gone.ts exists only on the Before side.').waitFor();
      assert.equal(await dialog.locator('[data-segment-value]').count(), 0);
      await symbol('vanished').click();
      await dialog.waitFor({ state: 'hidden' });
      await target.waitFor();
      assert.equal(await target.getAttribute('data-before-line'), '1');
      await page.getByRole('treeitem', { name: /notes\.md/u }).click();
      await outlineButton.and(page.locator('[title*="Rust, TypeScript, JavaScript and Python"]')).waitFor();
      assert.equal(await outlineButton.isDisabled(), true);
    });
  },
);

test('GB2-5WBQE7 outlines a distant card without loading it until chosen', { timeout: 90_000 }, async () => {
  await withWorkbench(async (page, url, { repo }) => {
    const folder = join(dirname(repo), 'All Selected Outlines');
    await mkdir(folder);
    const git = (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: folder, windowsHide: true });
    git('init', '-q', '--initial-branch=review');
    const filler = Array.from({ length: 54 }, (_, index) => `file-${String(index).padStart(2, '0')}.txt`);
    const baseline = Array.from({ length: 60 }, (_, index) => `before line ${index}`).join('\n') + '\n';
    for (const path of filler) await writeFile(join(folder, path), baseline);
    await writeFile(join(folder, 'tail.ts'), 'export function earliest() {}\n');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
    for (const path of filler) await writeFile(join(folder, path), baseline.replaceAll('before', 'after'));
    await writeFile(join(folder, 'tail.ts'), 'export function latest() {}\n');

    await page.goto(url);
    await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
    await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await page.getByRole('treeitem', { name: /tail\.ts/u }).click();
    await page.getByRole('treeitem', { name: /file-00\.txt/u }).click({ modifiers: ['Shift'] });

    const comparison = page.getByRole('region', { name: `${filler.length + 1} Selected Files`, exact: true });
    await comparison.getByText('after line 0', { exact: true }).first().waitFor();
    const card = comparison.getByRole('region', { name: 'tail.ts', exact: true });
    assert.equal(await card.count(), 0);
    let lateDiffs = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/v1/review/file' && request.postDataJSON()?.path === 'tail.ts')
        lateDiffs++;
    });

    await page.getByRole('button', { name: 'Symbol Outline', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Symbol Outline', exact: true });
    const latest = dialog.getByRole('treeitem', { name: /latest/u });
    await latest.waitFor();
    await dialog.getByRole('button', { name: 'Before', exact: true }).click();
    await dialog.getByRole('treeitem', { name: /earliest/u }).waitFor();
    await dialog.getByRole('button', { name: 'After', exact: true }).click();
    await latest.waitFor();
    assert.equal(lateDiffs, 0);
    assert.equal(await card.count(), 0);
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const box = await dialog.boundingBox();
      assert(box !== null && box.width > 0 && box.x >= 0 && box.x + box.width <= width);
      await capture(page, `GB2-5WBQE7-outline-${width}`);
    }

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches);
    await capture(page, 'GB2-5WBQE7-outline-dark-1440');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => matchMedia('(prefers-color-scheme: light)').matches);
    await latest.click();
    await dialog.waitFor({ state: 'hidden' });
    const cursor = card.locator('.diff-cell[data-cursor][data-after-line="1"]');
    await cursor.waitFor();
    await comparison.getByText('Loading File…', { exact: true }).first().waitFor({ state: 'hidden' });
    await page.waitForFunction(
      (element) => {
        if (element !== document.activeElement) return false;
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return element.contains(hit);
      },
      await cursor.elementHandle(),
    );
    await comparison.getByRole('button', { name: 'Show More Files', exact: true }).waitFor({ state: 'attached' });
    assert.equal(lateDiffs, 1);
    assert.equal(await comparison.count(), 1, 'revealing the card preserves the multi-file selection');
    await capture(page, 'GB2-5WBQE7-revealed-1440');
  });
});

// GB2-T8EFA6: while several files show as cards, Symbol Outline lists their declarations grouped by file, and a
// chosen one is shown in its card on the chosen side; one outside the card's lines opens its file alone.
test(
  'GB2-T8EFA6 Symbol Outline groups the cards by file and shows a declaration in its card',
  { timeout: 90_000 },
  async () => {
    await withWorkbench(async (page, url, { repo }) => {
      const folder = join(dirname(repo), 'Outline Cards');
      await mkdir(folder);
      const git = (...args) =>
        execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
          cwd: folder,
          windowsHide: true,
        });
      // `early` sits far above the one change, so the card's lines do not show it; `nearChange` is beside it.
      const alpha = (value) =>
        Array.from({ length: 60 }, (_, index) => {
          if (index === 0) return 'export function early() {';
          if (index === 1) return '  return 1;';
          if (index === 2) return '}';
          if (index === 49) return 'export function nearChange() {';
          if (index === 50) return `  return ${value};`;
          if (index === 51) return '}';
          return `// filler ${index}`;
        }).join('\n') + '\n';
      // A long card renders only the rows near the viewport; its one declaration sits near the end.
      const long = (tag) =>
        Array.from({ length: 450 }, (_, index) =>
          index === 447 ? 'export function tail() {' : index === 448 ? '}' : `// ${tag} ${index}`,
        ).join('\n') + '\n';
      git('init', '-q', '--initial-branch=review');
      await writeFile(join(folder, 'long.ts'), long('old'));
      await writeFile(join(folder, 'alpha.ts'), alpha(0));
      await writeFile(join(folder, 'notes.txt'), 'first\n');
      git('add', '.');
      git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'initial');
      await writeFile(join(folder, 'alpha.ts'), alpha(2));
      await writeFile(join(folder, 'long.ts'), long('new'));
      await writeFile(join(folder, 'beta.ts'), 'export class Beta {\n  run() {\n    return 0;\n  }\n}\n');
      await writeFile(join(folder, 'notes.txt'), 'second\n');

      const row = (name) => page.getByRole('treeitem', { name: new RegExp(name.replace('.', '\\.'), 'u') });
      const dialog = page.getByRole('dialog', { name: 'Symbol Outline' });
      const tree = dialog.getByRole('tree', { name: 'Symbols' });
      const symbol = (name) => tree.getByRole('treeitem', { name: new RegExp(`^${name}\\b`, 'u') });
      const outlineButton = page.getByRole('button', { name: 'Symbol Outline', exact: true });
      const openOutline = async () => {
        await outlineButton.click();
        await dialog.waitFor();
        await tree.waitFor();
      };
      // The focused line cell, the card it sits in, and whether it is on screen.
      const focused = () =>
        page.evaluate(() => {
          const cell = document.activeElement;
          const box = cell?.getBoundingClientRect();
          return {
            label: cell?.getAttribute('aria-label'),
            card: cell?.closest('[data-selected-file]')?.getAttribute('aria-label'),
            shown: box !== undefined && box.top >= 0 && box.bottom <= window.innerHeight,
          };
        });
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Repository Path', exact: true }).fill(folder);
      await page.getByRole('button', { name: 'Open Comparison', exact: true }).click();
      await row('alpha.ts').click();
      await page.locator('.text-diff').waitFor();
      await row('beta.ts').click({ modifiers: ['ControlOrMeta'] });
      await row('notes.txt').click({ modifiers: ['ControlOrMeta'] });
      await row('long.ts').click({ modifiers: ['ControlOrMeta'] });
      await page.waitForFunction(() => document.querySelectorAll('[data-selected-file] .text-diff').length === 4);
      await page.locator('[data-selected-file] .text-diff[data-virtual]').waitFor();

      // One tree: a group per TypeScript card in list order, none for the text file.
      await openOutline();
      await dialog.getByText("Choosing a symbol shows it in its file's card, on the After side.").waitFor();
      await symbol('run').waitFor();
      assert.deepEqual(
        await tree
          .getByRole('treeitem')
          .evaluateAll((items) =>
            items.map((item) => [item.getAttribute('aria-level'), item.textContent.split('Line ')[0].trim()]),
          ),
        [
          ['1', 'alpha.ts'],
          ['2', 'early'],
          ['2', 'nearChange'],
          ['1', 'long.ts'],
          ['2', 'tail'],
          ['1', 'beta.ts'],
          ['2', 'Beta'],
          ['3', 'run'],
        ],
      );
      for (const [index, width] of [1440, 940, 390, 1440].entries()) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForFunction((expected) => window.innerWidth === expected, width);
        await symbol('run').waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await capture(page, `GB2-T8EFA6-outline-cards-${index}-${width}`);
      }

      // The filter runs across files and drops a file with no match.
      await dialog.getByRole('searchbox', { name: 'Filter Symbols' }).fill('run');
      await page.waitForFunction(
        () => document.querySelectorAll('dialog[open] [role="tree"] [role="treeitem"]').length === 3,
      );
      assert.equal(await symbol('alpha\.ts').count(), 0);
      await dialog.getByRole('searchbox', { name: 'Filter Symbols' }).fill('');

      // A declaration the card shows: the line cursor lands on it in its card, on the After side.
      await symbol('nearChange').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('aria-label') === 'Comment on After Line 50',
      );
      assert.deepEqual(await focused(), { label: 'Comment on After Line 50', card: 'alpha.ts', shown: true });
      // A pointer choice leaves no focus ring, so the declaration keeps its own mark in its card.
      const marked = page.locator('[data-selected-file] .diff-cell[data-definition-target]');
      assert.deepEqual(
        await marked.evaluateAll((cells) =>
          cells.map((cell) => [
            cell.closest('[data-selected-file]').getAttribute('aria-label'),
            cell.dataset.afterLine,
          ]),
        ),
        [['alpha.ts', '50']],
      );
      assert.equal(await marked.evaluate((cell) => getComputedStyle(cell).outlineStyle), 'solid');
      await capture(page, 'GB2-T8EFA6-declaration-in-card-1440');

      // Before: the modified file follows the chosen side, and the added file keeps its only side.
      await openOutline();
      await dialog.locator('[data-segment-value="before"]').click();
      await dialog.getByText("Choosing a symbol shows it in its file's card, on the Before side.").waitFor();
      await symbol('run').waitFor();
      await symbol('nearChange').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('aria-label') === 'Comment on Before Line 50',
      );
      assert.equal((await focused()).card, 'alpha.ts');
      await openOutline();
      await symbol('run').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('aria-label') === 'Comment on After Line 2',
      );
      assert.equal((await focused()).card, 'beta.ts', 'the added file shows its After side');

      // In a long card the declaration's row renders on request before the cursor lands on it.
      await page.evaluate(() => {
        let pane = document.querySelector('[data-selected-file]')?.parentElement ?? null;
        while (pane !== null && !/(auto|scroll)/u.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
        pane?.scrollTo({ top: 0, behavior: 'instant' });
      });
      await page.waitForFunction(
        () =>
          document.querySelector('[data-selected-file][aria-label="long.ts"] .diff-cell[data-after-line="448"]') ===
          null,
      );
      assert.equal(
        await page.locator('[data-selected-file][aria-label="long.ts"] .diff-cell[data-after-line="448"]').count(),
        0,
        'the long card has not rendered its last rows yet',
      );
      await openOutline();
      await symbol('tail').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(
        () => document.activeElement?.getAttribute('aria-label') === 'Comment on Before Line 448',
      );
      // The outline is still on the Before side chosen above.
      assert.deepEqual(await focused(), { label: 'Comment on Before Line 448', card: 'long.ts', shown: true });

      // A declaration outside the card's lines opens its file alone at the declaration.
      await openOutline();
      await symbol('early').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.locator('[data-definition-target]').waitFor();
      assert.equal(await page.locator('[data-selected-file]').count(), 0, 'the cards gave way to the one file');
      await page.getByRole('heading', { name: 'alpha.ts', exact: true }).waitFor();
    });
  },
);

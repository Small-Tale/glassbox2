import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

import { resolveUxReviewProject } from '@kerfjs/ui/vite-ux-review';
import { chromium } from 'playwright';
import { preview } from 'vite';

import { assertSourceFormAlignment } from './source-form-alignment.mjs';

let server;
let browser;
let catalogUrl;

// GB2-W1QQKE: serve the built catalog and its real UX Review endpoint without cold dev transforms.
// GB2-ZJ97YK: share Chromium while keeping an isolated browser context per case.
before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  const origin = server.resolvedUrls?.local[0];
  assert(origin, 'Vite preview must listen on a local address');
  catalogUrl = new URL('/ux-demo/', origin);
  browser = await chromium.launch();
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    await server?.close();
  }
});

async function visitCatalog(page, url) {
  let response;
  try {
    response = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  } catch (error) {
    const requests = await page.requests().catch(() => []);
    const sameOrigin = requests.filter((request) => new URL(request.url()).origin === url.origin);
    const evidence = sameOrigin.map((request) => {
      const status = request.existingResponse()?.status() ?? request.failure()?.errorText ?? 'pending';
      return `${request.resourceType()} ${new URL(request.url()).pathname} (${status})`;
    });
    throw new Error(
      `Catalog navigation failed before DOMContentLoaded for ${url.pathname}${url.search}. ${evidence.join(', ') || 'No local requests observed'}.`,
      { cause: error },
    );
  }
  assert(response?.ok(), `Catalog document request failed for ${url.pathname}${url.search} (${response?.status()})`);
}

async function withCatalog(run) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  try {
    const page = await context.newPage();
    async function visit(component) {
      const url = new URL(catalogUrl);
      if (component !== undefined) url.searchParams.set('component', component);
      // Each test waits for the rendered state it needs.
      await visitCatalog(page, url);
    }
    await run(page, visit);
  } finally {
    await context.close();
  }
}

function specimenTextOffset(locator) {
  return locator.evaluate((text) => {
    const label = text.closest('section').querySelector('[data-catalog-example-label] [data-component="text"]');
    const range = document.createRange();
    range.selectNodeContents(label);
    const labelStart = range.getBoundingClientRect().x;
    range.selectNodeContents(text);
    return range.getBoundingClientRect().x - labelStart;
  });
}

test('GB2-DVQ6Z1 Capture Region hands off the displayed catalog entry and page', async () => {
  await withCatalog(async (page, visit) => {
    await visit('saved-review-dialog');
    const link = page.getByRole('link', { name: 'Capture Saved Reviews in UX Review' });
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) await mkdir(output, { recursive: true });
    for (const width of [1440, 900, 400, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await link.waitFor();
      if (output !== undefined) {
        await page.screenshot({ path: join(output, `GB2-DVQ6Z1-capture-region-${width}.png`), animations: 'disabled' });
      }
    }
    // Let Kerf stamp the page URL without opening the user's external capture tool.
    await page.evaluate(() => {
      window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    });
    await link.click();
    const handoff = new URL(await link.getAttribute('href'));
    assert.equal(handoff.protocol, 'uxreview:');
    assert.equal(handoff.hostname, 'capture');
    assert.equal(handoff.searchParams.get('target'), 'region');
    assert.equal(handoff.searchParams.get('project'), resolveUxReviewProject());
    assert.equal(handoff.searchParams.get('title'), 'Glassbox: Saved Reviews');
    assert(handoff.searchParams.get('context').endsWith(`\nPage: ${page.url()}`));
  });
});

test('GB2-EZ11TB the export catalog specimen searches beyond the recent picker', async () => {
  await withCatalog(async (page, visit) => {
    await visit('export-dialog');
    const example = page.getByRole('region', { name: 'Full Review Delivery', exact: true });
    await example.getByRole('button', { name: 'Add to Existing Ticket', exact: true }).click();
    const field = example.getByRole('textbox', { name: 'Ticket', exact: true });
    await field.fill('release');
    await example.getByRole('button', { name: /Verify the release guide/ }).click();
    assert.equal(await field.inputValue(), 'FN-7RX6CA');
    assert(await example.getByRole('button', { name: 'Add to Ticket', exact: true }).isEnabled());
  });
});

test('GB2-JBF9HY the populated Saved Reviews specimen has one Close button', async () => {
  await withCatalog(async (page, visit) => {
    await visit('saved-review-dialog');
    const example = page.getByRole('region', { name: 'Reopen and Find Stale Discussions', exact: true });
    await example.getByText('review-Example', { exact: true }).waitFor();
    assert.equal(await example.getByRole('button', { name: 'Close', exact: true }).count(), 1);
  });
});

test('GB2-4883VJ a focused source form can submit, reset and submit again', async () => {
  await withCatalog(async (page, visit) => {
    await visit('source-form');
    const demo = page.locator('[data-demo="source-form"]');
    const example = demo.getByRole('region', { name: 'Empty', exact: true });
    const repository = example.getByRole('textbox', { name: 'Repository Path' });
    const open = example.getByRole('button', { name: 'Open Comparison' });
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) await mkdir(output, { recursive: true });
    for (const [index, width] of [1440, 900, 400, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await repository.waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (output !== undefined) {
        await page.screenshot({
          path: join(output, `GB2-4883VJ-source-form-${width}-${index}.png`),
          animations: 'disabled',
        });
      }
    }
    for (const path of ['Fieldnotes', 'Another Review']) {
      await repository.fill(path);
      await open.click();
      await demo.getByText('Opened Fieldnotes.', { exact: true }).waitFor();
      await demo.getByRole('button', { name: 'Reset Example' }).click();
      await demo.getByText('Opened Fieldnotes.', { exact: true }).waitFor({ state: 'detached' });
      assert.equal(await repository.inputValue(), '');
    }
  });
});

test('GB2-2YX9T9 GB2-PRF4V6 the analysis specimen names the data destination without a provider location', async () => {
  await withCatalog(async (page, visit) => {
    await visit('analysis-settings-dialog');
    const example = page.getByRole('region', { name: 'Provider and Guidance Preferences', exact: true });
    await example
      .getByText('Glassbox sends text diffs to this provider only when you start an analysis.', { exact: true })
      .waitFor();
    assert.equal(await example.getByText('Where this provider runs', { exact: true }).count(), 0);
    assert.equal(await example.getByText('/opt/glassbox/desktop-adapter').count(), 0);
    assert.equal(await example.getByRole('button', { name: 'Copy Path', exact: true }).count(), 0);
  });
});

test('GB2-04KFSP the AI Tools specimen chooses an effort the model declares', async () => {
  await withCatalog(async (page, visit) => {
    await visit('analysis-settings-dialog');
    const example = page.getByRole('region', { name: 'Ordered Backups With Their Own Models', exact: true });
    const section = example.getByRole('region', { name: 'Desktop Adapter Defaults', exact: true });
    const model = section.getByRole('combobox', { name: 'Model', exact: true });
    const effort = section.getByRole('combobox', { name: 'Effort', exact: true });
    const choose = async (combo, name) => {
      await combo.click();
      await page.getByRole('option', { name, exact: true }).click();
    };
    await effort.waitFor();
    assert.match(await effort.textContent(), /high/u);
    await effort.click();
    assert.deepEqual(await page.getByRole('option').allTextContents(), [
      'Provider Default',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    await page.getByRole('option', { name: 'max', exact: true }).click();
    assert.match(await effort.textContent(), /max/u);
    // A model without effort levels disables Effort and drops the saved level.
    await choose(model, 'desktop-quick');
    assert(await effort.isDisabled());
    assert.match(await effort.textContent(), /Provider Default/u);
    await choose(model, 'desktop-careful');
    assert.match(await effort.textContent(), /Provider Default/u);
    // Backups without declared levels never offer an Effort.
    assert(
      await example
        .getByRole('region', { name: 'Remote Backup Defaults', exact: true })
        .getByRole('combobox', { name: 'Effort', exact: true })
        .isDisabled(),
    );
  });
});

test('GB2-F9EGVV the AI Tools autosave error specimen keeps the draft and reports the failure', async () => {
  await withCatalog(async (page, visit) => {
    await visit('analysis-settings-dialog');
    const example = page.getByRole('region', { name: 'Autosave Error', exact: true });
    const provider = example.getByRole('combobox', { name: 'Default AI Provider', exact: true });
    assert.equal(await example.getByRole('button', { name: 'Save', exact: true }).count(), 0);
    assert.match(await provider.textContent(), /Desktop Adapter/u);
    await provider.click();
    await page.getByRole('option', { name: 'Disabled', exact: true }).click();
    await example.getByText('Could not save AI Tools. Change a setting to try again.').waitFor();
    assert.match(await provider.textContent(), /Disabled/u);
  });
});

test('GB2-F9EGVV GB2-0YE5RK the Code Guidance autosave error specimen keeps the draft and reports the failure', async () => {
  await withCatalog(async (page, visit) => {
    await visit('code-guidance-settings');
    const example = page.getByRole('region', { name: 'Autosave Error', exact: true });
    const testing = example.getByRole('checkbox', { name: 'Testing', exact: true });
    assert.equal(await example.getByRole('button', { name: 'Save', exact: true }).count(), 0);
    assert(await testing.isChecked());
    await testing.uncheck();
    await example.getByText('Could not save Code Guidance. Change a topic to try again.').waitFor();
    assert(!(await testing.isChecked()));
  });
});

test('GB2-JKAS6E the Settings View catalog selects categories and returns to its launcher', async () => {
  await withCatalog(async (page, visit) => {
    await visit('settings-view');
    const specimen = page.locator('[data-demo="settings-view"]');
    const open = specimen.getByRole('button', { name: 'Open Settings', exact: true });
    const nav = specimen.getByRole('navigation', { name: 'Settings Categories' });
    await nav.getByRole('button', { name: 'General', exact: true }).waitFor();
    await nav.getByRole('button', { name: 'Review Storage', exact: true }).click();
    await specimen.getByText('Saved Reviews', { exact: true }).waitFor();
    await specimen.getByRole('button', { name: 'Settings', exact: true, pressed: true }).click();
    await open.waitFor();
    await open.click();
    await specimen.getByText('Appearance', { exact: true }).waitFor();
    // GB2-P01R0D: opening moves focus to the Settings toggle a frame later; a key press that straddles that move never
    // activates Inline, so press only once focus has arrived.
    await page.waitForFunction(() =>
      document.activeElement?.matches('[data-demo="settings-view"] [data-action="settings:open"]'),
    );
    assert(await specimen.getByRole('button', { name: 'Wrap', exact: true }).isDisabled());
    await specimen.getByRole('button', { name: 'Inline', exact: true }).press('Space');
    await open.waitFor();
    await specimen.getByRole('button', { name: 'Reset Example', exact: true }).click();
    await specimen.getByText('Appearance', { exact: true }).waitFor();
  });
});

test('GB2-XKXKJ7 the Review Storage specimen applies a count limit without a host', async () => {
  await withCatalog(async (page, visit) => {
    await visit('storage-dialog');
    const example = page.getByRole('region', { name: 'Usage and Cleanup', exact: true });
    const count = example.getByRole('spinbutton', { name: 'Number of Reviews', exact: true });
    await count.waitFor();
    assert.equal(await count.inputValue(), '50');
    await count.fill('23');
    await example.getByRole('button', { name: 'Apply Retention…', exact: true }).click();
    await example.getByText('Apply Automatic Retention?', { exact: true }).waitFor();
    await example.getByRole('button', { name: 'Apply Retention', exact: true }).click();
    await example.getByText('Retention Updated', { exact: true }).waitFor();
    assert.equal(await count.inputValue(), '23');
  });
});

test('GB2-JFHNMS the Appearance Choices catalog changes scheme and resets to System', async () => {
  await withCatalog(async (page, visit) => {
    await visit('appearance-choices');
    const specimen = page.locator('[data-demo="appearance-choices"]');
    const scheme = (name) => specimen.getByRole('radio', { name, exact: true });
    await scheme('System').waitFor();
    assert(await scheme('System').isChecked());
    await scheme('Dark').check();
    assert(await scheme('Dark').isChecked());
    await specimen.getByRole('button', { name: 'Reset Example', exact: true }).click();
    assert(await scheme('System').isChecked());
  });
});

test('GB2-W6XE14 the renderer catalog copies only the requested install command', async () => {
  await withCatalog(async (page, visit) => {
    await visit('renderer-dialog');
    const example = page.getByRole('region', { name: 'Local Adapter Needing Setup', exact: true });
    const writes = [];
    await page.exposeFunction('captureInstallCommand', (command) => writes.push(command));
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: window.captureInstallCommand } });
    });
    await example.getByText('Use Homebrew', { exact: true }).click();
    await example.getByText('brew install mermaid-cli', { exact: true }).waitFor();
    assert.deepEqual(writes, []);
    await example.getByRole('button', { name: 'Copy Mermaid Install Command', exact: true }).click();
    await example.getByText('Command copied.', { exact: true }).waitFor();
    assert.deepEqual(writes, ['brew install mermaid-cli']);
  });
});

test('GB2-8YY3TM the renderer catalog shows every path source and saves an edited path', async () => {
  await withCatalog(async (page, visit) => {
    await visit('renderer-dialog');
    const example = page.getByRole('region', { name: 'Local Adapter Needing Setup', exact: true });
    const field = (label) => example.getByRole('textbox', { name: label, exact: true });
    // Detected: a placeholder; a variable: read-only; saved but missing: the field's error.
    assert.equal(await field('Graphviz dot executable').inputValue(), '');
    assert.equal(await field('Graphviz dot executable').getAttribute('placeholder'), '/opt/homebrew/bin/dot');
    assert.equal(await field('Java executable').isEditable(), false);
    await example.getByText('Using the path specified in GLASSBOX_JAVA_EXECUTABLE.', { exact: true }).waitFor();
    await example.getByText('File not found.', { exact: true }).waitFor();
    const mermaid = field('Mermaid CLI executable');
    await mermaid.fill('/opt/tools/mmdc');
    await mermaid.press('Enter');
    await example.locator('[data-renderer-format="mermaid"]').getByText('Ready', { exact: true }).waitFor();
    assert.equal(await field('Mermaid CLI executable').inputValue(), '/opt/tools/mmdc');
    // GB2-HY9XHM: the desktop dialog fixture; a variable-owned path offers no Choose button.
    assert.equal(await example.getByRole('button', { name: 'Choose Java executable…', exact: true }).count(), 0);
    await example.getByRole('button', { name: 'Choose PlantUML jar…', exact: true }).click();
    await example.locator('[data-renderer-format="plantuml"]').getByText('Ready', { exact: true }).waitFor();
    assert.equal(await field('PlantUML jar').inputValue(), '/opt/tools/plantuml_jar');

    const failing = page.getByRole('region', { name: 'Path Save Error', exact: true });
    const jar = failing.getByRole('textbox', { name: 'PlantUML jar', exact: true });
    await jar.fill('/opt/plantuml/other.jar');
    await jar.press('Enter');
    await failing.getByText('Could not save the path. Try again.', { exact: true }).waitFor();
    assert.equal(await jar.inputValue(), '/opt/plantuml/other.jar');
  });
});

test('GB2-JNTCQF GB2-0YE5RK Code Guidance catalog renders full-width topic rows', async () => {
  await withCatalog(async (page, visit) => {
    await visit('code-guidance-settings');
    const example = page.getByRole('region', { name: 'Every Topic', exact: true });
    const topics = example.getByRole('group', { name: 'Topics', exact: true });
    const testing = topics.getByRole('checkbox', { name: 'Testing', exact: true });
    const row = testing.locator('xpath=ancestor::label');
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) await mkdir(output, { recursive: true });
    await testing.waitFor();
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await row.scrollIntoViewIfNeeded();
      const geometry = await testing.evaluate((checkbox) => ({
        viewport: window.innerWidth,
        group: checkbox.closest('fieldset').getBoundingClientRect().toJSON(),
        row: checkbox.labels[0].getBoundingClientRect().toJSON(),
        leading: checkbox.getBoundingClientRect().toJSON(),
      }));
      const measured = JSON.stringify(geometry);
      assert.equal(geometry.viewport, width, measured);
      assert(geometry.row.left >= 0 && geometry.row.right <= width && geometry.row.height >= 40, measured);
      assert(Math.abs(geometry.row.width - geometry.group.width) <= 1, measured);
      assert(geometry.leading.left >= geometry.row.left && geometry.leading.right < geometry.row.left + 40, measured);
      assert(await testing.isChecked());
      await row.click({ position: { x: geometry.row.width - 12, y: geometry.row.height / 2 } });
      assert(!(await testing.isChecked()));
      await testing.focus();
      await page.keyboard.press('Space');
      assert(await testing.isChecked());
      if (output !== undefined) {
        await topics.screenshot({
          path: join(output, `GB2-JNTCQF-topics-catalog-${index}-${width}.png`),
          animations: 'disabled',
        });
      }
    }
  });
});

test('GB2-KE7PAG the Source Form error specimen shares the control edges and text guide', async () => {
  await withCatalog(async (page, visit) => {
    await visit('source-form');
    const example = page.locator('[data-demo="source-form"]').getByRole('region', { name: 'Error', exact: true });
    const form = example.locator('form');
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) await mkdir(output, { recursive: true });
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await assertSourceFormAlignment(form);
      if (output !== undefined) {
        await form.screenshot({
          path: join(output, `GB2-KE7PAG-source-form-catalog-${width}.png`),
          animations: 'disabled',
        });
      }
    }
  });
});

test('GB2-4883VJ the dedicated toolbar controls real layout state and keeps the composition link', async () => {
  await withCatalog(async (page, visit) => {
    await visit('text-diff-toolbar');
    const demo = page.locator('[data-demo="text-diff-toolbar"]');
    const inline = demo.getByRole('region', { name: 'Populated', exact: true }).getByRole('button', { name: 'Inline' });
    await inline.click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-action="focused-text-toolbar:inline"]')?.getAttribute('aria-pressed') === 'true',
    );
    await demo.getByRole('button', { name: 'Reset Example' }).click();
    assert.equal(await inline.getAttribute('aria-pressed'), 'false');
    await visit('text-diff');
    await page.locator('[data-demo="text-diff"]').getByRole('region', { name: 'Text Review', exact: true }).waitFor();
    await page.getByText('Composition', { exact: true }).first().waitFor();
  });
});

// HS2-S9EG8B: Kerf's composed catalog supplies the library groups and the relationships.
test('HS2-S9EG8B the catalog composes Kerf libraries, links both ways and keeps older links', async () => {
  await withCatalog(async (page, visit) => {
    const related = () => page.getByRole('button', { name: 'Components', exact: true });
    await visit('saved-review-dialog');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-component="toolbar-text"][data-size="xlarge"]')?.textContent?.trim() ===
        'Saved Reviews',
    );
    const groups = page.locator('[data-action="catalog-toggle-secondary"]');
    assert.deepEqual(await groups.allTextContents(), ['Kerf UI', 'Web Awesome']);
    for (const group of await groups.all()) assert.equal(await group.getAttribute('aria-expanded'), 'false');
    await related().click();
    await page.getByRole('menuitem', { name: /^Button\b/ }).waitFor();
    await page.keyboard.press('Escape');
    await groups.first().click();
    assert.equal(await groups.first().getAttribute('aria-expanded'), 'true');
    assert.equal(await groups.last().getAttribute('aria-expanded'), 'false');
    await page
      .locator('[data-action="catalog-select"]', { hasText: /^Button$/ })
      .first()
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-component="toolbar-text"][data-size="xlarge"]')?.textContent?.trim() === 'Button',
    );
    assert.match(page.url(), /component=%40kerfjs%2Fui%3Abutton|component=@kerfjs\/ui:button/);
    await related().click();
    await page.getByRole('menuitem', { name: /^Saved Reviews\b/ }).click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-component="toolbar-text"][data-size="xlarge"]')?.textContent?.trim() ===
        'Saved Reviews',
    );
    const filter = page.locator('[data-action="catalog-toggle-secondary-filter"]');
    await groups.last().click();
    const before = await page.locator('[data-action="catalog-select"]').count();
    await filter.click();
    assert((await page.locator('[data-action="catalog-select"]').count()) > before, 'Discouraged entries appear');
    await visit('@kerfjs/ui:badge');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-component="toolbar-text"][data-size="xlarge"]')?.textContent?.trim() === 'Badge',
    );
    assert.equal(await groups.first().getAttribute('aria-expanded'), 'true');
  });
});

test('GB2-262YM9 Appearance Menu errors align to the text guide and retain the live menu', async () => {
  await withCatalog(async (page, visit) => {
    await visit('appearance-menu');
    const demo = page.locator('[data-demo="appearance-menu"]');
    const specimens = ['Appearance Read Error', 'Long Appearance Status'].map((name) =>
      demo.getByRole('region', { name, exact: true }),
    );
    for (const width of [1440, 900, 400, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const specimen of specimens) {
        const status = specimen.getByRole('status');
        await status.waitFor();
        assert(Math.abs(await specimenTextOffset(status)) <= 1, 'the error copy starts at its heading guide');
      }
    }
    for (const specimen of specimens) {
      const trigger = specimen.getByRole('button', { name: 'Appearance', exact: true });
      const menu = page.getByRole('menu', { name: 'Appearance', exact: true });
      const dark = menu.getByRole('menuitemcheckbox', { name: 'Dark', exact: true });
      await trigger.click();
      await dark.click();
      await specimen.getByRole('status').waitFor({ state: 'hidden' });
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      await trigger.click();
      assert.equal(await dark.getAttribute('aria-checked'), 'true');
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
    }
  });
});

// HS2-T9J9BE: the catalog's contrast control uses Kerf's shared preview, not copied token overrides.
test('HS2-T9J9BE the catalog contrast control drives Kerf’s increased-contrast preview', async () => {
  await withCatalog(async (page, visit) => {
    await visit();
    const toggle = page.locator('[data-action="catalog-toggle-contrast"]');
    await toggle.waitFor();
    const contrast = () => page.evaluate(() => document.documentElement.dataset.kuiContrast ?? null);
    const border = () =>
      page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--kui-color-neutral-border-normal'));
    assert.equal(await contrast(), null);
    const normal = await border();
    await toggle.click();
    assert.equal(await contrast(), 'more');
    assert.notEqual(await border(), normal, 'Kerf swaps its own tokens for increased contrast');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('catalog-contrast')), false);
    await toggle.click();
    assert.equal(await contrast(), null);
    assert.equal(await border(), normal);
  });
});

// HS2-DZ8ZR6: the demo wires the unchanged-line controls to a fixture file, and a thread on a hidden line shows with it.
test('HS2-DZ8ZR6 the Text Diff demo reveals hidden lines and the discussion anchored on them', async () => {
  await withCatalog(async (page, visit) => {
    await visit('text-diff');
    const demo = page.locator('[data-demo="text-diff"]');
    const middle = demo.locator('.context-expander[data-gap="1"]');
    const threads = demo.locator('[data-action^="discussion-show"]');
    await middle.waitFor();
    assert.equal(await threads.count(), 0);
    assert.equal(await demo.locator('.diff-cell[data-after-line="50"]').count(), 0);
    await middle.getByRole('button', { name: 'Show 20 Below', exact: true }).click();
    await demo.locator('.diff-cell[data-after-line="46"]').first().waitFor();
    assert.equal(await threads.count(), 0, 'the anchored line is still hidden');
    await middle.getByRole('button', { name: 'Show 20 Below', exact: true }).click();
    await demo.locator('.diff-cell[data-after-line="50"]').first().waitFor();
    await threads.first().waitFor();
    assert.match(await threads.first().innerText(), /easy to miss/u);
    await middle.getByRole('button', { name: 'Show 5 Lines', exact: true }).click();
    await middle.waitFor({ state: 'detached' });
    assert.equal(await demo.locator('.text-diff__range').count(), 1);
    for (const width of [900, 390, 1200]) {
      await page.setViewportSize({ width, height: 800 });
      await demo.locator('.diff-cell[data-after-line="50"]').first().waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
  });
});

// GB2-51GSNA: the Review Navigator demo shows several selected files and changes them with real modifier clicks.
test('GB2-51GSNA the Review Navigator demo selects several files and resets', async () => {
  await withCatalog(async (page, visit) => {
    await visit('review-navigator');
    const tree = page.locator('#demo-review-navigator').getByRole('tree', { name: 'Changed Files' });
    const selected = () =>
      tree.evaluate((element) =>
        Array.from(element.querySelectorAll('[role="treeitem"][aria-selected="true"]'), (item) =>
          item.getAttribute('data-item-id'),
        ),
      );
    await tree.waitFor();
    assert.deepEqual(await selected(), ['file:0', 'file:2']);
    await tree.locator('[data-item-id="file:3"]').click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(
      () => document.querySelectorAll('#demo-review-navigator [role="treeitem"][aria-selected="true"]').length === 3,
    );
    await tree.locator('[data-item-id="file:1"]').click();
    await page.waitForFunction(
      () => document.querySelectorAll('#demo-review-navigator [role="treeitem"][aria-selected="true"]').length === 1,
    );
    assert.deepEqual(await selected(), ['file:1']);
    await page.locator('[data-demo="review-navigator"]').getByRole('button', { name: 'Reset Example' }).first().click();
    await page.waitForFunction(
      () => document.querySelectorAll('#demo-review-navigator [role="treeitem"][aria-selected="true"]').length === 2,
    );
    assert.deepEqual(await selected(), ['file:0', 'file:2']);
  });
});

// GB2-NXF851: the Selected Files demo renders later cards in batches as the list end nears.
test('GB2-NXF851 the Selected Files demo shows more cards on request and on approach', async () => {
  await withCatalog(async (page, visit) => {
    await visit('selected-files-view');
    const many = page.locator('#demo-selected-files-many');
    await many.locator('[data-selected-file]').first().waitFor();
    const count = () => many.locator('[data-selected-file]').count();
    const before = await count();
    assert.ok(before >= 6 && before < 14, `a first batch renders (${before})`);
    const more = many.getByRole('button', { name: 'Show More Files', exact: true });
    await more.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (shown) => document.querySelectorAll('#demo-selected-files-many [data-selected-file]').length > shown,
      before,
    );
    await many.locator('[data-selected-file]').last().scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => document.querySelectorAll('#demo-selected-files-many [data-selected-file]').length === 14,
    );
    assert.equal(await more.count(), 0, 'nothing more to show');
    const mixed = page.locator('#demo-selected-files');
    assert.deepEqual(
      await mixed
        .locator('[data-selected-file]')
        .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label'))),
      ['src/bundle.ts', 'src/settings.ts', 'assets/mark.svg', 'assets/archive.bin'],
    );
    await mixed.getByText('Renamed from src/config.ts', { exact: true }).waitFor();
    await mixed.getByText('Binary file changed.', { exact: true }).waitFor();
    // GB2-JP199Z: the image card shows both sides.
    const image = mixed.locator('[data-selected-file][aria-label="assets/mark.svg"]');
    await image.locator('img[data-media-side="before"]').waitFor();
    await image.locator('img[data-media-side="after"]').waitFor();
    await page
      .locator('#demo-selected-files-error')
      .getByText(/changed-file list has changed/u)
      .first()
      .waitFor();
    await page.locator('#demo-selected-files-loading').getByText('Loading File…').first().waitFor();
  });
});

// GB2-J4SPZ6: the Text Diff demo shows a long change through the same windowed rendering as the app.
test('GB2-J4SPZ6 the Text Diff demo windows a long diff and resets', async () => {
  await withCatalog(async (page, visit) => {
    await visit('text-diff');
    const demo = page.locator('[data-demo="text-diff"]');
    const diff = demo.locator('.text-diff').first();
    const show = demo.getByRole('button', { name: 'Show Long Diff', exact: true });
    await show.click();
    const windowed = demo.locator('.text-diff[data-virtual]');
    await windowed.waitFor();
    assert(await show.isDisabled());
    const cells = () => windowed.locator('.diff-cell').count();
    assert((await cells()) < 1_000, `only the window renders: ${await cells()} cells`);
    // Scrolling to the end renders the last rows.
    const last = windowed.locator('.diff-cell[data-after-line="5000"]');
    for (let attempt = 0; attempt < 10 && (await last.count()) === 0; attempt++) {
      await windowed.evaluate((element) => element.scrollTo({ top: element.scrollHeight, behavior: 'instant' }));
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    await last.waitFor();
    // Find reaches a row far from the rendered ones.
    await demo.getByRole('button', { name: 'Find in Diff', exact: true }).click();
    await demo.getByRole('searchbox', { name: 'Find in Diff' }).fill('entry1200 = previous');
    await windowed.locator('mark[data-find="current"]').first().waitFor();
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output) await page.screenshot({ path: join(output, 'GB2-J4SPZ6-long-diff-find.png') });
    await demo.getByRole('button', { name: 'Reset Example', exact: true }).click();
    await windowed.waitFor({ state: 'detached' });
    await demo.locator('.context-expander[data-gap="1"]').waitFor();
    assert(await show.isEnabled());
    assert.equal(await diff.getAttribute('data-virtual'), null);
  });
});

// HS2-30ZEFE: the demos run Find for real, beside the catalog's own search.
test('HS2-30ZEFE GB2-J6MY0M the spaced Diff Find Controls demo searches its diff', async () => {
  await withCatalog(async (page, visit) => {
    await visit('diff-find-controls');
    const demo = page.locator('[data-demo="diff-find-controls"]');
    const marks = demo.locator('mark[data-find]');
    const specimen = demo.getByRole('region', { name: 'Find in a Diff', exact: true });
    const controls = specimen.locator('[data-find-specimen-controls]');
    await specimen.getByRole('button', { name: 'Find in Diff', exact: true }).waitFor();
    const assertSpacing = async (expectedGaps) => {
      const spacing = await controls.evaluate((row) => {
        const groups = [...row.children].map((child) => child.getBoundingClientRect());
        return {
          groups: groups.slice(1).map((group, index) => group.left - groups[index].right),
          diff: row.nextElementSibling.getBoundingClientRect().top - row.getBoundingClientRect().bottom,
        };
      });
      assert.equal(spacing.groups.length, expectedGaps);
      assert(
        spacing.groups.every((gap) => gap >= 8),
        'each toolbar group has space from its sibling',
      );
      assert(spacing.diff >= 16, 'the controls and diff have separate vertical spacing');
    };
    await assertSpacing(2);
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) {
      await mkdir(output, { recursive: true });
      for (const width of [1440, 900, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await specimen.screenshot({ path: join(output, `GB2-J6MY0M-find-${width}.png`), animations: 'disabled' });
      }
    }
    const next = specimen.getByRole('button', { name: 'Next Match', exact: true });
    assert.equal(await next.count(), 0);
    await page.keyboard.press('Control+f');
    const field = specimen.getByRole('searchbox', { name: 'Find in Diff' });
    await field.waitFor();
    assert.equal(await next.isDisabled(), true);
    await assertSpacing(3);
    await page.keyboard.type('needle');
    await demo.getByText('1 of 6', { exact: true }).first().waitFor();
    const pending = demo.getByRole('region', { name: 'Loading Comparison', exact: true });
    const pendingField = pending.getByRole('searchbox', { name: 'Find in Diff' });
    assert(await pendingField.isDisabled());
    // Six matches; the two context lines show on both sides of the split layout, so eight marks.
    assert.equal(await marks.count(), 8);
    assert.equal(await demo.locator('mark[data-find="current"]').count(), 2, 'the first match is on a context line');
    await page.keyboard.press('Enter');
    await demo.getByText('2 of 6', { exact: true }).first().waitFor();
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.press('Shift+Enter');
    await demo.getByText('6 of 6', { exact: true }).first().waitFor();
    await field.fill('absent');
    await demo.getByText('No matches', { exact: true }).first().waitFor();
    assert.equal(await marks.count(), 0);
  });
});

test('GB2-0JPTQZ Diff Find Field resets on the search specimen border guides', async () => {
  await withCatalog(async (page, visit) => {
    await visit('diff-find-field');
    const demo = page.locator('[data-demo="diff-find-field"]');
    const specimen = demo.getByRole('region', { name: 'Populated', exact: true });
    const search = specimen.getByRole('group', { name: 'Find in Diff', exact: true });
    const field = specimen.getByRole('searchbox', { name: 'Find in Diff', exact: true });
    const lastGroup = specimen.getByRole('group', { name: 'Find Matches', exact: true });
    const reset = demo.getByRole('button', { name: 'Reset Example', exact: true });
    await field.waitFor();
    const [left, right, button] = await Promise.all([
      search.boundingBox(),
      lastGroup.boundingBox(),
      reset.boundingBox(),
    ]);
    assert(left && right && button);
    assert(Math.abs(left.x - button.x) <= 1);
    assert(Math.abs(right.x + right.width - button.x - button.width) <= 1);
    await field.fill('lookup');
    assert.equal(await field.textContent(), 'lookup');
    await reset.click();
    assert.equal(await field.textContent(), '');
  });
});

test('GB2-7592JE Analysis Controls spaces its groups and context in each example', async () => {
  await withCatalog(async (page, visit) => {
    await visit('analysis-controls');
    const demo = page.locator('[data-demo="analysis-controls"]');
    const examples = [
      ['Independent Review Controls', /Start with the temporary filename/u],
      ['No Analysis Requested', null],
      ['Starting Analysis', /Starting analysis/u],
      ['Analysis Provider Unavailable', /The provider is unavailable/u],
      ['Long Guidance Step', /recover after an interrupted replacement/u],
    ];
    for (const [name, message] of examples) {
      const example = demo.getByRole('region', { name, exact: true });
      if (message !== null) await example.getByText(message).waitFor();
      const spacing = await example.locator('[data-analysis-specimen-controls]').evaluate((row) => ({
        controls:
          row.lastElementChild.getBoundingClientRect().left - row.firstElementChild.getBoundingClientRect().right,
        context: row.nextElementSibling?.getBoundingClientRect().top - row.getBoundingClientRect().bottom,
      }));
      assert(spacing.controls >= 8);
      if (message !== null) assert(spacing.context >= 16);
    }
    const populated = demo.getByRole('region', { name: 'Independent Review Controls', exact: true });
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) {
      await mkdir(output, { recursive: true });
      for (const width of [1440, 900, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await populated.screenshot({ path: join(output, `GB2-7592JE-guidance-${width}.png`), animations: 'disabled' });
      }
      await demo
        .getByRole('region', { name: 'Analysis Provider Unavailable', exact: true })
        .screenshot({ path: join(output, 'GB2-7592JE-provider-unavailable.png'), animations: 'disabled' });
    }
    await populated.getByRole('button', { name: 'Next Guidance Step' }).click();
    await populated.getByText(/Check that writes use different paths/u).waitFor();
  });
});

test('GB2-X0PMHM the media demo reset stays below the zoomed panes and restores split view', async () => {
  await withCatalog(async (page, visit) => {
    await visit('media-diff-view');
    const demo = page.locator('[data-demo="media-diff-view"]');
    const zoomed = demo.getByRole('region', { name: 'Overflow', exact: true });
    const reset = demo.getByRole('button', { name: 'Reset Example', exact: true });
    const before = zoomed.getByRole('img', { name: 'Before image', exact: true });
    const after = zoomed.getByRole('img', { name: 'After image', exact: true });
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) await mkdir(output, { recursive: true });
    await before.evaluate((image) => image.decode());
    await after.evaluate((image) => image.decode());
    for (const width of [1440, 900, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const [canvas, button] = await Promise.all([
        zoomed.locator('[data-media-diff]').boundingBox(),
        reset.boundingBox(),
      ]);
      assert(canvas && button && button.y >= canvas.y + canvas.height, 'the reset clears the zoomed specimen');
      if (output !== undefined) {
        await reset.scrollIntoViewIfNeeded();
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
        );
        await page.screenshot({ path: join(output, `GB2-X0PMHM-media-${width}.png`), animations: 'disabled' });
      }
    }
    await zoomed.getByRole('button', { name: 'Focus Before Image' }).click();
    await after.waitFor({ state: 'hidden' });
    await reset.click();
    await after.waitFor();
    assert(await before.evaluate((image) => image.parentElement.style.width === '200%'));
  });
});

test('HS2-30ZEFE the Text Diff demo finds in lines it reveals', async () => {
  await withCatalog(async (page, visit) => {
    await visit('text-diff');
    const demo = page.locator('[data-demo="text-diff"]');
    await demo.locator('.context-expander[data-gap="1"]').waitFor();
    await page.keyboard.press('Control+f');
    await demo.getByRole('searchbox', { name: 'Find in Diff' }).waitFor();
    await page.keyboard.type('unchanged50');
    await demo.getByText('No matches', { exact: true }).first().waitFor();
    await demo
      .locator('.context-expander[data-gap="1"]')
      .getByRole('button', { name: 'Show 20 Below', exact: true })
      .click();
    await demo
      .locator('.context-expander[data-gap="1"]')
      .getByRole('button', { name: 'Show 20 Below', exact: true })
      .click();
    await demo.getByText('1 of 1', { exact: true }).first().waitFor();
    // A revealed context line sits on both sides of the split layout, so its match is marked twice.
    assert.equal(await demo.locator('mark[data-find="current"]').count(), 2);
  });
});

test('GB2-PQ5NN7 Source Context aligns identities, modes and wrapped lines with the catalog guide', async () => {
  await withCatalog(async (page, visit) => {
    await visit('source-context');
    const demo = page.locator('[data-demo="source-context"]');
    const specimens = [
      ['Git Working Tree', 'feature/review-bundles', 'Working tree'],
      ['Folder Comparison', 'release-candidate → next-release', 'Folder comparison'],
      ['Long Review Source', 'feature/review-navigation-between-long-lived-release-branches', 'Commit range'],
    ];
    for (const width of [1440, 900, 400, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [name, identity, comparison] of specimens) {
        const specimen = demo.getByRole('region', { name, exact: true });
        const branch = specimen.getByText(identity, { exact: true });
        await branch.waitFor();
        assert(Math.abs(await specimenTextOffset(branch)) <= 1, `${name} identity follows the guide`);
        assert(
          Math.abs(await specimenTextOffset(specimen.getByText(comparison, { exact: true }))) <= 1,
          `${name} mode follows the guide`,
        );
        if (name === 'Long Review Source') {
          const lines = await branch.evaluate((text) => {
            const range = document.createRange();
            range.selectNodeContents(text);
            return [...range.getClientRects()].map(({ x }) => x);
          });
          assert(lines.length > 1 && lines.every((x) => Math.abs(x - lines[0]) <= 1), 'wrapped lines share the origin');
        }
      }
      await demo.getByRole('alert').getByText('Repository Folder Not Found', { exact: true }).waitFor();
    }
  });
});

test('GB2-HDQVDB the Review Navigator demo switches away from an unavailable order', async () => {
  await withCatalog(async (page, visit) => {
    await visit('review-navigator');
    const demo = page.locator('#demo-review-order-unavailable');
    const warning = demo.getByRole('status').filter({ hasText: 'Order Unavailable' });
    const order = demo.getByRole('group', { name: 'Order Files', exact: true });
    await warning.waitFor();
    await order.getByRole('button', { name: 'Path', exact: true }).click();
    await warning.waitFor({ state: 'hidden' });
    await order.getByRole('button', { name: 'Narrative', exact: true }).click();
    await warning.waitFor();
  });
});

test('GB2-Z07HBE the Review Navigator catalog Change action opens its source options', async () => {
  await withCatalog(async (page, visit) => {
    await visit('review-navigator');
    const example = page.locator('#demo-review-order');
    const change = example.getByRole('button', { name: 'Change', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Comparison Source' });
    const compare = dialog.getByRole('group', { name: 'Compare', exact: true });
    await change.waitFor();
    await compare.waitFor({ state: 'hidden' });
    await change.click();
    await compare.waitFor();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await compare.waitFor({ state: 'hidden' });
  });
});

test('GB2-J2XKG7 the Comparison Source catalog opens a real modal and resets the source draft', async () => {
  await withCatalog(async (page, visit) => {
    await visit('source-dialog');
    const demo = page.locator('[data-demo="source-dialog"]');
    const git = demo.getByRole('region', { name: 'Git Repository', exact: true });
    const open = git.getByRole('button', { name: 'Choose Comparison', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Comparison Source' });
    const repository = dialog.getByRole('textbox', { name: 'Repository Path', exact: true });
    await open.click();
    assert.equal(await repository.inputValue(), 'Fieldnotes');
    await repository.fill('Another repository');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await demo.getByRole('button', { name: 'Reset Example', exact: true }).click();
    await open.click();
    assert.equal(await repository.inputValue(), 'Fieldnotes');
    await dialog.getByRole('button', { name: 'Open Comparison', exact: true }).click();
    await git.getByRole('status').getByText('Opened Fieldnotes.').waitFor();
    await dialog.waitFor({ state: 'hidden' });
  });
});

// HS2-FTEQVQ: the navigator demo marks files for real against fixture marks.
test('HS2-FTEQVQ the Review Navigator demo shows marks and counts only reviewed files', async () => {
  await withCatalog(async (page, visit) => {
    await visit('review-navigator');
    const example = page.getByRole('region', { name: 'Review Progress', exact: true });
    const bar = example.getByRole('progressbar', { name: 'Files Reviewed' });
    const rows = (title) => example.locator(`[title="${title}"]`);
    await rows('Reviewed').first().waitFor();
    assert.equal(await rows('Changed Since Reviewed').count(), 1);
    assert.equal(await bar.getAttribute('aria-valuetext'), '1 of 4');
    assert(await bar.evaluate((element) => element.closest('footer') !== null));
    const toolbar = example.getByRole('button', { name: 'File Actions', exact: true });
    const menu = example.getByRole('menu', { name: 'File Actions', exact: true }).and(page.locator(':popover-open'));
    const mark = menu.getByRole('menuitem', { name: 'Mark Reviewed', exact: true });
    const unmark = menu.getByRole('menuitem', { name: 'Mark as Unreviewed', exact: true });
    const selected = example.getByRole('treeitem', { selected: true });
    await selected.waitFor();
    for (const width of [1200, 900, 400, 1200]) {
      await page.setViewportSize({ width, height: 800 });
      await toolbar.click();
      await mark.waitFor();
      const bounds = await menu.boundingBox();
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
    }
    await selected.click({ button: 'right' });
    await mark.waitFor();
    assert.equal(await menu.getByRole('menuitemcheckbox').count(), 0);
    await mark.click();
    await bar.and(page.locator('[aria-valuetext="2 of 4"]')).waitFor();
    await toolbar.click();
    await unmark.click();
    await bar.and(page.locator('[aria-valuetext="1 of 4"]')).waitFor();
  });
});

// GB2-8T670B: the More Tools demo shows the menu in a narrow toolbar and each entry answers.
test('GB2-KCS8HZ Share Status aligns statuses with their own specimen headings', async () => {
  await withCatalog(async (page, visit) => {
    await visit('share-status');
    const demo = page.locator('[data-demo="share-status"]');
    for (const name of ['Populated', 'Loading', 'Error', 'Overflow']) {
      const example = demo.getByRole('region', { name, exact: true });
      const status = example.getByRole('status');
      await status.waitFor();
      assert(Math.abs(await specimenTextOffset(status)) <= 1, `${name} follows the text guide`);
    }
    assert.equal(await demo.getByRole('region', { name: 'Empty', exact: true }).getByRole('status').count(), 0);
  });
});

test('GB2-FGQ8J3 GB2-CGPX0D the AI Tools robot opens the specimen and preserves its status alignment', async () => {
  await withCatalog(async (page, visit) => {
    await visit('analysis-settings-action');
    const demo = page.locator('[data-demo="analysis-settings-action"]');
    const populated = demo.getByRole('region', { name: 'Populated', exact: true });
    const status = populated.getByRole('status');
    await status.getByText('Ready.', { exact: true }).waitFor();
    assert(Math.abs(await specimenTextOffset(status)) <= 1);
    const action = populated.getByRole('button', { name: 'AI Tools', exact: true });
    await action.locator('svg[data-lucide="bot"][aria-hidden="true"]').waitFor();
    await action.click();
    await status.getByText('Open action dispatched.', { exact: true }).waitFor();
    assert(Math.abs(await specimenTextOffset(status)) <= 1);
    await demo.getByRole('button', { name: 'Reset Example', exact: true }).click();
    await status.getByText('Ready.', { exact: true }).waitFor();
  });
});

test('GB2-8T670B GB2-BAV9T8 the More Tools demo records the chosen entry on the text guide', async () => {
  await withCatalog(async (page, visit) => {
    await visit('comparison-tools-menu');
    const demo = page.locator('[data-demo="comparison-tools-menu"]');
    const result = demo.locator('[data-demo-tools-result]');
    await result.getByText('Nothing chosen yet.').waitFor();
    assert(Math.abs(await specimenTextOffset(result)) <= 1, 'the status text follows the specimen label');
    const example = demo.getByRole('region', { name: 'Narrow Toolbar', exact: true });
    const tools = example.getByRole('button', { name: 'More Tools', exact: true });
    await tools.waitFor();
    await tools.click();
    const entry = (name) => example.locator('[role^="menuitem"]').filter({ hasText: new RegExp(`^${name}$`, 'u') });
    assert.equal(await entry('Inline').getAttribute('aria-checked'), 'true');
    assert.equal(await entry('Wrap').getAttribute('aria-checked'), 'true');
    assert.equal(await entry('Symbol Outline').isDisabled(), true, 'an unavailable tool is disabled, not hidden');
    await entry('Find in Diff').click();
    await result.getByText('Find in Diff chosen.').waitFor();
    await tools.click();
    await entry('Wrap').click();
    await result.getByText('Wrap chosen.').waitFor();
    await page.keyboard.press('Escape');
    await tools.click();
    assert.equal(await entry('Wrap').getAttribute('aria-checked'), 'false', 'the checked state follows the choice');
  });
});

test('GB2-VEZ1K6 Thread Labels follows the catalog badge guides in both specimens', async () => {
  await withCatalog(async (page, visit) => {
    await visit('thread-labels');
    const demo = page.locator('[data-demo="thread-labels"]');
    const specimens = {
      Populated: ['Style', 'High risk', 'Concurrency'],
      Overflow: [
        'Medium risk',
        'Concurrent Revision Updates',
        'Reload and Recovery Behavior',
        'Persistence Guarantees',
      ],
    };
    await demo.getByRole('region', { name: 'Overflow', exact: true }).waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    for (const width of [1440, 900, 400, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForFunction((expected) => window.innerWidth === expected, width);
      for (const [name, labels] of Object.entries(specimens)) {
        const region = demo.getByRole('region', { name, exact: true });
        // GB2-E2A7GE: the responsive catalog rail can move between separate geometry queries.
        const geometry = await region.evaluate((section) => {
          const textLeft = (element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            return range.getBoundingClientRect().left;
          };
          const heading = section.querySelector('[data-catalog-example-label] [data-component="text"]');
          return {
            viewport: window.innerWidth,
            specimenLeft: section.getBoundingClientRect().left,
            heading: heading === null ? null : { label: heading.textContent?.trim(), left: textLeft(heading) },
            badges: Array.from(section.querySelectorAll('[data-component="badge"]'), (badge) => {
              const box = badge.getBoundingClientRect();
              return { label: badge.textContent?.trim(), left: box.left, width: box.width, textLeft: textLeft(badge) };
            }),
          };
        });
        const observed = `${name}, expected viewport ${width}: ${JSON.stringify(geometry)}`;
        assert.equal(geometry.viewport, width, observed);
        assert.equal(geometry.heading?.label, name, observed);
        for (const label of labels) {
          const badge = geometry.badges.find((candidate) => candidate.label === label);
          assert(badge?.width > 0, `Missing rendered ${label} badge: ${observed}`);
          assert.equal(badge.left - geometry.specimenLeft, 8, `${label} badge control column: ${observed}`);
          assert(Math.abs(badge.textLeft - geometry.heading.left) <= 3, `${label} heading text guide: ${observed}`);
        }
      }
    }
  });
});

// GB2-X1EATS: the discussion demo follows an AI note's source links with fixture answers.
test('GB2-X1EATS the Review Discussion demo follows a source link and a cited commit', async () => {
  await withCatalog(async (page, visit) => {
    await visit('review-discussion');
    const demo = page.locator('[data-demo="review-discussion"]');
    const result = demo.locator('[data-demo-link-result]');
    assert.equal(await result.innerText(), 'No link followed yet.');
    await demo.locator('[data-action="discussion-show:3"]').click();
    const inspector = demo.locator('.discussion-inspector');
    const commit = inspector.getByRole('button', { name: 'the earlier fix', exact: true });
    assert.equal(await commit.getAttribute('title'), 'Opens commit abcdef1234 in a new review');
    assert.equal(await inspector.getByRole('button', { name: 'the helper', exact: true }).getAttribute('title'), null);
    await inspector.getByRole('button', { name: 'the helper', exact: true }).click();
    await result.getByText('Revealed src/bundle-paths.ts line 12 in this review.').waitFor();
    await commit.click();
    await result.getByText('Opened commit abcdef1 at src/bundle.ts line 8 in a new review.').waitFor();
  });
});

// HS2-TGAGQ4: the discussion demo moves its thread for real.
test('HS2-TGAGQ4 the Review Discussion demo moves a thread to another line and side', async () => {
  await withCatalog(async (page, visit) => {
    await visit('review-discussion');
    const inspector = page.locator('[data-demo="review-discussion"] .discussion-inspector');
    await inspector.getByRole('button', { name: 'Move Comment', exact: true }).waitFor();
    await inspector.getByRole('button', { name: 'Move Comment', exact: true }).click();
    await inspector.getByRole('spinbutton', { name: 'Move to Line' }).fill('30');
    await inspector.getByRole('button', { name: 'Move', exact: true }).click();
    await inspector.getByText(/After line 30/u).waitFor();
    await inspector.getByRole('button', { name: 'Move Comment', exact: true }).click();
    await inspector.getByRole('button', { name: 'Cancel', exact: true }).click();
    await inspector.getByText(/After line 30/u).waitFor();
    assert.equal(await inspector.getByRole('spinbutton', { name: 'Move to Line' }).count(), 0);
  });
});

test('GB2-C8Z67N Relocation Offer aligns status text and keeps the action group', async () => {
  await withCatalog(async (page, visit) => {
    await visit('relocation-offer');
    const demo = page.locator('[data-demo="relocation-offer"]');
    const specimen = (name) => demo.getByRole('region', { name, exact: true });
    const states = [
      'Looking',
      'One Match',
      'More Than One Match',
      'No Match',
      'Match in Hidden Lines',
      'Text Not Recorded',
    ];
    for (const width of [1440, 900, 400, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const name of states) {
        const status = specimen(name).getByRole('status');
        await status.waitFor();
        assert(Math.abs(await specimenTextOffset(status)) <= 1, `${name} starts at the section text guide`);
      }
      const oneMatch = specimen('One Match');
      const [dismiss, move, suggest, noMatch] = await Promise.all([
        oneMatch.getByRole('button', { name: 'Dismiss' }).boundingBox(),
        oneMatch.getByRole('button', { name: 'Move Here' }).boundingBox(),
        specimen('Not Asked').getByRole('button', { name: 'Suggest New Line' }).boundingBox(),
        specimen('No Match').getByRole('button', { name: 'Dismiss' }).boundingBox(),
      ]);
      assert(dismiss && move && suggest && noMatch);
      assert(dismiss.x + dismiss.width <= move.x && dismiss.y === move.y, 'Dismiss precedes Move Here in one row');
      for (const action of [suggest, noMatch]) {
        assert(
          Math.abs(action.x + action.width - (move.x + move.width)) <= 1,
          'the trailing action edge stays aligned',
        );
      }
    }
  });
});

// HS2-5P1B23: the navigator lists files in risk and narrative order and returns to the path tree.
test('GB2-D9QA41 HS2-5P1B23 GB2-EAARSN the Review Navigator demo orders files and shows file metadata', async () => {
  await withCatalog(async (page, visit) => {
    await visit('review-navigator');
    const example = page.locator('#demo-review-order');
    const names = () =>
      example.locator('[role="treeitem"]').evaluateAll((items) => items.map((item) => item.textContent?.trim() ?? ''));
    await example.getByRole('treeitem', { name: /Highest Risk First/u }).waitFor();
    // GB2-BVA182: the composed navigator divides the order bar into three equal segments.
    const widths = await example
      .locator('button[data-segment-value]')
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().width));
    assert.equal(widths.length, 3);
    assert(widths.every((width) => width > 0) && Math.max(...widths) - Math.min(...widths) <= 1);
    const choices = [
      ['path', 'A to Z by path.'],
      ['risk', 'Highest risk first. Runs a risk analysis.'],
      ['narrative', 'In reading order. Runs an analysis.'],
    ];
    const checkFixedOrder = async (selected) => {
      for (const [value, description] of choices) {
        const segment = example.locator(`[data-segment-value="${value}"]`);
        assert.equal(await segment.getAttribute('title'), description);
        assert.equal(await segment.getAttribute('aria-pressed'), String(value === selected));
        assert.equal(await segment.locator('svg').count(), 0);
        assert.equal(await example.getByText(description, { exact: true }).count(), 0);
      }
    };
    await checkFixedOrder('risk');
    let rows = await names();
    const at = (rows, text) => rows.findIndex((row) => row.includes(text));
    assert(at(rows, 'settings.ts') < at(rows, 'bundle.ts'), 'highest risk first');
    assert(at(rows, 'bundle.ts') < at(rows, 'bundle.test.ts'));
    assert(at(rows, 'bundle.test.ts') < at(rows, 'Not Analyzed'), 'unscored files follow');
    assert(
      rows.some((row) => row.includes('README.md')),
      'every file stays listed',
    );
    assert(rows.some((row) => row.includes('High Risk')));
    const bundle = example.getByRole('treeitem', { name: /bundle\.ts/u });
    for (const name of ['Medium Risk', 'Reviewed', 'Modified']) {
      await bundle.getByRole('img', { name, exact: true }).waitFor();
    }
    await bundle.click();

    await example.locator('[data-segment-value="narrative"]').click();
    await example.getByRole('treeitem', { name: /Review in This Order/u }).waitFor();
    await checkFixedOrder('narrative');
    rows = await names();
    assert(at(rows, 'bundle.ts') < at(rows, 'settings.ts'), 'narrative order');
    assert(rows.some((row) => row.includes('Step 1')));
    assert(at(rows, 'Not in the Narrative') > at(rows, 'settings.ts'));
    for (const name of ['Step 1', 'Reviewed', 'Modified']) {
      await bundle.getByRole('img', { name, exact: true }).waitFor();
    }

    await example.locator('[data-segment-value="path"]').click();
    await example.getByRole('treeitem', { name: /^src$/u }).waitFor();
    await checkFixedOrder('path');
    rows = await names();
    assert(!rows.some((row) => row.includes('Highest Risk First')), 'the path tree is back');
  });
});

test('GB2-CQHHTY GB2-QXWCK5 GB2-S112TA the discussion inspector aligns the anchor and Move Comment', async () => {
  await withCatalog(async (page, visit) => {
    await visit('discussion-inspector');
    const example = page.locator('[data-demo="discussion-inspector"]').getByRole('region', {
      name: 'Overflow',
      exact: true,
    });
    const anchor = example.getByText('review.ts · After line 4', { exact: true });
    const comment = example.getByText(/^Review the sequence that preserves the current revision/u);
    const moveComment = example.getByRole('button', { name: 'Move Comment', exact: true });
    const replyAuthor = example.getByRole('textbox', { name: 'Reply Author', exact: true });
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) await mkdir(output, { recursive: true });
    await anchor.waitFor();
    await comment.waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const [index, width] of [1440, 940, 390, 1440].entries()) {
      await page.setViewportSize({ width, height: 900 });
      // The catalog can report the new viewport width while its work area still has the old rail layout.
      await page.waitForFunction(
        ({ width, compact }) => {
          const rail = document.querySelector('[data-workbench-rail="left"]');
          const stage = document.querySelector('[data-catalog-stage]');
          if (!rail || !stage || window.innerWidth !== width) return false;
          const inline = stage.getBoundingClientRect().left >= rail.getBoundingClientRect().width;
          return inline === !compact;
        },
        { width, compact: width === 390 },
      );
      const text = await anchor.or(comment).evaluateAll((elements) => ({
        viewport: window.innerWidth,
        stageLeft: document.querySelector('[data-catalog-stage]').getBoundingClientRect().left,
        ranges: elements.map((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getBoundingClientRect().toJSON();
        }),
      }));
      const context = JSON.stringify({ index, width, ...text });
      assert.equal(text.viewport, width, context);
      assert.equal(text.ranges.length, 2, context);
      const [anchorRange, commentRange] = text.ranges;
      assert(anchorRange.width > 0 && commentRange.width > 0, context);
      assert(Math.abs(anchorRange.left - commentRange.left) <= 1, context);
      if (output !== undefined) {
        await example.screenshot({
          path: join(output, `GB2-QXWCK5-discussion-anchor-catalog-${width}.png`),
          animations: 'disabled',
        });
      }
      await moveComment.hover();
      const controls = await moveComment.or(replyAuthor.locator('..')).evaluateAll((elements) => ({
        hovered: elements[0]?.matches(':hover'),
        viewport: window.innerWidth,
        boxes: elements.map((element) => element.getBoundingClientRect().toJSON()),
      }));
      const actionContext = JSON.stringify({ index, width, ...controls });
      assert.equal(controls.viewport, width, actionContext);
      assert.equal(controls.boxes.length, 2, actionContext);
      assert(controls.hovered, actionContext);
      const [moveBox, fieldBox] = controls.boxes;
      assert(moveBox.width > 0 && fieldBox.width > 0, actionContext);
      assert(Math.abs(moveBox.left - fieldBox.left) <= 1, actionContext);
      if (output !== undefined) {
        await example.screenshot({
          path: join(output, `GB2-S112TA-move-comment-hover-catalog-${width}.png`),
          animations: 'disabled',
        });
      }
    }
  });
});

test('GB2-FD32KK the standalone line-comment actions use the catalog control edge', async () => {
  await withCatalog(async (page, visit) => {
    await visit('line-comment-action');
    const demo = page.locator('[data-demo="line-comment-action"]');
    const cases = [
      { specimen: 'Populated', result: 'Before line 12', name: 'Add Comment to Before Line 12' },
      { specimen: 'Populated', result: 'After line 14', name: 'Add Comment to After Line 14' },
      { specimen: 'Overflow', result: 'After line 123456', name: 'Add Comment to After Line 123456' },
    ];
    const output = process.env.GLASSBOX_BROWSER_CAPTURES;
    if (output !== undefined) await mkdir(output, { recursive: true });
    for (const width of [1440, 940, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const { specimen, result, name } of cases) {
        const example = demo.getByRole('region', { name: specimen, exact: true });
        const action = example.getByRole('button', { name, exact: true });
        await action.hover();
        assert(await action.evaluate((element) => element.matches(':hover')));
        const [exampleBox, actionBox] = await Promise.all([example.boundingBox(), action.boundingBox()]);
        assert(exampleBox && actionBox);
        assert(Math.abs(actionBox.x - exampleBox.x - 8) <= 1);
        if (output !== undefined) {
          await example.screenshot({
            path: join(output, `GB2-FD32KK-line-comment-${result.replaceAll(' ', '-').toLowerCase()}-${width}.png`),
            animations: 'disabled',
          });
        }
        await action.click();
        await demo.getByText(result, { exact: true }).waitFor();
        await demo.getByRole('button', { name: 'Reset Example', exact: true }).click();
        await demo.getByText(result, { exact: true }).waitFor({ state: 'hidden' });
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
  });
});

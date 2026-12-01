import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';

import ts from 'typescript';

test('GB2-HV56WD pins Kerf packages and their installed lock entries in lockstep', async () => {
  const { devDependencies } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const { packages } = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const version = devDependencies.kerfjs;
  assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u);
  for (const name of ['kerfjs', '@kerfjs/ui', 'eslint-plugin-kerfjs', 'create-kerf-component']) {
    assert.equal(devDependencies[name], version, name);
    assert.equal(packages[`node_modules/${name}`]?.version, version, name);
  }
});

test('the application ownership directories exist', async () => {
  for (const name of ['app', 'components', 'features', 'platform', 'shared', 'ux-demo/demos']) {
    assert.equal((await stat(resolve('src', name))).isDirectory(), true, name);
  }
});

test('HS2-8QJ9NY keeps one Lucide comparison toolbar across viewport sizes', async () => {
  const mock = await readFile(new URL('../src/design-mock/main.tsx', import.meta.url), 'utf8');
  const toolbar = mock.split('mainToolbar={{')[1]?.split('main={<Diff />}')[0] ?? '';
  assert.match(toolbar, /responsive: 'wrap'/);
  assert.doesNotMatch(toolbar, /mainHeader|size="compact"/);
  for (const action of ['split', 'inline', 'wrap', 'risk', 'guidance']) {
    const controls = [
      ...toolbar.matchAll(new RegExp(`<ToolbarButton\\s+action="${action}"[\\s\\S]*?/>\\s*}\\s*/>`, 'g')),
    ];
    assert.equal(controls.length, 1, action);
    assert.match(controls[0][0], /ariaLabel=/);
    assert.match(controls[0][0], /icon=\{<LucideIcon/);
  }
});

test('the Glassbox catalog publishes a grouped demo for every custom component', async () => {
  const catalog = JSON.parse(await readFile(new URL('../component-catalog.json', import.meta.url), 'utf8'));
  const registry = await readFile(new URL('../src/ux-demo/catalog.ts', import.meta.url), 'utf8');
  assert.ok(catalog.entries.length > 0);
  for (const { id, source, demoSource } of catalog.entries) {
    assert.match(source, /^src\/components\/[^/]+\/[^/]+\.tsx$/);
    assert.match(demoSource, /^src\/ux-demo\/demos\/[^/]+\/[^/]+\.tsx$/);
    const demo = await readFile(new URL(`../${demoSource}`, import.meta.url), 'utf8');
    assert.ok(demo.includes(`'data-demo': '${id}'`), id);
    assert.ok(registry.includes(`'${id}':`), id);
  }
});

test('GB2-4883VJ keeps one exported production component and one focused demo subject', async () => {
  const { entries } = JSON.parse(await readFile('component-catalog.json', 'utf8'));
  const { components } = JSON.parse(await readFile('kerf.components.json', 'utf8'));
  const sourceEntries = new Map(entries.map((entry) => [resolve(entry.source), entry]));
  assert.equal(sourceEntries.size, entries.length, 'Each production module owns one catalog entry.');
  for (const entry of entries) {
    const source = ts.createSourceFile(
      entry.source,
      await readFile(entry.source, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const names = [];
    function checkDeclarations(node) {
      const variable =
        ts.isVariableDeclaration(node) &&
        node.initializer !== undefined &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer));
      if (
        (ts.isFunctionDeclaration(node) || variable) &&
        node.name !== undefined &&
        ts.isIdentifier(node.name) &&
        /^[A-Z]/u.test(node.name.text)
      ) {
        const statement = ts.isVariableDeclaration(node) ? node.parent.parent : node;
        assert.equal(statement.parent, source, `${entry.id}: ${node.name.text} belongs in its own module.`);
        assert.ok(
          ts.canHaveModifiers(statement) &&
            ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword),
          node.name.text,
        );
        names.push(node.name.text);
      }
      ts.forEachChild(node, checkDeclarations);
    }
    checkDeclarations(source);
    const definition = components.find(({ id }) => id === entry.id);
    assert.equal(names.length, 1, entry.id);
    assert.deepEqual(
      definition.publicExports.map(({ name }) => name).filter((name) => /^[A-Z]/u.test(name)),
      names,
    );
    const demo = ts.createSourceFile(
      entry.demoSource,
      await readFile(entry.demoSource, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const local = new Map();
    for (const node of demo.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      const imported = sourceEntries.get(
        resolve(entry.demoSource, '..', node.moduleSpecifier.text.replace(/\.js$/u, '.tsx')),
      );
      const bindings = node.importClause?.namedBindings;
      if (imported === undefined || bindings === undefined || !ts.isNamedImports(bindings)) continue;
      for (const binding of bindings.elements) local.set(binding.name.text, imported.id);
    }
    const subjects = new Set();
    function collectSubjects(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const subject = local.get(node.tagName.getText(demo));
        if (subject !== undefined) subjects.add(subject);
      }
      ts.forEachChild(node, collectSubjects);
    }
    collectSubjects(demo);
    assert.ok(subjects.has(entry.id), `${entry.id}: the demo must render the production component.`);
    if (entry.kind === 'component') assert.deepEqual([...subjects], [entry.id], entry.id);
  }
});

test('HS2-533A50 application source never selects Kerf’s private .kui-* classes', async () => {
  const offenders = [];
  for (const entry of await readdir(resolve('src'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:css|tsx?)$/.test(entry.name)) continue;
    const path = resolve(entry.parentPath, entry.name);
    if (/\.kui-[a-z]/.test(await readFile(path, 'utf8'))) offenders.push(path);
  }
  assert.deepEqual(offenders, [], 'Use a public prop or app-owned class such as mainPane.contentClassName');
});

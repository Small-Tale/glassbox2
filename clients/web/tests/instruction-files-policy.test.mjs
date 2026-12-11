import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const claudeFile = new URL('../../../CLAUDE.md', import.meta.url);
const agentsFile = new URL('../../../AGENTS.md', import.meta.url);
const projectRules = new URL('../../../.rulesync/rules/project-local.md', import.meta.url);

// GB2-GGPNRA: CLAUDE.md only imports AGENTS.md; the managed sections live once, in AGENTS.md.
test('GB2-GGPNRA CLAUDE.md contains only the AGENTS.md import', { skip: !existsSync(claudeFile) }, () => {
  assert.equal(readFileSync(claudeFile, 'utf8').trim(), '@AGENTS.md');
});

test('GB2-8C0JKH preserves the local-platform CI outage fallback in AGENTS.md', () => {
  const readPolicy = (file) => {
    const sections = readFileSync(file, 'utf8').split(/^## CI outage fallback\n\n/mu);
    assert.equal(sections.length, 2);
    return sections[1]
      .split(/\n\n(?=## |<!--)/u)[0]
      .replace(/\s+/gu, ' ')
      .trim();
  };
  const policy = readPolicy(agentsFile);
  assert.equal(policy, readPolicy(projectRules));
  assert.match(policy, /When remote CI is unavailable, automatically run .* on the current machine's platform\./u);
  assert.match(policy, /Skip remote CI and testing on every other platform\./u);
  assert.match(policy, /applies to ticket verification and completion/u);
  assert.match(policy, /Resume the normal CI and platform requirements when CI returns\./u);
});

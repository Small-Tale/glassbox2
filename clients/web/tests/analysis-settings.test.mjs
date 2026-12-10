import assert from 'node:assert/strict';
import test from 'node:test';

import { Gauge } from 'lucide';

import { createAnalysisSettingsState } from '../src/components/settings/analysis-settings-state.ts';
import { effortGaugeIcon } from '../src/components/settings/effort-gauge-icon.ts';

test('GB2-PRF4V6 each provider keeps its own model and a late list from an earlier visit is ignored', async () => {
  const providers = ['local', 'secondary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  let visit = 0;
  const stale = Promise.withResolvers();
  let saved = { provider: 'local', guidance_topics: [] };
  const state = createAnalysisSettingsState(
    async () => ({ providers, provider_setup: 'available', preferences: saved }),
    async (provider) => (visit === 1 && provider === 'local' ? stale.promise : [`${provider}-a`, `${provider}-b`]),
    async (prefs) => {
      saved = prefs;
    },
  );
  visit = 1;
  await state.refresh();
  visit = 2;
  await state.refresh();
  await state.loadModels();
  stale.resolve(['old-model']);
  await Promise.resolve();
  assert.deepEqual(state.models.value, { local: ['local-a', 'local-b'], secondary: ['secondary-a', 'secondary-b'] });
  state.chooseModel('local', 'old-model');
  state.chooseModel('unapproved', 'local-a');
  state.chooseModel('local', 'secondary-a');
  assert.equal(state.draft.value.provider_defaults, undefined, 'only a listed model of that provider is saved');
  state.chooseModel('local', 'local-b');
  state.chooseModel('secondary', 'secondary-a');
  state.chooseProvider('secondary');
  await state.settled();
  assert.deepEqual(saved, {
    provider: 'secondary',
    provider_defaults: { local: { model: 'local-b' }, secondary: { model: 'secondary-a' } },
    guidance_topics: [],
  });
  // Provider Default clears only that provider's model.
  state.chooseModel('local', null);
  state.chooseModel('secondary', null);
  await state.settled();
  assert.deepEqual(saved, { provider: 'secondary', guidance_topics: [] });
  state.chooseProvider('unapproved');
  assert.equal(state.draft.value.provider, 'secondary');
  state.chooseProvider(null);
  await state.refresh();
  assert.deepEqual(state.draft.value, { provider: null, guidance_topics: [] });
});

test('GB2-RSB3JP GB2-PRF4V6 adds, orders and removes backups, and clears them when analysis is disabled', async () => {
  const providers = ['local', 'secondary', 'tertiary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  const state = createAnalysisSettingsState(async () => ({
    providers,
    provider_setup: 'available',
    preferences: { provider: 'local', guidance_topics: [] },
  }));
  await state.refresh(false);
  assert.deepEqual(
    state.backupCandidates().map(({ id }) => id),
    ['secondary', 'tertiary'],
  );
  state.openBackupDialog();
  assert.equal(state.backupChoice.value, 'secondary', 'the dialog starts on the first provider left to add');
  state.chooseBackupCandidate('local');
  state.chooseBackupCandidate('unapproved');
  assert.equal(state.backupChoice.value, 'secondary');
  state.chooseBackupCandidate('tertiary');
  state.addBackup(state.backupChoice.value);
  assert.equal(state.backupChoice.value, null);
  state.addBackup('local');
  state.addBackup('unapproved');
  state.addBackup('tertiary');
  state.addBackup('secondary');
  assert.deepEqual(state.draft.value.backup_providers, ['tertiary', 'secondary']);
  assert.deepEqual(state.backupCandidates(), []);
  state.placeBackups(['secondary'], { id: 'tertiary', position: 'before' });
  assert.deepEqual(state.draft.value.backup_providers, ['secondary', 'tertiary']);
  state.placeBackups(['secondary'], { id: 'unknown', position: 'after' });
  assert.deepEqual(state.draft.value.backup_providers, ['secondary', 'tertiary']);
  // A backup chosen as the default leaves the backups.
  state.chooseProvider('tertiary');
  assert.deepEqual(state.draft.value.backup_providers, ['secondary']);
  state.removeBackup('secondary');
  assert.equal(state.draft.value.backup_providers, undefined);
  state.removeBackup('secondary');
  state.addBackup('local');
  state.openBackupDialog();
  state.closeBackupDialog();
  assert.equal(state.backupChoice.value, null);
  state.chooseProvider(null);
  assert.equal(state.draft.value.backup_providers, undefined);
  state.addBackup('secondary');
  assert.equal(state.draft.value.backup_providers, undefined, 'no backups without a default provider');
  assert.deepEqual(state.backupCandidates(), []);
});

function autosaveFixture() {
  const providers = ['local', 'secondary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  const writes = [];
  const state = createAnalysisSettingsState(
    async () => ({
      providers,
      provider_setup: 'available',
      preferences: writes.at(-1)?.prefs ?? { provider: 'local', guidance_topics: [] },
    }),
    async () => [],
    (prefs) => {
      const gate = Promise.withResolvers();
      writes.push({ prefs, gate });
      return gate.promise;
    },
  );
  return { state, writes };
}

test('GB2-F9EGVV each change saves itself and the newest draft wins', async () => {
  const { state, writes } = autosaveFixture();
  state.chooseTopic('testing', true);
  assert.equal(writes.length, 0, 'nothing saves before the settings are read');
  await state.refresh();
  state.chooseTopic('testing', true);
  assert.equal(writes.length, 1);
  assert.equal(state.saving.value, true);
  // Changes during a write queue one write of the newest draft, not one per change.
  state.chooseTopic('architecture', true);
  state.chooseProvider('secondary');
  state.chooseTopic('testing', true);
  assert.equal(writes.length, 1);
  writes[0].gate.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].prefs, {
    provider: 'secondary',
    guidance_topics: ['architecture', 'testing'],
  });
  writes[1].gate.resolve();
  await state.settled();
  assert.equal(state.saving.value, false);
  assert.equal(writes.length, 2, 'an unchanged choice does not save again');
});

test('GB2-F9EGVV a failed save keeps the draft, shows the error, and the next change retries', async () => {
  const { state, writes } = autosaveFixture();
  await state.refresh();
  state.chooseTopic('performance', true);
  writes[0].gate.reject(new Error('disk full'));
  await state.settled();
  assert.match(state.error.value, /disk full/u);
  assert.deepEqual(state.draft.value.guidance_topics, ['performance']);
  state.chooseTopic('testing', true);
  writes[1].gate.resolve();
  await state.settled();
  assert.equal(state.error.value, '');
  assert.deepEqual(writes[1].prefs.guidance_topics, ['performance', 'testing']);
});

test('GB2-F9EGVV a re-read waits for pending saves so it cannot restore an older draft', async () => {
  const { state, writes } = autosaveFixture();
  await state.refresh();
  state.chooseTopic('dependencies', true);
  const reread = state.refresh();
  assert.equal(state.pending.value, 'settings');
  writes[0].gate.resolve();
  await reread;
  assert.deepEqual(state.draft.value.guidance_topics, ['dependencies']);
  assert.equal(state.pending.value, null);
});

test('GB2-8KRRNE GB2-PRF4V6 every provider lists its models by itself when the page opens', async () => {
  const providers = ['local', 'secondary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  const asked = [];
  const answers = new Map();
  let saved = { provider: 'local', guidance_topics: [] };
  const state = createAnalysisSettingsState(
    async () => ({ providers, provider_setup: 'available', preferences: saved }),
    (provider) => {
      asked.push(provider);
      const answer = Promise.withResolvers();
      answers.set(provider, answer);
      return answer.promise;
    },
    async (prefs) => {
      saved = prefs;
    },
  );
  await state.refresh();
  assert.deepEqual(asked, ['local', 'secondary'], 'opening lists every provider without a press');
  assert.deepEqual([...state.loadingModels.value], ['local', 'secondary']);
  answers.get('local').resolve(['local-a', 'local-b']);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(state.models.value, { local: ['local-a', 'local-b'] });
  assert.deepEqual([...state.loadingModels.value], ['secondary']);
  answers.get('secondary').reject(new Error('provider unavailable'));
  await Promise.resolve();
  await Promise.resolve();
  assert.match(state.error.value, /provider unavailable/u);
  assert.equal(state.loadingModels.value.size, 0);
  assert.equal(state.models.value.secondary, undefined);

  // Changing the default lists nothing new: each provider's list is already there.
  state.chooseProvider('secondary');
  state.chooseProvider(null);
  assert.deepEqual(asked, ['local', 'secondary']);
  // Code Guidance reads the settings without running any provider.
  await state.refresh(false);
  assert.deepEqual(asked, ['local', 'secondary']);
  assert.deepEqual(state.models.value, {});
});

test('GB2-04KFSP each provider keeps an effort level its model declares', async () => {
  const providers = [
    { id: 'local', name: 'local', executable: '/local', model_efforts: { deep: ['low', 'high'], wide: ['low'] } },
    { id: 'plain', name: 'plain', executable: '/plain' },
  ];
  let saved = { provider: 'local', guidance_topics: [] };
  const state = createAnalysisSettingsState(
    async () => ({ providers, provider_setup: 'available', preferences: saved }),
    async (provider) => (provider === 'local' ? ['deep', 'quick', 'wide'] : ['plain-a']),
    async (prefs) => {
      saved = prefs;
    },
  );
  await state.refresh();
  await state.loadModels();
  // With no saved model, the levels are the provider default's: the first listed model.
  assert.deepEqual(state.effortLevels('local'), ['low', 'high']);
  assert.deepEqual(state.effortLevels('plain'), []);
  state.chooseEffort('local', 'max');
  state.chooseEffort('plain', 'low');
  state.chooseEffort('unapproved', 'low');
  assert.equal(state.draft.value.provider_defaults, undefined, 'only a declared level is saved');
  state.chooseEffort('local', 'high');
  await state.settled();
  assert.deepEqual(saved.provider_defaults, { local: { effort: 'high' } });
  // A model that declares the level keeps it; one that does not clears it.
  state.chooseModel('local', 'deep');
  assert.deepEqual(state.draft.value.provider_defaults, { local: { model: 'deep', effort: 'high' } });
  state.chooseModel('local', 'wide');
  assert.deepEqual(state.draft.value.provider_defaults, { local: { model: 'wide' } });
  state.chooseEffort('local', 'low');
  state.chooseModel('local', 'quick');
  assert.deepEqual(state.draft.value.provider_defaults, { local: { model: 'quick' } });
  assert.deepEqual(state.effortLevels('local'), []);
  state.chooseModel('local', 'deep');
  state.chooseEffort('local', 'low');
  state.chooseEffort('local', null);
  await state.settled();
  assert.deepEqual(saved.provider_defaults, { local: { model: 'deep' } });
  state.chooseModel('local', null);
  await state.settled();
  assert.equal(saved.provider_defaults, undefined);
});

test('GB2-04KFSP the effort gauge moves its needle only for known levels', () => {
  const needles = ['low', 'medium', 'high', 'xhigh', 'max'].map((level) => JSON.stringify(effortGaugeIcon(level)[0]));
  assert.equal(new Set(needles).size, 5);
  for (const icon of ['low', 'max'].map(effortGaugeIcon)) assert.equal(icon.length, 2);
  assert.equal(effortGaugeIcon('custom'), Gauge, 'an unknown level keeps the stock gauge');
  assert.notDeepEqual(effortGaugeIcon('high'), Gauge);
  assert.deepEqual(effortGaugeIcon('high')[1], Gauge[1], 'the arc stays');
});

test('GB2-WJ48JJ leaving the page sends the newest unsaved change at once, in order after every earlier write', async () => {
  const providers = ['local', 'secondary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  const writes = [];
  const gate = Promise.withResolvers();
  const state = createAnalysisSettingsState(
    async () => ({ providers, provider_setup: 'available', preferences: { provider: 'local', guidance_topics: [] } }),
    async (provider) => [`${provider}-a`],
    async (prefs, order) => {
      writes.push({ provider: prefs.provider, ...order });
      // The first write stays in flight, as one does when the page goes away.
      if (writes.length === 1) await gate.promise;
    },
  );
  await state.refresh();
  state.flush();
  assert.equal(writes.length, 0, 'nothing unsaved, nothing sent');
  state.chooseProvider('secondary');
  state.chooseProvider('local');
  state.flush();
  assert.equal(writes.length, 2);
  const [inFlight, closing] = writes;
  assert.equal(inFlight.provider, 'secondary');
  assert.equal(closing.provider, 'local', 'the closing write carries the newest draft');
  assert.equal(closing.keepalive, true);
  assert.equal(inFlight.keepalive ?? false, false);
  assert.equal(closing.writer, inFlight.writer);
  assert(closing.order > inFlight.order, 'the host keeps the closing write over the late in-flight one');
  gate.resolve();
  await state.settled();
  // The queued write still runs if the page stays, with a later order still.
  assert.equal(writes.at(-1).provider, 'local');
  assert(writes.at(-1).order > closing.order);
  state.flush();
  assert.equal(writes.length, 3, 'everything is written now');
});

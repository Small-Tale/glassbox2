import assert from 'node:assert/strict';
import test from 'node:test';

import { createAnalysisSettingsState } from '../src/components/settings/analysis-settings-state.ts';

test('a late model list cannot change another provider or an explicit disable', async () => {
  const oldModels = Promise.withResolvers();
  const providers = ['local', 'secondary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  let saved = { provider: 'local', model: null, guidance_topics: [] };
  const state = createAnalysisSettingsState(
    async () => ({ providers, provider_setup: 'available', preferences: saved }),
    async (provider) => (provider === 'local' ? oldModels.promise : ['new-model']),
    async (prefs) => {
      saved = prefs;
    },
  );
  await state.refresh();
  const pending = state.loadModels();
  state.chooseProvider('unapproved');
  assert.equal(state.draft.value.provider, 'local');
  state.chooseProvider('secondary');
  await state.loadModels();
  oldModels.resolve(['old-model']);
  await pending;
  assert.deepEqual(state.models.value, ['new-model']);
  state.chooseModel('old-model');
  assert.equal(state.draft.value.model, null);
  state.chooseModel('new-model');
  state.chooseTopic('testing', true);
  state.chooseTopic('testing', true);
  await state.settled();
  assert.deepEqual(saved, { provider: 'secondary', model: 'new-model', guidance_topics: ['testing'] });
  state.chooseProvider(null);
  state.chooseTopic('testing', false);
  await state.refresh();
  assert.deepEqual(state.draft.value, { provider: null, model: null, guidance_topics: [] });
});

test('GB2-RSB3JP preserves approved backup order and clears it when analysis is disabled', async () => {
  const providers = ['local', 'secondary', 'tertiary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  const state = createAnalysisSettingsState(async () => ({
    providers,
    provider_setup: 'available',
    preferences: { provider: 'local', model: null, guidance_topics: [] },
  }));
  await state.refresh();
  state.chooseBackup('unapproved', true);
  state.chooseBackup('local', true);
  assert.equal(state.draft.value.backup_providers, undefined);
  state.chooseBackup('tertiary', true);
  state.chooseBackup('secondary', true);
  state.chooseBackup('tertiary', true);
  assert.deepEqual(state.draft.value.backup_providers, ['tertiary', 'secondary']);
  state.chooseProvider('tertiary');
  assert.deepEqual(state.draft.value.backup_providers, ['secondary']);
  state.chooseBackup('secondary', false);
  assert.equal(state.draft.value.backup_providers, undefined);
  state.chooseBackup('local', true);
  state.chooseProvider(null);
  state.chooseBackup('secondary', true);
  assert.equal(state.draft.value.backup_providers, undefined);
});

function autosaveFixture() {
  const providers = ['local', 'secondary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  const writes = [];
  const state = createAnalysisSettingsState(
    async () => ({
      providers,
      provider_setup: 'available',
      preferences: writes.at(-1)?.prefs ?? { provider: 'local', model: null, guidance_topics: [] },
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
    model: null,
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

test('GB2-8KRRNE models load by themselves when the settings open and when the provider changes', async () => {
  const providers = ['local', 'secondary'].map((id) => ({ id, name: id, executable: `/${id}` }));
  const asked = [];
  const answers = new Map();
  let saved = { provider: 'local', model: null, guidance_topics: [] };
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
  assert.deepEqual(asked, ['local'], 'opening lists the default provider without a press');
  assert.equal(state.loadingModels.value, true);
  answers.get('local').resolve(['local-a', 'local-b']);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(state.models.value, ['local-a', 'local-b']);
  assert.equal(state.loadingModels.value, false);

  state.chooseProvider('secondary');
  assert.deepEqual(asked, ['local', 'secondary']);
  assert.equal(state.models.value, null, "the old provider's models are not offered for the new one");
  answers.get('secondary').reject(new Error('provider unavailable'));
  await Promise.resolve();
  await Promise.resolve();
  assert.match(state.error.value, /provider unavailable/u);
  assert.equal(state.loadingModels.value, false);

  // Disabling analysis asks nothing; choosing a provider again lists it again.
  state.chooseProvider(null);
  assert.deepEqual(asked, ['local', 'secondary']);
  assert.equal(state.models.value, null);
  state.chooseProvider('local');
  assert.deepEqual(asked, ['local', 'secondary', 'local']);
  answers.get('local').resolve(['local-a']);
  await Promise.resolve();
  await Promise.resolve();
  state.chooseModel('local-a');
  await state.settled();
  assert.equal(saved.model, 'local-a');
});

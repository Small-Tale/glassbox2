import { signal } from 'kerfjs';

export const guidanceTopics = [
  { value: 'architecture', label: 'Architecture' },
  { value: 'dependencies', label: 'Dependencies' },
  { value: 'error_handling', label: 'Error Handling' },
  { value: 'performance', label: 'Performance' },
  { value: 'testing', label: 'Testing' },
] as const;

type Topic = (typeof guidanceTopics)[number]['value'];
type Provider = { id: string; name: string; executable: string };
export type AnalysisPreferences = {
  provider: string | null;
  model: string | null;
  backup_providers?: string[];
  guidance_topics: Topic[];
};
type View = {
  preferences: AnalysisPreferences;
  provider_setup: 'unconfigured' | 'not_found' | 'available';
  providers: Provider[];
};
const route = '/api/v1/settings/analysis';

async function checked(response: Response) {
  if (!response.ok) throw new Error(await response.text());
  return response;
}

async function load(): Promise<View> {
  return (await (await checked(await fetch(route))).json()) as View;
}

async function fetchModels(provider: string): Promise<string[]> {
  const response = await checked(
    await fetch(`${route}/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider }),
    }),
  );
  return (await response.json()) as string[];
}

async function persist(prefs: AnalysisPreferences) {
  await checked(
    await fetch(route, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prefs),
    }),
  );
}

function withBackups(preferences: AnalysisPreferences, backups: string[]): AnalysisPreferences {
  if (backups.length > 0) return { ...preferences, backup_providers: backups };
  const withoutBackups = { ...preferences };
  delete withoutBackups.backup_providers;
  return withoutBackups;
}

/**
 * AI Settings state. Every effective change saves the draft immediately (GB2-F9EGVV): writes run one
 * at a time and the newest draft wins, so a change made during a write queues one more write.
 */
export function createAnalysisSettingsState(read = load, list = fetchModels, write = persist) {
  const view = signal<View | null>(null);
  const draft = signal<AnalysisPreferences>({ provider: null, model: null, guidance_topics: [] });
  const models = signal<string[] | null>(null);
  const pending = signal<'settings' | null>(null);
  /** Models load by themselves for the default provider (GB2-8KRRNE). */
  const loadingModels = signal(false);
  const saving = signal(false);
  const error = signal('');
  let sequence = 0;
  let modelSequence = 0;
  /** Changes requested and changes written; a write covers every change made before it started. */
  let requested = 0;
  let written = 0;
  let writing: Promise<void> | null = null;

  async function drain() {
    saving.value = true;
    try {
      while (written < requested) {
        const covered = requested;
        try {
          await write(draft.value);
          if (covered === requested) error.value = '';
        } catch (failure) {
          error.value = String(failure);
        }
        written = covered;
      }
    } finally {
      saving.value = false;
      writing = null;
    }
  }

  function save() {
    if (view.value === null) return;
    requested++;
    writing ??= drain();
  }

  /** Resolves once every queued write has finished. */
  async function settled() {
    while (writing !== null) await writing;
  }

  function update(next: AnalysisPreferences) {
    draft.value = next;
    save();
  }

  /** Reads the settings; `listModels` is false where no model is shown, so no provider runs (GB2-0YE5RK). */
  async function refresh(listModels = true) {
    const request = ++sequence;
    view.value = null;
    models.value = null;
    error.value = '';
    pending.value = 'settings';
    try {
      await settled();
      const result = await read();
      if (request !== sequence) return;
      draft.value = result.preferences;
      view.value = result;
    } catch (failure) {
      if (request === sequence) error.value = String(failure);
    } finally {
      if (request === sequence) pending.value = null;
    }
    // The settings show at once; the model list follows when the provider answers.
    if (listModels && request === sequence && view.value !== null) void loadModels();
  }

  function chooseProvider(id: string | null) {
    if (id === draft.value.provider) return;
    if (id !== null && view.value?.providers.some((provider) => provider.id === id) !== true) return;
    sequence++;
    error.value = '';
    pending.value = null;
    const backups = id === null ? [] : (draft.value.backup_providers ?? []).filter((backup) => backup !== id);
    update(withBackups({ ...draft.value, provider: id, model: null }, backups));
    void loadModels();
  }

  function chooseBackup(id: string, enabled: boolean) {
    if (draft.value.provider === null || id === draft.value.provider) return;
    if (enabled && view.value?.providers.some((provider) => provider.id === id) !== true) return;
    const backups = new Set(draft.value.backup_providers);
    if (backups.has(id) === enabled) return;
    if (enabled) backups.add(id);
    else backups.delete(id);
    update(withBackups(draft.value, [...backups]));
  }

  /** Lists the default provider's models. A newer request, or a change of provider, makes an older answer stale. */
  async function loadModels() {
    const provider = draft.value.provider;
    const request = ++modelSequence;
    models.value = null;
    if (provider === null || view.value?.providers.some(({ id }) => id === provider) !== true) {
      loadingModels.value = false;
      return;
    }
    loadingModels.value = true;
    try {
      const result = await list(provider);
      if (request === modelSequence) models.value = result;
    } catch (failure) {
      if (request === modelSequence) error.value = String(failure);
    } finally {
      if (request === modelSequence) loadingModels.value = false;
    }
  }

  function chooseModel(model: string | null) {
    if (model === draft.value.model) return;
    if (model === null || models.value?.includes(model) === true) update({ ...draft.value, model });
  }

  function chooseTopic(value: string, enabled: boolean) {
    const topic = guidanceTopics.find((item) => item.value === value);
    if (topic === undefined) return;
    const selected = new Set(draft.value.guidance_topics);
    if (selected.has(topic.value) === enabled) return;
    if (enabled) selected.add(topic.value);
    else selected.delete(topic.value);
    update({
      ...draft.value,
      guidance_topics: guidanceTopics.map(({ value }) => value).filter((key) => selected.has(key)),
    });
  }

  return {
    view,
    draft,
    models,
    pending,
    loadingModels,
    saving,
    error,
    refresh,
    chooseProvider,
    chooseBackup,
    loadModels,
    chooseModel,
    chooseTopic,
    settled,
  };
}

export type AnalysisSettingsState = ReturnType<typeof createAnalysisSettingsState>;

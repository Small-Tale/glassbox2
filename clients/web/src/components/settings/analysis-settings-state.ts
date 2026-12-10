import { type ListReorderTarget, reorderListItems } from '@kerfjs/ui/wire-list-reorder';
import { signal } from 'kerfjs';

export const guidanceTopics = [
  { value: 'architecture', label: 'Architecture' },
  { value: 'dependencies', label: 'Dependencies' },
  { value: 'error_handling', label: 'Error Handling' },
  { value: 'performance', label: 'Performance' },
  { value: 'testing', label: 'Testing' },
] as const;

type Topic = (typeof guidanceTopics)[number]['value'];
/** `model_efforts` lists each model's declared effort levels, absent when the provider declares none (GB2-04KFSP). */
type Provider = { id: string; name: string; executable: string; model_efforts?: Record<string, string[]> };
/** One provider's own choices, kept whichever provider is the default (GB2-PRF4V6, GB2-04KFSP). */
export type ProviderDefaults = { model?: string; effort?: string };
export type AnalysisPreferences = {
  provider: string | null;
  provider_defaults?: Record<string, ProviderDefaults>;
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

/** GB2-WJ48JJ: which page wrote, and in what order; the host ignores a write older than one it already saved. */
export type WriteOrder = { writer: string; order: number; keepalive?: boolean };

async function persist(prefs: AnalysisPreferences, { writer, order, keepalive = false }: WriteOrder) {
  await checked(
    await fetch(route, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Glassbox-Write-Order': `${writer} ${String(order)}` },
      body: JSON.stringify(prefs),
      // A write started as the page goes away still reaches the host.
      keepalive,
    }),
  );
}

function withBackups(preferences: AnalysisPreferences, backups: string[]): AnalysisPreferences {
  if (backups.length > 0) return { ...preferences, backup_providers: backups };
  const withoutBackups = { ...preferences };
  delete withoutBackups.backup_providers;
  return withoutBackups;
}

/** The model saved for one provider, or `null` for the provider's default. */
export function modelFor(preferences: AnalysisPreferences, provider: string) {
  return preferences.provider_defaults?.[provider]?.model ?? null;
}

/** The effort level saved for one provider, or `null` for the tool's own default. */
export function effortFor(preferences: AnalysisPreferences, provider: string) {
  return preferences.provider_defaults?.[provider]?.effort ?? null;
}

/** Replaces one provider's defaults, leaving out unset fields and an entry with none. */
function withDefaults(preferences: AnalysisPreferences, provider: string, next: ProviderDefaults): AnalysisPreferences {
  const defaults = Object.fromEntries(
    Object.entries(preferences.provider_defaults ?? {}).filter(([id]) => id !== provider),
  );
  const kept: ProviderDefaults = {};
  if (next.model !== undefined) kept.model = next.model;
  if (next.effort !== undefined) kept.effort = next.effort;
  if (Object.keys(kept).length > 0) defaults[provider] = kept;
  const result: AnalysisPreferences = { ...preferences, provider_defaults: defaults };
  if (Object.keys(defaults).length === 0) delete result.provider_defaults;
  return result;
}

/**
 * AI Tools state. Every effective change saves the draft immediately (GB2-F9EGVV): writes run one
 * at a time and the newest draft wins, so a change made during a write queues one more write. Leaving the page
 * sends the newest unsaved draft at once (GB2-WJ48JJ).
 */
export function createAnalysisSettingsState(read = load, list = fetchModels, write = persist) {
  const view = signal<View | null>(null);
  const draft = signal<AnalysisPreferences>({ provider: null, guidance_topics: [] });
  /** Each detected provider's models, listed when the page opens (GB2-8KRRNE, GB2-PRF4V6). */
  const models = signal<Readonly<Record<string, readonly string[]>>>({});
  const pending = signal<'settings' | null>(null);
  const loadingModels = signal<ReadonlySet<string>>(new Set());
  /** The provider chosen in the open Add Backup Provider dialog. */
  const backupChoice = signal<string | null>(null);
  const saving = signal(false);
  const error = signal('');
  let sequence = 0;
  let modelSequence = 0;
  /** Changes requested and changes written; a write covers every change made before it started. */
  let requested = 0;
  let written = 0;
  let writing: Promise<void> | null = null;
  // GB2-WJ48JJ: every write carries this page's id and a rising number, so a late older write cannot win.
  const writer = globalThis.crypto.randomUUID();
  let order = 0;

  async function drain() {
    saving.value = true;
    try {
      while (written < requested) {
        const covered = requested;
        try {
          await write(draft.value, { writer, order: ++order });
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

  /**
   * GB2-WJ48JJ: the page is going away. A change not yet written, or still being written, is sent now as one
   * last write that outlives the page; the host keeps it even if the earlier write lands after it.
   */
  function flush() {
    if (view.value === null || written >= requested) return;
    void write(draft.value, { writer, order: ++order, keepalive: true }).catch(() => undefined);
  }

  /** Resolves once every queued write has finished. */
  async function settled() {
    while (writing !== null) await writing;
  }

  function update(next: AnalysisPreferences) {
    draft.value = next;
    save();
  }

  const detected = (id: string) => view.value?.providers.some((provider) => provider.id === id) === true;

  /** Reads the settings; `listModels` is false where no model is shown, so no provider runs (GB2-0YE5RK). */
  async function refresh(listModels = true) {
    const request = ++sequence;
    view.value = null;
    models.value = {};
    error.value = '';
    pending.value = 'settings';
    backupChoice.value = null;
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
    // The settings show at once; each model list follows when its provider answers.
    if (listModels && request === sequence && view.value !== null) void loadModels();
  }

  /** Lists every detected provider's models. A newer request makes an older answer stale. */
  async function loadModels() {
    const request = ++modelSequence;
    const providers = view.value?.providers.map(({ id }) => id) ?? [];
    models.value = {};
    loadingModels.value = new Set(providers);
    await Promise.all(
      providers.map(async (provider) => {
        try {
          const result = await list(provider);
          if (request === modelSequence) models.value = { ...models.value, [provider]: result };
        } catch (failure) {
          if (request === modelSequence) error.value = String(failure);
        } finally {
          if (request === modelSequence) {
            const loading = new Set(loadingModels.value);
            loading.delete(provider);
            loadingModels.value = loading;
          }
        }
      }),
    );
  }

  function chooseProvider(id: string | null) {
    if (id === draft.value.provider) return;
    if (id !== null && !detected(id)) return;
    error.value = '';
    const backups = id === null ? [] : (draft.value.backup_providers ?? []).filter((backup) => backup !== id);
    update(withBackups({ ...draft.value, provider: id }, backups));
  }

  /**
   * The effort levels of the model a provider runs: its saved model, else the provider's default, which the
   * model list puts first (GB2-04KFSP).
   */
  function effortLevels(provider: string, model = modelFor(draft.value, provider)): readonly string[] {
    const effective = model ?? models.value[provider]?.[0];
    if (effective === undefined) return [];
    return view.value?.providers.find(({ id }) => id === provider)?.model_efforts?.[effective] ?? [];
  }

  /** Saves one provider's model; `null` returns it to the provider's default. A level the new model lacks is cleared. */
  function chooseModel(provider: string, model: string | null) {
    if (!detected(provider) || model === modelFor(draft.value, provider)) return;
    if (model !== null && models.value[provider]?.includes(model) !== true) return;
    const effort = effortFor(draft.value, provider);
    const kept = effort !== null && effortLevels(provider, model).includes(effort) ? effort : undefined;
    update(withDefaults(draft.value, provider, { model: model ?? undefined, effort: kept }));
  }

  /** Saves one provider's effort level; `null` returns it to the tool's own default. */
  function chooseEffort(provider: string, effort: string | null) {
    if (!detected(provider) || effort === effortFor(draft.value, provider)) return;
    if (effort !== null && !effortLevels(provider).includes(effort)) return;
    const model = modelFor(draft.value, provider) ?? undefined;
    update(withDefaults(draft.value, provider, { model, effort: effort ?? undefined }));
  }

  /** Providers that could be added as a backup: detected, not the default and not already a backup. */
  function backupCandidates() {
    const { provider, backup_providers: backups = [] } = draft.value;
    if (provider === null) return [];
    return (view.value?.providers ?? []).filter(({ id }) => id !== provider && !backups.includes(id));
  }

  function openBackupDialog() {
    backupChoice.value = backupCandidates()[0]?.id ?? null;
  }

  function chooseBackupCandidate(id: string) {
    if (backupCandidates().some((candidate) => candidate.id === id)) backupChoice.value = id;
  }

  function closeBackupDialog() {
    backupChoice.value = null;
  }

  /** Adds a backup after the others: Glassbox tries backups in the order listed (GB2-RSB3JP). */
  function addBackup(id: string) {
    backupChoice.value = null;
    if (!backupCandidates().some((candidate) => candidate.id === id)) return;
    update(withBackups(draft.value, [...(draft.value.backup_providers ?? []), id]));
  }

  function removeBackup(id: string) {
    const backups = draft.value.backup_providers ?? [];
    if (!backups.includes(id)) return;
    update(
      withBackups(
        draft.value,
        backups.filter((backup) => backup !== id),
      ),
    );
  }

  /** Moves backups by drag or Alt+Shift+Arrow (`wireListReorder`). */
  function placeBackups(sourceIds: readonly string[], target: ListReorderTarget) {
    const backups = draft.value.backup_providers ?? [];
    const placed = reorderListItems(backups, (id) => id, sourceIds, target);
    if (placed.every((id, index) => id === backups[index])) return;
    update(withBackups(draft.value, placed));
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
    flush,
    pending,
    loadingModels,
    backupChoice,
    saving,
    error,
    refresh,
    loadModels,
    chooseProvider,
    chooseModel,
    effortLevels,
    chooseEffort,
    backupCandidates,
    openBackupDialog,
    chooseBackupCandidate,
    closeBackupDialog,
    addBackup,
    removeBackup,
    placeBackups,
    chooseTopic,
    settled,
  };
}

export type AnalysisSettingsState = ReturnType<typeof createAnalysisSettingsState>;

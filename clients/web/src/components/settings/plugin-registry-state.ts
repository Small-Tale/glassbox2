import { signal } from 'kerfjs';

import {
  readChosenRenderer,
  readRendererRegistry,
  type RendererRegistration,
  type RendererRegistry,
} from '../../shared/contract/renderer-registry.ts';

const endpoint = '/api/v1/settings/renderer-registry';
type Draft =
  | ({ kind: 'registration'; id?: string } & RendererRegistration)
  | { kind: 'association'; fileType: string; renderer: string; editing: boolean }
  | { kind: 'remove'; id: string; name: string };

async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, init);
  if (!response.ok) throw new Error((await response.text()) || 'The renderer setting could not be saved.');
  return response;
}

const registryApi = {
  async read() {
    return readRendererRegistry(await (await request(endpoint)).json());
  },
  async choose() {
    const response = await request(`${endpoint}/choose`, { method: 'POST' });
    return response.status === 204 ? null : readChosenRenderer(await response.json());
  },
  async register(id: string, registration: RendererRegistration | null) {
    await request(`/api/v1/settings/renderer-registration/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(registration),
    });
  },
  async associate(fileType: string, renderer: string | null) {
    await request('/api/v1/settings/renderer-association', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_type: fileType, renderer }),
    });
  },
};

function message(failure: unknown) {
  return failure instanceof Error ? failure.message : 'The renderer settings are unavailable.';
}

export function installedPlugins(registry: RendererRegistry | null) {
  return Object.entries(registry?.registrations ?? {}).sort(
    ([leftId, left], [rightId, right]) => left.name.localeCompare(right.name) || leftId.localeCompare(rightId),
  );
}

export function createPluginRegistryState(api = registryApi) {
  const registry = signal<RendererRegistry | null>(null);
  const draft = signal<Draft | null>(null);
  const loading = signal(false);
  const busy = signal(false);
  const error = signal('');
  const draftError = signal('');
  let readVersion = 0;
  let draftVersion = 0;

  async function refresh() {
    const requestId = ++readVersion;
    loading.value = true;
    error.value = '';
    try {
      const next = await api.read();
      if (requestId === readVersion) registry.value = next;
    } catch (failure) {
      if (requestId === readVersion) error.value = message(failure);
    } finally {
      if (requestId === readVersion) loading.value = false;
    }
  }

  function open(next: Draft) {
    draftVersion += 1;
    draftError.value = '';
    draft.value = next;
  }

  function close() {
    draftVersion += 1;
    draft.value = null;
    draftError.value = '';
  }

  function access(id?: string) {
    if (id === undefined) {
      open({ kind: 'registration', name: '', executable: '' });
      return;
    }
    const registration = registry.peek()?.registrations[id];
    if (registration !== undefined) open({ kind: 'registration', id, ...registration });
  }

  function association(fileType?: string) {
    const current = registry.peek();
    const renderer = fileType === undefined ? installedPlugins(current)[0]?.[0] : current?.associations[fileType];
    if (renderer !== undefined)
      open({ kind: 'association', fileType: fileType ?? '', renderer, editing: fileType !== undefined });
  }

  function remove(id: string) {
    const registration = registry.peek()?.registrations[id];
    if (registration !== undefined) open({ kind: 'remove', id, name: registration.name });
  }

  function update(field: string, value: string) {
    const current = draft.peek();
    if (current?.kind === 'registration' && (field === 'name' || field === 'executable')) {
      draft.value = { ...current, [field]: value };
    }
    if (current?.kind === 'association' && (field === 'fileType' || field === 'renderer')) {
      draft.value = { ...current, [field]: value };
    }
  }

  async function choose() {
    if (busy.peek() || draft.peek()?.kind !== 'registration') return;
    const version = draftVersion;
    busy.value = true;
    draftError.value = '';
    try {
      const path = await api.choose();
      if (path !== null && version === draftVersion) update('executable', path);
    } catch (failure) {
      if (version === draftVersion) draftError.value = message(failure);
    } finally {
      busy.value = false;
    }
  }

  async function submit(clear = false) {
    const current = draft.peek();
    if (current === null || busy.peek()) return;
    const version = draftVersion;
    busy.value = true;
    draftError.value = '';
    try {
      if (current.kind === 'registration') {
        await api.register(current.id ?? crypto.randomUUID(), {
          name: current.name.trim(),
          executable: current.executable.trim(),
        });
      } else if (current.kind === 'association') {
        await api.associate(current.fileType.trim(), clear ? null : current.renderer);
      } else {
        await api.register(current.id, null);
      }
      if (version === draftVersion) close();
      await refresh();
    } catch (failure) {
      if (version === draftVersion) draftError.value = message(failure);
    } finally {
      busy.value = false;
    }
  }

  return {
    registry,
    draft,
    loading,
    busy,
    error,
    draftError,
    refresh,
    access,
    association,
    remove,
    update,
    choose,
    submit,
    close,
  };
}

export type PluginRegistryState = ReturnType<typeof createPluginRegistryState>;

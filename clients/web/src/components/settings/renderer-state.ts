import { signal } from 'kerfjs';

export type RequirementState = 'ok' | 'unset' | 'relative' | 'missing';
/** Where a path came from; an environment variable wins over Settings, which wins over detection (GB2-8YY3TM). */
export type PathSource = 'environment' | 'settings' | 'detected' | 'none';
export type Requirement = {
  label: string;
  variable: string;
  /** The Settings key a path for this tool is saved under. */
  key: string;
  state: RequirementState;
  source: PathSource;
  path?: string;
};
export type Format = {
  id: string;
  name: string;
  extensions: string[];
  state: 'builtin' | 'ready' | 'needs_setup' | 'unavailable' | 'unchecked';
  requirements: Requirement[];
  install: string;
  install_command?: string;
};
export type Readiness = {
  renderer: {
    state: 'not_configured' | 'missing' | 'local' | 'custom';
    variable: string;
    key: string;
    source: PathSource;
    path?: string;
  };
  formats: Format[];
  /** Whether this host can open a native file dialog for a path (GB2-HY9XHM): the desktop app only. */
  choose: boolean;
};

async function load() {
  const response = await fetch('/api/v1/settings/renderers');
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as Readiness;
}

async function persist(key: string, path: string | null) {
  const response = await fetch(`/api/v1/settings/plugins/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) throw new Error(await response.text());
}

/** Opens the host's file dialog for one path and saves the choice; `null` when the person cancels. */
async function pick(key: string) {
  const response = await fetch(`/api/v1/settings/plugins/${encodeURIComponent(key)}/choose`, { method: 'POST' });
  if (!response.ok) throw new Error(await response.text());
  return response.status === 204 ? null : ((await response.json()) as { path: string }).path;
}

/** The path a field shows as its value: only one the person or the environment chose. */
export function chosenPath({ source, path }: { source: PathSource; path?: string }) {
  return source === 'settings' || source === 'environment' ? (path ?? '') : '';
}

/**
 * HS2-Q9TXER: what the host knows about its diagram renderer, re-read on demand.
 * GB2-8YY3TM: each path field saves itself when committed, then the readiness is read again.
 */
export function createRendererState(read = load, write = persist, choose = pick) {
  const readiness = signal<Readiness | null>(null);
  const loading = signal(false);
  const error = signal('');
  /** The result of the last Copy Command (GB2-SWK512). */
  const copied = signal('');
  /** The path key whose save is in flight. */
  const saving = signal<string | null>(null);
  /** A failed save's message, by path key. */
  const pathErrors = signal<Record<string, string>>({});
  let sequence = 0;

  async function reread(request: number) {
    const result = await read();
    if (request === sequence) readiness.value = result;
  }

  async function refresh() {
    if (loading.value) return;
    const request = ++sequence;
    loading.value = true;
    error.value = '';
    copied.value = '';
    try {
      await reread(request);
    } catch (failure) {
      error.value = failure instanceof Error ? failure.message : 'Could not read renderer readiness.';
    } finally {
      loading.value = false;
    }
  }

  function current(key: string) {
    const report = readiness.value;
    if (report === null) return undefined;
    if (report.renderer.key === key) return report.renderer;
    return report.formats.flatMap(({ requirements }) => requirements).find((requirement) => requirement.key === key);
  }

  /** Saves a committed path, or clears it when empty. An unchanged or environment-owned path is left alone. */
  async function savePath(key: string, value: string) {
    const target = current(key);
    if (target === undefined || target.source === 'environment' || saving.value !== null) return;
    const path = value.trim();
    if (Object.hasOwn(pathErrors.peek(), key)) {
      pathErrors.value = Object.fromEntries(Object.entries(pathErrors.peek()).filter(([name]) => name !== key));
    }
    if (path === chosenPath(target)) return;
    saving.value = key;
    const request = ++sequence;
    try {
      await write(key, path === '' ? null : path);
      await reread(request);
    } catch (failure) {
      pathErrors.value = {
        ...pathErrors.value,
        [key]: failure instanceof Error ? failure.message : 'Could not save the path.',
      };
    } finally {
      saving.value = null;
    }
  }

  /** Chooses a path with the host's file dialog (GB2-HY9XHM); a cancelled dialog changes nothing. */
  async function choosePath(key: string) {
    const target = current(key);
    if (target === undefined || target.source === 'environment' || saving.value !== null) return;
    if (readiness.value?.choose !== true) return;
    pathErrors.value = Object.fromEntries(Object.entries(pathErrors.value).filter(([name]) => name !== key));
    saving.value = key;
    const request = ++sequence;
    try {
      if ((await choose(key)) !== null) await reread(request);
    } catch (failure) {
      pathErrors.value = {
        ...pathErrors.value,
        [key]: failure instanceof Error ? failure.message : 'Could not choose the path.',
      };
    } finally {
      saving.value = null;
    }
  }

  return { readiness, loading, error, copied, saving, pathErrors, refresh, savePath, choosePath };
}

export type RendererState = ReturnType<typeof createRendererState>;

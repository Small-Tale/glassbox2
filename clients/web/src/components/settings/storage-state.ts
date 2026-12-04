import { computed, signal } from 'kerfjs';

export type Scope = { kind: 'all' } | { kind: 'project'; project: string };
type Group = { project: string | null; bytes: number; bundles: number };
export const retentionChoices = [
  { value: 'until_cleared', label: 'Keep Until Cleared' },
  { value: 'days', label: 'Keep for a Number of Days' },
  { value: 'count', label: 'Keep the Most Recent Reviews' },
] as const;
type RetentionKind = (typeof retentionChoices)[number]['value'];
export type Retention = { kind: 'until_cleared' } | { kind: 'days'; days: number } | { kind: 'count'; count: number };
export const maxRetentionLimit = 4_294_967_295;
export type Usage = { bytes: number; bundles: number; projects: Group[]; retention: Retention };
export type Report = {
  removed_bundles: number;
  reclaimed_bytes: number;
  active_bundles: number;
  problems: { bundle: string; message: string }[];
};

async function request<T>(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as T;
}

function load() {
  return request<Usage>('/api/v1/feedback/storage');
}

function remove(scope: Scope) {
  return request<Report>('/api/v1/feedback/storage/cleanup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, confirmed: true }),
  });
}

function savePolicy(policy: Retention) {
  return request<Report>('/api/v1/feedback/storage/retention', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ policy, confirmed: true }),
  });
}

function limitOf(policy: Retention): string {
  if (policy.kind === 'count') return String(policy.count);
  if (policy.kind === 'days') return String(policy.days);
  return '';
}

export function formatBytes(bytes: number) {
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  const index = bytes === 0 ? 0 : Math.min(Math.floor(Math.log(bytes) / Math.log(1000)), units.length - 1);
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1000 ** index)} ${units[index]}`;
}

export function createStorageState(read = load, cleanup = remove, save = savePolicy) {
  const usage = signal<Usage | null>(null);
  const scope = signal<Scope | null>(null);
  const loading = signal(false);
  const deleting = signal(false);
  const error = signal('');
  const report = signal<Report | null>(null);
  /** The result of the last Copy Path (GB2-SWK512). */
  const copied = signal('');
  const retentionKind = signal<RetentionKind>('until_cleared');
  const retentionLimit = signal('');
  const pendingPolicy = signal<Retention | null>(null);
  const retentionApplied = signal(false);
  const draftPolicy = computed<Retention | null>(() => {
    const kind = retentionKind.value;
    if (kind === 'until_cleared') return { kind };
    const raw = retentionLimit.value;
    const limit = Number(raw);
    if (!/^\d+$/u.test(raw) || !Number.isInteger(limit) || limit < 1 || limit > maxRetentionLimit) return null;
    return kind === 'count' ? { kind, count: limit } : { kind, days: limit };
  });
  const canApply = computed(() => {
    const draft = draftPolicy.value;
    const saved = usage.value?.retention;
    return draft !== null && saved !== undefined && (draft.kind !== saved.kind || limitOf(draft) !== limitOf(saved));
  });
  const confirming = computed(() => scope.value !== null || pendingPolicy.value !== null);

  function setDraft(policy: Retention) {
    retentionKind.value = policy.kind;
    retentionLimit.value = limitOf(policy);
  }

  async function refresh(resetDraft = false) {
    if (loading.value) return;
    loading.value = true;
    error.value = '';
    copied.value = '';
    const previous = usage.value?.retention;
    try {
      const next = await read();
      if (
        resetDraft ||
        previous === undefined ||
        (retentionKind.value === previous.kind && retentionLimit.value === limitOf(previous))
      ) {
        setDraft(next.retention);
      }
      usage.value = next;
    } catch (failure) {
      error.value = failure instanceof Error ? failure.message : 'Could not read review storage.';
    } finally {
      loading.value = false;
    }
  }

  function confirm(target: Scope | null) {
    if (deleting.value || (loading.value && target !== null)) return;
    pendingPolicy.value = null;
    scope.value = target;
  }

  function chooseRetention(kind: string) {
    if (!retentionChoices.some((choice) => choice.value === kind) || deleting.value) return;
    const policy = usage.value?.retention;
    if (policy?.kind === kind) setDraft(policy);
    else {
      retentionKind.value = kind as RetentionKind;
      retentionLimit.value = kind === 'count' ? '50' : kind === 'days' ? '30' : '';
    }
    retentionApplied.value = false;
  }

  async function applyPolicy(confirmed = false) {
    const policy = confirmed ? pendingPolicy.value : draftPolicy.value;
    if (policy === null || !canApply.value || loading.value || deleting.value) return;
    if (policy.kind !== 'until_cleared' && !confirmed) {
      pendingPolicy.value = policy;
      return;
    }
    deleting.value = true;
    error.value = '';
    report.value = null;
    retentionApplied.value = false;
    try {
      report.value = await save(policy);
      retentionApplied.value = true;
      pendingPolicy.value = null;
      await refresh(true);
    } catch (failure) {
      error.value = failure instanceof Error ? failure.message : 'Could not apply review retention.';
    } finally {
      deleting.value = false;
    }
  }

  async function clear() {
    const target = scope.value;
    if (target === null || deleting.value || loading.value) return;
    deleting.value = true;
    report.value = null;
    retentionApplied.value = false;
    error.value = '';
    try {
      report.value = await cleanup(target);
      scope.value = null;
      await refresh();
    } catch (failure) {
      error.value = failure instanceof Error ? failure.message : 'Could not clear saved reviews.';
    } finally {
      deleting.value = false;
    }
  }

  return {
    usage,
    scope,
    loading,
    deleting,
    error,
    report,
    copied,
    refresh,
    confirm,
    clear,
    retentionKind,
    retentionLimit,
    pendingPolicy,
    retentionApplied,
    canApply,
    confirming,
    chooseRetention,
    applyPolicy,
  };
}

export type StorageState = ReturnType<typeof createStorageState>;

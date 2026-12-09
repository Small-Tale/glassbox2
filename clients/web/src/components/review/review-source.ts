import { signal } from 'kerfjs';

import { copiedMessage } from './file-action-menu.ts';
import { emptyFileSelection, type FileSelection, selectedFiles } from './file-selection.ts';
import type { RangeTarget } from './review-link.js';

export const gitModes = [
  { value: 'working_tree', label: 'Working Tree' },
  { value: 'staged', label: 'Staged Changes' },
  { value: 'unstaged', label: 'Unstaged Changes' },
  { value: 'commit', label: 'Commit' },
  { value: 'range', label: 'Commit Range' },
  { value: 'branch', label: 'Branch Comparison' },
] as const;

export type GitMode = (typeof gitModes)[number]['value'];
export type SourceKind = 'git' | 'paths';

export type ReviewSource =
  | { kind: 'git'; directory: string; mode: { kind: GitMode; revision?: string; before?: string; after?: string } }
  | { kind: 'paths'; before: string; after: string }
  | { kind: 'difftool' };

export type ReviewFile = {
  path: string;
  previous_path: string | null;
  status: 'added' | 'copied' | 'deleted' | 'modified' | 'renamed' | 'type_changed' | 'unmerged';
};

export type ReviewFiles = {
  identity: string;
  comparison: string;
  branch: string | null;
  files: ReviewFile[];
};

export type FileAction = 'copy_relative' | 'copy_absolute' | 'reveal' | 'open';

/**
 * GB2-CT90CY: copy the relative or absolute paths of several selected files, one per line, in list order. Absolute
 * paths come from one host request.
 */
export async function copyFilePaths(
  action: 'copy_relative' | 'copy_absolute',
  source: ReviewSource,
  files: readonly { index: number; path: string }[],
) {
  let paths = files.map(({ path }) => path);
  if (action === 'copy_absolute') {
    const response = await fetch('/api/v1/review/file/paths', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, files }),
    });
    if (!response.ok) throw new Error(await response.text());
    paths = (await response.json()) as string[];
  }
  await navigator.clipboard.writeText(paths.join('\n'));
  return copiedMessage(action, paths.length);
}

export async function performFileAction(action: FileAction, source: ReviewSource, index: number, path: string) {
  if (action === 'copy_relative') {
    await navigator.clipboard.writeText(path);
    return 'Relative path copied.';
  }
  const response = await fetch('/api/v1/review/file/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, source, index, path }),
  });
  if (!response.ok) throw new Error(await response.text());
  if (action === 'copy_absolute') {
    const absolute = (await response.json()) as string;
    await navigator.clipboard.writeText(absolute);
    return 'Absolute path copied.';
  }
  return '';
}

async function loadFiles(source: ReviewSource): Promise<ReviewFiles> {
  const response = await fetch('/api/v1/review/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(source),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as ReviewFiles;
}

export function createReviewSourceState(
  initial?: ReviewFiles,
  load = loadFiles,
  runAction = performFileAction,
  copyPaths = copyFilePaths,
) {
  const review = signal<ReviewFiles | null>(initial ?? null);
  const sourceKind = signal<SourceKind>('git');
  const gitMode = signal<GitMode>('working_tree');
  const formOpen = signal(false);
  const activeSource = signal<ReviewSource | null>(null);
  const pending = signal(false);
  const error = signal('');
  const filter = signal('');
  const fileActionStatus = signal('');
  const selected = signal<number | undefined>(undefined);
  /** Several files chosen in the navigator around the active `selected` file (GB2-51GSNA). */
  const fileSelection = signal<FileSelection>(emptyFileSelection);
  const collapsed = signal<ReadonlySet<string>>(new Set());
  const fields = signal<Record<string, string>>({});
  let requestNumber = 0;
  let actionNumber = 0;

  async function open(source: ReviewSource, selectFirst = false) {
    const request = ++requestNumber;
    pending.value = true;
    error.value = '';
    try {
      const result = await load(source);
      if (request !== requestNumber) return;
      review.value = result;
      activeSource.value = source;
      const singleDifftoolFile = source.kind === 'difftool' && result.files.length === 1;
      selected.value = result.files.length > 0 && (selectFirst || singleDifftoolFile) ? 0 : undefined;
      fileSelection.value = emptyFileSelection;
      fileActionStatus.value = '';
      collapsed.value = new Set();
      filter.value = '';
      formOpen.value = false;
    } catch (failure) {
      if (request !== requestNumber) return;
      error.value = failure instanceof Error ? failure.message : 'Could not open the comparison.';
      formOpen.value = true;
    } finally {
      if (request === requestNumber) pending.value = false;
    }
  }

  async function openDifftool() {
    try {
      const response = await fetch('/api/v1/difftool');
      if (
        response.ok &&
        response.headers.get('Content-Type')?.startsWith('application/json') === true &&
        requestNumber === 0
      ) {
        await open({ kind: 'difftool' });
      }
    } catch {
      // Source entry stays available if the host cannot report an initial launch.
    }
  }

  async function openRange({ directory, before, after }: RangeTarget) {
    sourceKind.value = 'git';
    gitMode.value = 'range';
    fields.value = { repository: directory, 'from-revision': before, 'to-revision': after };
    await open({ kind: 'git', directory, mode: { kind: 'range', before, after } }, true);
  }

  async function openUnstaged(directory: string) {
    sourceKind.value = 'git';
    gitMode.value = 'unstaged';
    fields.value = { repository: directory };
    await open({ kind: 'git', directory, mode: { kind: 'unstaged' } }, true);
  }

  async function runFileAction(action: FileAction) {
    const index = selected.value;
    const source = activeSource.value;
    const file = index === undefined ? undefined : review.value?.files[index];
    if (source === null || index === undefined || file === undefined) return;
    const several = selectedFiles(fileSelection.value, index).flatMap((position) => {
      const entry = review.value?.files[position];
      return entry === undefined ? [] : [{ index: position, path: entry.path }];
    });
    const request = ++actionNumber;
    fileActionStatus.value = '';
    const isCurrent = () => request === actionNumber && source === activeSource.value && index === selected.value;
    try {
      // GB2-CT90CY: with several files selected, only the path copies apply; one-file commands are disabled.
      const message =
        several.length > 1
          ? action === 'copy_relative' || action === 'copy_absolute'
            ? await copyPaths(action, source, several)
            : ''
          : await runAction(action, source, index, file.path);
      if (isCurrent()) fileActionStatus.value = message;
    } catch (failure) {
      if (isCurrent()) {
        fileActionStatus.value = failure instanceof Error ? failure.message : 'Could not perform the file action.';
      }
    }
  }

  return {
    review,
    activeSource,
    sourceKind,
    gitMode,
    formOpen,
    pending,
    error,
    filter,
    fileActionStatus,
    runFileAction,
    selected,
    fileSelection,
    collapsed,
    fields,
    open,
    openDifftool,
    openRange,
    openUnstaged,
  };
}

export type ReviewSourceState = ReturnType<typeof createReviewSourceState>;

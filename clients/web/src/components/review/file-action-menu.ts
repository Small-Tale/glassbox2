import type { FileAction } from './review-source.js';

/**
 * GB2-CT90CY: the Changed Files commands for one file or for several selected files. With several, labels count the
 * files and commands that open one file at a time are disabled with a reason.
 */
export type FileActionCommand = {
  readonly value: FileAction | 'toggle-reviewed';
  readonly label: string;
  readonly disabled: boolean;
  readonly disabledReason?: string;
  /** For `toggle-reviewed`: whether the command clears marks. */
  readonly unmark?: boolean;
};

export const severalFilesReason = 'Opens one file at a time.';

export function fileActionCommands(input: {
  /** How many files the commands act on. */
  readonly count: number;
  readonly hasSource: boolean;
  /** A Git difftool comparison names no live file, so only relative paths are available. */
  readonly difftool: boolean;
  /** Review progress, when the surface offers it: whether every target is reviewed and a mark can be saved. */
  readonly progress?: { readonly allReviewed: boolean; readonly ready: boolean };
}): FileActionCommand[] {
  const { count, hasSource, difftool, progress } = input;
  const several = count > 1;
  const none = count === 0 || !hasSource;
  const path = (action: FileAction, one: string, many: string): FileActionCommand => ({
    value: action,
    label: several ? many : one,
    disabled: none || (difftool && action !== 'copy_relative'),
  });
  const single = (action: FileAction, label: string): FileActionCommand =>
    several
      ? { value: action, label, disabled: true, disabledReason: severalFilesReason }
      : { value: action, label, disabled: none || difftool };
  const commands = [
    path('copy_relative', 'Copy Relative Path', `Copy ${count} Relative Paths`),
    path('copy_absolute', 'Copy Absolute Path', `Copy ${count} Absolute Paths`),
    single('reveal', 'Reveal in File Manager'),
    single('open', 'Open in Default Editor'),
  ];
  if (progress === undefined) return commands;
  const unmark = count > 0 && progress.allReviewed;
  const label = several
    ? unmark
      ? `Mark ${count} Files as Unreviewed`
      : `Mark ${count} Files Reviewed`
    : unmark
      ? 'Mark as Unreviewed'
      : 'Mark Reviewed';
  return [{ value: 'toggle-reviewed', label, disabled: count === 0 || !progress.ready, unmark }, ...commands];
}

/** The message after several paths are copied. */
export function copiedMessage(action: 'copy_relative' | 'copy_absolute', count: number) {
  const kind = action === 'copy_relative' ? 'relative' : 'absolute';
  return count === 1
    ? `${kind === 'relative' ? 'Relative' : 'Absolute'} path copied.`
    : `${count} ${kind} paths copied.`;
}

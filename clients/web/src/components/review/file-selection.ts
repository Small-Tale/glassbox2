/**
 * GB2-51GSNA: several changed files can be selected in the navigator, while the comparison shows one: the active
 * file. These are the rules between the tree's selection and that active file.
 */

/** The navigator's selection: the chosen files, the range anchor, and the active file the set was made around. */
export type FileSelection = {
  readonly files: readonly number[];
  readonly anchor: number | undefined;
  readonly active: number | undefined;
};

export const emptyFileSelection: FileSelection = { files: [], anchor: undefined, active: undefined };

/**
 * The files the navigator shows selected. A set made around another active file no longer applies: opening a file
 * from history, Next File or a new review selects just that file.
 */
export function selectedFiles(selection: FileSelection, active: number | undefined): readonly number[] {
  if (active === undefined) return [];
  return selection.active === active && selection.files.includes(active) ? selection.files : [active];
}

/** The range anchor for the tree: the set's own anchor, or the active file. */
export function selectionAnchor(selection: FileSelection, active: number | undefined): number | undefined {
  return selection.active === active && selection.anchor !== undefined ? selection.anchor : active;
}

const fileIndex = (id: string) => (id.startsWith('file:') ? Number(id.slice('file:'.length)) : undefined);

/** What a selection request from the tree means for the review. */
export type TreeSelectionResult =
  /** A plain click on a folder row: expand or collapse it and keep the selection. */
  | { kind: 'folder'; id: string }
  /** The new selection; `chosen` when a file was opened by a plain click or added by a toggle. */
  | { kind: 'files'; selection: FileSelection; chosen: boolean };

export function applyTreeSelection(
  change: { readonly selected: readonly string[]; readonly anchor: string; readonly gesture: string },
  active: number | undefined,
): TreeSelectionResult {
  const files = change.selected.map(fileIndex).filter((index) => index !== undefined);
  const anchor = fileIndex(change.anchor);
  if (anchor === undefined && change.gesture === 'replace') return { kind: 'folder', id: change.anchor };
  const keep = active !== undefined && files.includes(active) ? active : undefined;
  let next: number | undefined;
  let chosen = false;
  if (change.gesture === 'replace') {
    next = anchor;
    chosen = true;
  } else if (change.gesture === 'toggle' && anchor !== undefined && files.includes(anchor)) {
    next = anchor;
    chosen = true;
  } else if (change.gesture === 'extend') {
    next = keep ?? anchor ?? files.at(-1);
  } else {
    next = keep ?? files.at(-1);
  }
  return { kind: 'files', selection: { files, anchor: anchor ?? next, active: next }, chosen };
}

/**
 * A context menu on a file row: inside the group it keeps the group and makes that row active; outside it, it
 * selects just that row.
 */
export function contextSelection(selection: FileSelection, active: number | undefined, row: number): FileSelection {
  const files = selectedFiles(selection, active);
  return files.includes(row)
    ? { files, anchor: selectionAnchor(selection, active), active: row }
    : { files: [row], anchor: row, active: row };
}

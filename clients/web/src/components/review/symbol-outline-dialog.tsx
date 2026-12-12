import { px } from '@kerfjs/ui/css-values';
import { deviceClass } from '@kerfjs/ui/device-class';
import { List } from '@kerfjs/ui/list';
import { ListInsetControl } from '@kerfjs/ui/list-inset-control';
import { SegmentedControl } from '@kerfjs/ui/segmented-control';
import { closeDialog, DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { Text } from '@kerfjs/ui/text';
import { TextField } from '@kerfjs/ui/text-field';
import { effect } from 'kerfjs';

import type { Definition } from './definition-navigation.js';
import {
  type CardSelection,
  type GroupedDeclaration,
  groupedSymbol,
  type OutlineSide,
  outlineSides,
  type SymbolOutline,
} from './symbol-outline.js';
import { outlineSideLabels, SymbolOutlineBody } from './symbol-outline-body.js';

const device = deviceClass();

export function SymbolOutlineDialog({
  id,
  state,
  path,
  status,
  embedded = false,
}: {
  id: string;
  state: SymbolOutline;
  /** The file the outline is for; its status decides which sides can be chosen. */
  path: string;
  status: string;
  embedded?: boolean;
}) {
  const cards = state.scope.value === 'cards';
  // GB2-T8EFA6: across cards either side can be chosen; an added or deleted file keeps its only side.
  const sides: OutlineSide[] = cards ? ['before', 'after'] : outlineSides(status);
  const side: OutlineSide = sides.includes(state.side.value) ? state.side.value : (sides[0] ?? 'after');
  const result = state.result.value;
  const filterable = cards
    ? (state.groups.value?.length ?? 0) > 0
    : result?.status === 'found' && result.symbols.length > 0;
  return (
    <DialogSurface
      id={id}
      className="symbol-outline"
      label="Symbol Outline"
      presentation={embedded ? 'embedded' : device.value.compact ? 'fullscreen' : 'modal'}
      preferredWidth={px(520)}
      bodyInset="none"
      rootAttributes={{ 'data-key': id }}
    >
      <List gap>
        <Text tone="quiet" controlMargins="rl" wrap="anywhere">
          {cards
            ? `Choosing a symbol shows it in its file's card, on the ${outlineSideLabels[side]} side.`
            : sides.length > 1
              ? `Choosing a symbol shows ${path} on the ${outlineSideLabels[side]} side.`
              : `${path} exists only on the ${outlineSideLabels[side]} side.`}
        </Text>
        {sides.length > 1 ? (
          <ListInsetControl>
            <SegmentedControl
              id={`${id}-side`}
              label="Show Symbols From"
              action={`${id}:side`}
              choices={sides.map((value) => ({ value, label: outlineSideLabels[value] }))}
              value={side}
              size="compact"
              layout="equal"
            />
          </ListInsetControl>
        ) : null}
        {filterable ? (
          <div data-key={`${id}-filter`}>
            <ListInsetControl>
              <TextField
                type="search"
                size="compact"
                ariaLabel="Filter Symbols"
                name="outline-filter"
                placeholder="Filter Symbols"
                value={state.filter.value}
              />
            </ListInsetControl>
          </div>
        ) : null}
        <SymbolOutlineBody id={id} state={state} />
      </List>
    </DialogSurface>
  );
}

type Selection = Parameters<SymbolOutline['load']>[0];

/** GB2-T8EFA6: the files shown as cards, and how a chosen declaration is shown in its card. */
export type OutlineCards = {
  /** The selected card files, or `undefined` for the one-file view. Reads signals. */
  selected: () => readonly CardSelection[] | undefined;
  resolve: (declaration: GroupedDeclaration) => Promise<Definition | undefined>;
  show: (destination: Definition) => void;
};

/**
 * Opens the outline for the selected file, keeps it current while open, and reveals a chosen declaration with `show`.
 * `selected` reads signals, so the outline reloads when the diff on screen changes under an open dialog. While
 * several files show as cards, `cards` gives one outline grouped by file instead.
 */
export function wireSymbolOutline(
  root: HTMLElement,
  id: string,
  state: SymbolOutline,
  selected: () => (Selection & { status: string }) | undefined,
  show: (destination: Definition) => Promise<void>,
  cards?: OutlineCards,
) {
  const controller = new AbortController();
  let choice = 0;
  const dialog = () => root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(id)}`);
  // Several outlines can share a page (the catalog), so rows and the filter belong to the dialog they are in.
  const inside = `#${CSS.escape(id)}`;
  const chosenSide = (status: string) => {
    const sides = outlineSides(status);
    return sides.includes(state.side.value) ? state.side.value : (sides[0] ?? 'after');
  };
  /** Loads what the dialog shows now: every card's outline, or the one file's. */
  function refresh(wanted: OutlineSide, reloadCards = false) {
    choice++;
    const shown = cards?.selected();
    if (shown !== undefined) {
      state.scope.value = 'cards';
      void state.loadCards(shown, wanted, reloadCards);
      return;
    }
    state.scope.value = 'file';
    const current = selected();
    if (current !== undefined) void state.load(current, chosenSide(current.status));
  }
  function reload() {
    const current = cards?.selected() === undefined ? selected() : undefined;
    if (current !== undefined) state.side.value = chosenSide(current.status);
    refresh(state.side.value, true);
  }
  const stop = effect(() => {
    // Read both, so a change between one file and the cards reloads an open dialog.
    const shown = cards?.selected();
    const current = selected();
    if (dialog()?.open !== true || (shown === undefined && current === undefined)) return;
    refresh(state.side.peek());
  });
  async function showCard(cards: OutlineCards, declaration: GroupedDeclaration) {
    const request = ++choice;
    const started = dialog();
    const current = () => request === choice && !controller.signal.aborted && (started === null || started.open);
    try {
      const destination = await cards.resolve(declaration);
      if (destination === undefined || !current()) return;
      if (started?.matches(':modal') === true) {
        // Native close restores opener focus. The declaration takes focus after that restoration.
        started.addEventListener(
          'close',
          () => {
            if (request === choice) cards.show(destination);
          },
          { once: true, signal: controller.signal },
        );
        closeDialog(started);
      } else {
        cards.show(destination);
      }
    } catch (error) {
      if (current()) state.error.value = error instanceof Error ? error.message : 'Could not open the declaration.';
    }
  }

  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest<HTMLElement>('[data-action]');
      const action = control?.dataset.action;
      if (action === `${id}:open`) {
        const modal = dialog();
        if (modal === null) return;
        state.filter.value = '';
        reload();
        openDialog(modal);
      }
      if (action === `${id}:side`) {
        const value = control?.dataset.segmentValue;
        if (value === 'before' || value === 'after') {
          state.side.value = value;
          refresh(value);
        }
      }
      const rowId = control?.dataset.itemId ?? control?.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
      const grouped = state.scope.value === 'cards';
      const row = rowId?.startsWith('symbol:') === true || (grouped && rowId?.startsWith('outline-file:') === true);
      if (rowId === undefined || !row || control?.closest(inside) === null) return;
      if (action === 'outline-symbol-toggle') {
        const collapsed = new Set(state.collapsed.value);
        if (collapsed.has(rowId)) collapsed.delete(rowId);
        else collapsed.add(rowId);
        state.collapsed.value = collapsed;
        return;
      }
      if (action !== 'outline-symbol-select') return;
      if (grouped && cards !== undefined) {
        const chosen = groupedSymbol(state.groups.value ?? [], rowId);
        if (chosen !== undefined) void showCard(cards, { file: chosen.group.file, symbol: chosen.symbol });
        return;
      }
      const result = state.result.value;
      const symbol = result?.status === 'found' ? result.symbols[Number(rowId.slice('symbol:'.length))] : undefined;
      const destination = symbol === undefined ? undefined : state.destination(symbol);
      if (destination === undefined) return;
      const modal = dialog();
      if (modal !== null) closeDialog(modal);
      void show(destination);
    },
    { signal: controller.signal },
  );
  root.addEventListener(
    'input',
    (event) => {
      if (
        event.target instanceof HTMLInputElement &&
        event.target.name === 'outline-filter' &&
        event.target.closest(inside) !== null
      ) {
        state.filter.value = event.target.value;
      }
    },
    { signal: controller.signal },
  );
  return () => {
    controller.abort();
    stop();
  };
}

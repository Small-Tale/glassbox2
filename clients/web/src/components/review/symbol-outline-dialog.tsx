import { Button } from '@kerfjs/ui/button';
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
import { type OutlineSide, outlineSides, type SymbolOutline } from './symbol-outline.js';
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
  const sides = outlineSides(status);
  const side: OutlineSide = sides.includes(state.side.value) ? state.side.value : (sides[0] ?? 'after');
  const result = state.result.value;
  return (
    <DialogSurface
      id={id}
      className="symbol-outline"
      label="Symbol Outline"
      presentation={embedded ? 'embedded' : device.value.compact ? 'fullscreen' : 'modal'}
      preferredWidth={px(520)}
      bodyInset="none"
      rootAttributes={{ 'data-key': id }}
      footer={
        <Button action={`${id}:close`} emphasis="secondary">
          Close
        </Button>
      }
    >
      <List gap>
        <Text tone="quiet" controlMargins="rl" wrap="anywhere">
          {sides.length > 1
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
        {result?.status === 'found' && result.symbols.length > 0 ? (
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

/**
 * Opens the outline for the selected file, keeps it current while open, and reveals a chosen declaration with `show`.
 * `selected` reads signals, so the outline reloads when the diff on screen changes under an open dialog.
 */
export function wireSymbolOutline(
  root: HTMLElement,
  id: string,
  state: SymbolOutline,
  selected: () => (Selection & { status: string }) | undefined,
  show: (destination: Definition) => Promise<void>,
) {
  const controller = new AbortController();
  const dialog = () => root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(id)}`);
  // Several outlines can share a page (the catalog), so rows and the filter belong to the dialog they are in.
  const inside = `#${CSS.escape(id)}`;
  const chosenSide = (status: string) => {
    const sides = outlineSides(status);
    return sides.includes(state.side.value) ? state.side.value : (sides[0] ?? 'after');
  };
  function reload() {
    const current = selected();
    if (current === undefined) return;
    state.side.value = chosenSide(current.status);
    void state.load(current, state.side.value);
  }
  const stop = effect(() => {
    const current = selected();
    if (dialog()?.open !== true || current === undefined) return;
    void state.load(current, chosenSide(current.status));
  });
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
      if (action === `${id}:close`) {
        const modal = dialog();
        if (modal !== null) closeDialog(modal);
      }
      if (action === `${id}:side`) {
        const value = control?.dataset.segmentValue;
        const current = selected();
        if ((value === 'before' || value === 'after') && current !== undefined) {
          state.side.value = value;
          void state.load(current, value);
        }
      }
      const rowId = control?.dataset.itemId ?? control?.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
      if (rowId === undefined || !rowId.startsWith('symbol:') || control?.closest(inside) === null) return;
      if (action === 'outline-symbol-toggle' || action === 'outline-symbol-select') {
        const result = state.result.value;
        const symbol = result?.status === 'found' ? result.symbols[Number(rowId.slice('symbol:'.length))] : undefined;
        if (action === 'outline-symbol-toggle') {
          const collapsed = new Set(state.collapsed.value);
          if (collapsed.has(rowId)) collapsed.delete(rowId);
          else collapsed.add(rowId);
          state.collapsed.value = collapsed;
          return;
        }
        const destination = symbol === undefined ? undefined : state.destination(symbol);
        if (destination === undefined) return;
        const modal = dialog();
        if (modal !== null) closeDialog(modal);
        void show(destination);
      }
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

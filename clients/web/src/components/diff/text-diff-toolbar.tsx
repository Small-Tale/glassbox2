import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import type { SafeHtml } from 'kerfjs';
import { Columns2, Rows2, WrapText } from 'lucide';

import { effectiveLayout, type TextDiffState } from './text-diff.js';
import { toolsCollapseBelow } from './toolbar-collapse.js';

export function TextDiffToolbar({
  id,
  state,
  settings,
  disabledReason,
  settingsActive = false,
}: {
  id: string;
  state: TextDiffState;
  settings?: SafeHtml;
  disabledReason?: string;
  settingsActive?: boolean;
}) {
  return (
    <>
      <ToolbarControlGroup
        label="Diff Layout"
        content="icon"
        hideBelow={settingsActive ? undefined : toolsCollapseBelow}
      >
        <ToolbarButton
          action={`${id}:split`}
          pressed={!settingsActive && effectiveLayout(state) === 'split'}
          disabled={!settingsActive && disabledReason !== undefined}
          ariaLabel="Side by Side"
          title={settingsActive ? 'Side by Side' : (disabledReason ?? 'Side by Side')}
          icon={<LucideIcon icon={Columns2} name="columns-2" />}
        />
        <ToolbarButton
          action={`${id}:inline`}
          pressed={!settingsActive && effectiveLayout(state) === 'inline'}
          disabled={!settingsActive && disabledReason !== undefined}
          ariaLabel="Inline"
          title={settingsActive ? 'Inline' : (disabledReason ?? 'Inline')}
          icon={<LucideIcon icon={Rows2} name="rows-2" />}
        />
        {settings}
      </ToolbarControlGroup>
      <ToolbarControlGroup label="Line Wrapping" content="icon" hideBelow={toolsCollapseBelow}>
        <ToolbarButton
          action={`${id}:wrap`}
          pressed={!settingsActive && state.wrap.value}
          disabled={disabledReason !== undefined}
          ariaLabel="Wrap"
          title={disabledReason ?? 'Wrap'}
          icon={<LucideIcon icon={WrapText} name="wrap-text" />}
        />
      </ToolbarControlGroup>
    </>
  );
}

export function wireTextDiffToolbar(root: HTMLElement, id: string, state: TextDiffState) {
  const controller = new AbortController();
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const action = event.target.closest<HTMLElement>('button[data-action]')?.dataset.action;
      if (action === `${id}:split`) state.layout.value = 'split';
      if (action === `${id}:inline`) state.layout.value = 'inline';
      if (action === `${id}:wrap`) state.wrap.value = !state.wrap.value;
    },
    { signal: controller.signal },
  );
  return () => {
    controller.abort();
  };
}

import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { Compass, ShieldAlert } from 'lucide';

import { toolsCollapseBelow } from '../diff/toolbar-collapse.js';
import type { AnalysisState, Selection } from './analysis-state.js';

const labels = { risk: 'Risk Analysis', guidance: 'Code Guidance' } as const;
const actions = [
  { mode: 'risk', icon: ShieldAlert, name: 'shield-alert' },
  { mode: 'guidance', icon: Compass, name: 'compass' },
] as const;

export function AnalysisControls({
  id,
  state,
  disabledReason,
  showSelection = true,
}: {
  id: string;
  state: AnalysisState;
  disabledReason?: string;
  showSelection?: boolean;
}) {
  return (
    <>
      {actions.map(({ mode, icon, name }) => (
        <ToolbarControlGroup label={labels[mode]} content="icon" hideBelow={toolsCollapseBelow}>
          <ToolbarButton
            action={`${id}:${mode}`}
            ariaLabel={labels[mode]}
            title={disabledReason ?? labels[mode]}
            disabled={disabledReason !== undefined}
            pressed={showSelection && state.modes[mode].enabled.value}
            icon={<LucideIcon icon={icon} name={name} />}
          />
        </ToolbarControlGroup>
      ))}
    </>
  );
}

export function wireAnalysisControls(
  root: HTMLElement,
  id: string,
  state: AnalysisState,
  selected: () => Selection | undefined,
) {
  const controller = new AbortController();
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const action = event.target.closest<HTMLElement>('button[data-action]')?.dataset.action;
      if (action === `${id}:risk`) void state.toggle('risk', selected());
      if (action === `${id}:guidance`) void state.toggle('guidance', selected());
      if (action === `${id}:next`) state.stepIndex.value++;
      if (action === `${id}:previous`) state.stepIndex.value = Math.max(0, state.stepIndex.value - 1);
    },
    { signal: controller.signal },
  );
  return () => {
    controller.abort();
  };
}

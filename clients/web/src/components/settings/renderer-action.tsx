import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import { PlugZap } from 'lucide';

export function RendererAction({ id }: { id: string }) {
  return (
    <ToolbarControlGroup label="Diagram Renderers" appearance="borderless" content="icon" single>
      <ToolbarButton
        action={`${id}:open`}
        ariaLabel="Diagram Renderers"
        title="Diagram Renderers"
        icon={<LucideIcon icon={PlugZap} name="plug-zap" />}
      />
    </ToolbarControlGroup>
  );
}

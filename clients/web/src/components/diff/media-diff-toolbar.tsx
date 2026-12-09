import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import type { SafeHtml } from 'kerfjs';
import { Scan, ZoomIn, ZoomOut } from 'lucide';

import type { MediaDiffImages } from './media-diff.js';
import type { MediaDiffState } from './media-diff-state.ts';
import { modeAvailable } from './media-mode.js';
import { mediaModes } from './media-tools.js';

export function MediaDiffToolbar({
  id,
  images,
  state,
  allowRegions = true,
  settings,
  disabledReason,
  settingsActive = false,
}: {
  id: string;
  images: MediaDiffImages;
  state: MediaDiffState;
  allowRegions?: boolean;
  settings?: SafeHtml;
  disabledReason?: string;
  settingsActive?: boolean;
}) {
  return (
    <>
      <ToolbarControlGroup label="Image Comparison" content="icon" overflow="wrap">
        {mediaModes
          .filter(({ key }) => modeAvailable(key, images))
          .map(({ key, label, icon, name }) => (
            <ToolbarButton
              action={`${id}:${key}`}
              pressed={!settingsActive && state.mode.value === key}
              disabled={!settingsActive && disabledReason !== undefined}
              ariaLabel={label}
              title={settingsActive ? label : (disabledReason ?? label)}
              icon={<LucideIcon icon={icon} name={name} />}
            />
          ))}
        {settings}
      </ToolbarControlGroup>
      {state.mode.value === 'metadata' || state.mode.value === 'source' ? null : (
        <ToolbarControlGroup label="Image Tools" content="icon">
          <ToolbarButton
            action={`${id}:out`}
            disabled={disabledReason !== undefined || state.zoom.value <= 100}
            ariaLabel="Zoom Out"
            title={disabledReason ?? 'Zoom Out'}
            icon={<LucideIcon icon={ZoomOut} name="zoom-out" />}
          />
          <ToolbarButton
            action={`${id}:in`}
            disabled={disabledReason !== undefined || state.zoom.value >= 400}
            ariaLabel="Zoom In"
            title={disabledReason ?? 'Zoom In'}
            icon={<LucideIcon icon={ZoomIn} name="zoom-in" />}
          />
          <ToolbarButton
            action={`${id}:region`}
            pressed={!settingsActive && state.drawing.value}
            ariaLabel="Add Region Comment"
            title={disabledReason ?? 'Add Region Comment'}
            disabled={
              disabledReason !== undefined ||
              !allowRegions ||
              state.mode.value === 'difference' ||
              state.mode.value === 'slice'
            }
            icon={<LucideIcon icon={Scan} name="scan" />}
          />
        </ToolbarControlGroup>
      )}
    </>
  );
}

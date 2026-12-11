import { LucideIcon } from '@kerfjs/ui/lucide-icon';
import { ToolbarButton, ToolbarControlGroup } from '@kerfjs/ui/toolbar-control-group';
import type { SafeHtml } from 'kerfjs';
import { Code, Columns2, Compass, ListTree, Rows2, Search, Settings, ShieldAlert, Workflow, WrapText } from 'lucide';

import { AnalysisControls, wireAnalysisControls } from '../components/analysis/analysis-controls.js';
import type { AnalysisState, Selection } from '../components/analysis/analysis-state.js';
import {
  type ComparisonTool,
  ComparisonToolsMenu,
  wireComparisonToolsMenu,
} from '../components/diff/comparison-tools-menu.js';
import type { FindState } from '../components/diff/diff-find.js';
import { DiffFindControls, wireDiffFind } from '../components/diff/diff-find-controls.js';
import type { MediaDiffImages } from '../components/diff/media-diff.js';
import type { MediaDiffState } from '../components/diff/media-diff-state.ts';
import { MediaDiffToolbar } from '../components/diff/media-diff-toolbar.js';
import { effectiveLayout, type TextDiffState } from '../components/diff/text-diff.js';
import { TextDiffToolbar, wireTextDiffToolbar } from '../components/diff/text-diff-toolbar.js';
import { SymbolOutlineAction } from '../components/review/symbol-outline-action.js';
import { settingsActions } from '../components/settings/settings-view-state.js';

export type ComparisonToolbarContent =
  | { kind: 'text'; diagramAvailable: boolean; symbolsAvailable: boolean; readout: string; matches: number }
  | { kind: 'media'; images: MediaDiffImages; diagram: boolean }
  /** GB2-NXF851: several files as cards; the layout, settings and Find tools apply to all of them (GB2-K06SPH). */
  | { kind: 'files'; readout: string; matches: number; symbolsAvailable: boolean };

type ToolbarOptions = {
  text: { id: string; state: TextDiffState };
  media: { id: string; state: MediaDiffState };
  find: { id: string; state: FindState };
  analysis: { id: string; state: AnalysisState };
  outlineId: string;
  toolsId: string;
  settings: () => SafeHtml;
};

export function createComparisonToolbar({ text, media, find, analysis, outlineId, toolsId, settings }: ToolbarOptions) {
  function render(
    content: ComparisonToolbarContent | undefined,
    loading: boolean,
    diagramPending: boolean,
    settingsActive: boolean,
  ) {
    if (content === undefined) return {};
    const disabledReason = settingsActive ? 'Available in the comparison' : loading ? 'Loading comparison' : undefined;
    const diagramShown = content.kind === 'media' && content.diagram;
    const diagramAvailable =
      content.kind === 'text' ? content.diagramAvailable : content.kind === 'media' && content.diagram;
    const diagramLabel = diagramShown ? 'Show Diagram Source' : 'Render Diagram';
    const diagramControl = diagramAvailable ? (
      <ToolbarControlGroup label="Diagram View" content="icon">
        <ToolbarButton
          action="toggle-diagram"
          disabled={disabledReason !== undefined || diagramPending}
          pressed={!settingsActive && diagramShown}
          ariaLabel={diagramLabel}
          title={disabledReason ?? diagramLabel}
          icon={diagramShown ? <LucideIcon icon={Code} name="code" /> : <LucideIcon icon={Workflow} name="workflow" />}
        />
      </ToolbarControlGroup>
    ) : null;
    if (content.kind === 'media') {
      return {
        controls: (
          <>
            <MediaDiffToolbar
              id={media.id}
              images={content.images}
              state={media.state}
              allowRegions={!content.diagram}
              disabledReason={disabledReason}
              settings={settings()}
              settingsActive={settingsActive}
            />
            {diagramControl}
          </>
        ),
      };
    }

    const tools: ComparisonTool[] = [
      { action: `${find.id}:open`, label: 'Find in Diff', icon: Search, iconName: 'search' },
      {
        action: `${text.id}:split`,
        label: 'Side by Side',
        icon: Columns2,
        iconName: 'columns-2',
        checked: effectiveLayout(text.state) === 'split',
      },
      {
        action: `${text.id}:inline`,
        label: 'Inline',
        icon: Rows2,
        iconName: 'rows-2',
        checked: effectiveLayout(text.state) === 'inline',
      },
      { action: settingsActions.open, label: 'Settings', icon: Settings, iconName: 'settings' },
      {
        action: `${text.id}:wrap`,
        label: 'Wrap',
        icon: WrapText,
        iconName: 'wrap-text',
        checked: text.state.wrap.value,
      },
      {
        action: `${outlineId}:open`,
        label: 'Symbol Outline',
        icon: ListTree,
        iconName: 'list-tree',
        disabled: !content.symbolsAvailable,
      },
      {
        action: `${analysis.id}:risk`,
        label: 'Risk Analysis',
        icon: ShieldAlert,
        iconName: 'shield-alert',
        checked: analysis.state.modes.risk.enabled.value,
      },
      {
        action: `${analysis.id}:guidance`,
        label: 'Code Guidance',
        icon: Compass,
        iconName: 'compass',
        checked: analysis.state.modes.guidance.enabled.value,
      },
    ];
    if (content.kind === 'files') {
      const shared = [
        `${text.id}:split`,
        `${text.id}:inline`,
        settingsActions.open,
        `${text.id}:wrap`,
        `${find.id}:open`,
        `${outlineId}:open`,
        `${analysis.id}:risk`,
        `${analysis.id}:guidance`,
      ];
      return {
        controls: (
          <>
            <TextDiffToolbar
              id={text.id}
              state={text.state}
              settings={settings()}
              disabledReason={disabledReason}
              settingsActive={settingsActive}
            />
            <ComparisonToolsMenu
              id={toolsId}
              tools={tools
                .filter(({ action }) => shared.includes(action))
                .map((tool) => {
                  if (!tool.action.startsWith(`${analysis.id}:`) || disabledReason === undefined) return tool;
                  return { ...tool, checked: false, disabled: true, disabledReason };
                })}
            />
            <AnalysisControls
              id={analysis.id}
              state={analysis.state}
              disabledReason={disabledReason}
              showSelection={!settingsActive}
            />
          </>
        ),
        end: (
          <DiffFindControls
            id={find.id}
            state={find.state}
            readout={content.readout}
            matches={content.matches}
            disabledReason={disabledReason}
            fieldPlacement="end"
          />
        ),
        outline: (
          <SymbolOutlineAction
            id={outlineId}
            enabled={disabledReason === undefined && content.symbolsAvailable}
            disabledReason={disabledReason}
          />
        ),
      };
    }
    return {
      controls: (
        <>
          <TextDiffToolbar
            id={text.id}
            state={text.state}
            settings={settings()}
            disabledReason={disabledReason}
            settingsActive={settingsActive}
          />
          <ComparisonToolsMenu
            id={toolsId}
            tools={
              settingsActive
                ? tools
                    .filter(
                      ({ action }) => ![settingsActions.open, `${text.id}:split`, `${text.id}:inline`].includes(action),
                    )
                    .map((tool) => ({
                      ...tool,
                      checked: tool.checked === undefined ? undefined : false,
                      disabled: true,
                      disabledReason,
                    }))
                : tools.map((tool) =>
                    loading && tool.action !== settingsActions.open
                      ? { ...tool, disabled: true, disabledReason }
                      : tool,
                  )
            }
          />
          <AnalysisControls
            id={analysis.id}
            state={analysis.state}
            disabledReason={disabledReason}
            showSelection={!settingsActive}
          />
          {diagramControl}
        </>
      ),
      end: (
        <DiffFindControls
          id={find.id}
          state={find.state}
          readout={content.readout}
          matches={content.matches}
          disabledReason={disabledReason}
          fieldPlacement="end"
        />
      ),
      outline: (
        <SymbolOutlineAction
          id={outlineId}
          enabled={disabledReason === undefined && content.symbolsAvailable}
          disabledReason={disabledReason}
        />
      ),
    };
  }

  function wire(
    root: HTMLElement,
    count: () => number,
    canFind: () => boolean,
    selection: () => Selection | undefined,
  ) {
    const cleanups = [
      wireTextDiffToolbar(root, text.id, text.state),
      wireComparisonToolsMenu(root, toolsId, {
        [`${find.id}:open`]: () => {
          if (canFind()) find.state.open.value = true;
        },
      }),
      wireDiffFind(root, find.id, find.state, count, canFind),
      wireAnalysisControls(root, analysis.id, analysis.state, selection),
    ];
    return () => {
      cleanups.forEach((cleanup) => {
        cleanup();
      });
    };
  }

  return { render, wire };
}

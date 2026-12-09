import './review-workbench.css';

import { ToolbarText } from '@kerfjs/ui/toolbar-text';
import { wireWorkbench } from '@kerfjs/ui/wire-workbench';
import { Workbench } from '@kerfjs/ui/workbench';
import { type SafeHtml, signal } from 'kerfjs';

import { comparisonScrollClass } from './review-history.js';

export function createReviewWorkbenchState() {
  return {
    files: { collapsed: signal(false), size: signal(236), overlay: signal(false) },
    inspector: { collapsed: signal(false), size: signal(302), overlay: signal(false) },
  };
}

type ReviewWorkbenchState = ReturnType<typeof createReviewWorkbenchState>;

interface ReviewWorkbenchProps {
  id: string;
  hidden?: boolean;
  state: ReviewWorkbenchState;
  projectTitle: string;
  comparisonTitle: string;
  inspectorTitle: string;
  navigator: SafeHtml;
  navigatorToolbar?: SafeHtml | null;
  navigatorFooter?: SafeHtml | null;
  comparison: SafeHtml;
  /** GB2-NXF851: `sunken` while the comparison shows several files as cards. */
  comparisonAppearance?: 'default' | 'sunken';
  comparisonNavigation?: SafeHtml;
  comparisonToolbar?: SafeHtml;
  comparisonToolbarEnd?: SafeHtml;
  comparisonHeader?: SafeHtml;
  footerSettings?: SafeHtml;
  footerStatus?: SafeHtml;
  inspector: SafeHtml;
}

export function ReviewWorkbench({
  id,
  hidden,
  state,
  projectTitle,
  comparisonTitle,
  inspectorTitle,
  navigator,
  navigatorToolbar,
  navigatorFooter,
  comparison,
  comparisonAppearance = 'default',
  comparisonNavigation,
  comparisonToolbar,
  comparisonToolbarEnd,
  comparisonHeader,
  footerSettings,
  footerStatus,
  inspector,
}: ReviewWorkbenchProps) {
  return (
    <div class="review-workbench" hidden={hidden}>
      <Workbench
        id={id}
        label="Review Workbench"
        mainLabel="Comparison"
        mainMinSize={320}
        mainPane={{ contentClassName: comparisonScrollClass, appearance: comparisonAppearance }}
        main={comparison}
        mainHeader={comparisonHeader}
        mainToolbar={{
          label: 'Comparison',
          end: comparisonToolbarEnd,
          responsive: 'wrap',
          leading: (
            <>
              {comparisonNavigation}
              <ToolbarText text={comparisonTitle} size="xlarge-fixed" headingLevel={1} />
            </>
          ),
          trailing: comparisonToolbar,
        }}
        mainBottomToolbar={{
          label: 'Review Actions',
          responsive: 'wrap',
          leading: footerStatus,
          trailing: footerSettings,
        }}
        leftRail={{
          label: 'Changed Files',
          size: state.files.size.value,
          collapsed: state.files.collapsed.value,
          overlaid: state.files.overlay.value,
          responsiveOverlayAt: 730,
          resizable: { min: 180, max: 420 },
          toolbar: {
            label: 'Changed Files',
            title: <ToolbarText text={projectTitle} size="large" headingLevel={2} />,
            trailing: navigatorToolbar,
            toggle: { name: 'Files', action: `${id}:files` },
          },
          content: navigator,
          footer: navigatorFooter,
        }}
        rightRail={{
          label: 'Inspector',
          size: state.inspector.size.value,
          collapsed: state.inspector.collapsed.value,
          overlaid: state.inspector.overlay.value,
          // GB2-26T0DM: hidden behind Settings, the rail has no width, so it must not collapse as an overlay.
          responsiveOverlayAt: hidden === true ? undefined : 1080,
          resizable: { min: 240, max: 480 },
          toolbar: {
            label: 'Inspector',
            title: <ToolbarText text={inspectorTitle} size="xlarge-fixed" headingLevel={2} />,
            toggle: { name: 'Inspector', action: `${id}:inspector` },
          },
          content: inspector,
        }}
      />
    </div>
  );
}

export function wireReviewWorkbench(
  root: HTMLElement,
  id: string,
  state: ReviewWorkbenchState,
  keepFilesOpenOn?: (target: Node) => boolean,
) {
  const stopWorkbench = wireWorkbench(root, {
    id,
    panels: {
      leftRail: { ...state.files, keepOpenOn: keepFilesOpenOn },
      rightRail: { ...state.inspector, keepFocusedOpen: true },
    },
  });
  const controller = new AbortController();

  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest<HTMLButtonElement>('button[data-action]');
      const action = control?.dataset.action;
      const panel = action === `${id}:files` ? state.files : action === `${id}:inspector` ? state.inspector : null;
      if (panel === null || control === null || action === undefined) return;

      const wasFocused = document.activeElement === control;
      panel.collapsed.value = !panel.collapsed.value;
      if (wasFocused) {
        requestAnimationFrame(() => {
          if (!control.isConnected && document.activeElement === document.body) {
            root.querySelector<HTMLButtonElement>(`[data-action="${CSS.escape(action)}"]`)?.focus();
          }
        });
      }
    },
    { signal: controller.signal },
  );

  return () => {
    controller.abort();
    stopWorkbench();
  };
}

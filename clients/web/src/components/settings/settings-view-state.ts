import { wireWorkbench } from '@kerfjs/ui/wire-workbench';
import { type Signal, signal } from 'kerfjs';

export type SettingsCategory = 'general' | 'ai' | 'guidance' | 'renderers' | 'storage';

export const settingsActions = {
  open: 'settings:open',
  choose: 'settings:choose',
  appearance: 'settings:appearance',
} as const;

export function isSettingsCategory(value: string | undefined): value is SettingsCategory {
  return value === 'general' || value === 'ai' || value === 'guidance' || value === 'renderers' || value === 'storage';
}

type PanelState = { collapsed: Signal<boolean>; overlay: Signal<boolean>; size: Signal<number> };

/**
 * GB2-26T0DM: pass the review Inspector's panel state so the rail keeps its width and visibility in Settings.
 * The width is shared; whether it is shown is copied on entering and leaving, because each workbench's
 * responsive overlay changes its own `collapsed` signal.
 */
export function createSettingsViewState(review?: PanelState) {
  return {
    active: signal(false),
    category: signal<SettingsCategory>('general'),
    rail: { collapsed: signal(false), overlay: signal(false), size: signal(236) },
    inspector: {
      collapsed: signal(review?.collapsed.peek() ?? false),
      overlay: signal(false),
      size: review?.size ?? signal(302),
    },
    review,
  };
}

export type SettingsViewState = ReturnType<typeof createSettingsViewState>;

export function wireSettingsView(
  root: HTMLElement,
  id: string,
  state: SettingsViewState,
  activate: (category: SettingsCategory) => void,
  {
    browserHistory = true,
    reviewModeActions,
  }: { browserHistory?: boolean; reviewModeActions?: ReadonlySet<string> } = {},
) {
  const controller = new AbortController();
  const { signal } = controller;
  const stopWorkbench = wireWorkbench(root, {
    id,
    panels: { leftRail: state.rail, rightRail: { ...state.inspector, keepFocusedOpen: true } },
  });
  let requestedReviewMode: string | undefined;

  function choose(category: SettingsCategory) {
    state.category.value = category;
    activate(category);
    if (state.rail.overlay.value) state.rail.collapsed.value = true;
  }

  function show(shown: boolean) {
    if (shown === state.active.value) return;
    // An overlaid rail's visibility is the breakpoint's, not the person's choice, so it is not carried over.
    const { review, inspector } = state;
    if (review !== undefined) {
      if (shown && !review.overlay.peek()) inspector.collapsed.value = review.collapsed.peek();
      if (!shown && !inspector.overlay.peek()) review.collapsed.value = inspector.collapsed.peek();
    }
    state.active.value = shown;
    if (shown) choose('general');
    const actions =
      requestedReviewMode === undefined ? [settingsActions.open] : [requestedReviewMode, settingsActions.open];
    requestedReviewMode = undefined;
    requestAnimationFrame(() => {
      if (shown !== state.active.value) return;
      for (const target of actions) {
        const button = root.querySelector<HTMLElement>(`[data-action="${CSS.escape(target)}"]`);
        if (button && !button.matches(':disabled') && button.getClientRects().length > 0) {
          button.focus();
          return;
        }
      }
      if (!shown) root.querySelector<HTMLElement>('[data-comparison-tools] button[aria-haspopup="menu"]')?.focus();
    });
  }

  function syncFromLocation() {
    show(new URL(window.location.href).searchParams.has('settings'));
  }

  function close() {
    if (!state.active.value) return;
    if (!browserHistory) {
      show(false);
      return;
    }
    if (window.history.state === settingsActions.open) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('settings');
    window.history.replaceState(window.history.state, '', url);
    syncFromLocation();
  }

  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest<HTMLElement>('[data-action]');
      if (control === null || control.matches(':disabled')) return;
      const action = control.dataset.action;
      if (action === undefined) return;
      if (state.active.value && (action === settingsActions.open || reviewModeActions?.has(action) === true)) {
        if (action !== settingsActions.open) requestedReviewMode = action;
        close();
      } else if (action === settingsActions.open) {
        if (browserHistory) {
          const url = new URL(window.location.href);
          url.searchParams.set('settings', '');
          window.history.pushState(settingsActions.open, '', url);
        }
        show(true);
      }
      if (action === settingsActions.choose && isSettingsCategory(control.dataset.itemId)) {
        choose(control.dataset.itemId);
      }
      const panel =
        action === `${id}:categories` ? state.rail : action === `${id}:inspector` ? state.inspector : undefined;
      if (panel !== undefined) {
        const restore = document.activeElement === control;
        panel.collapsed.value = !panel.collapsed.value;
        if (restore) {
          requestAnimationFrame(() => {
            if (document.activeElement === document.body) {
              root.querySelector<HTMLElement>(`[data-action="${CSS.escape(action)}"]`)?.focus();
            }
          });
        }
      }
    },
    { signal },
  );
  if (browserHistory) {
    window.addEventListener('popstate', syncFromLocation, { signal });
    syncFromLocation();
  }
  return {
    close,
    dispose: () => {
      controller.abort();
      stopWorkbench();
    },
  };
}

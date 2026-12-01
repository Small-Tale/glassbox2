import { Button } from '@kerfjs/ui/button';
import { Row } from '@kerfjs/ui/row';
import { closeDialog, DialogSurface, openDialog } from '@kerfjs/ui/surface-scaffold';
import { effect } from 'kerfjs';

import type { ReviewSourceState } from './review-source.js';
import { renderOpenComparison, SourceForm, wireSourceForm } from './source-form.js';

export function SourceDialog({ id, state }: { id: string; state: ReviewSourceState }) {
  const formId = `${id}-form`;
  const pending = state.pending.value;
  return (
    <DialogSurface
      id={id}
      className="source-dialog"
      label="Comparison Source"
      size="small"
      bodyInset="none"
      footerInset="comfortable"
      rootAttributes={{ 'data-key': id }}
      footer={
        <Row hAlign="full" flex wrap>
          <Button emphasis="secondary" disabled={pending} rootAttributes={{ 'data-dialog-close': '' }}>
            Cancel
          </Button>
          {renderOpenComparison(formId, pending)}
        </Row>
      }
    >
      <SourceForm id={formId} state={state} submitInFooter />
    </DialogSurface>
  );
}

export function wireSourceDialog(root: HTMLElement, id: string, state: ReviewSourceState, available = () => true) {
  const controller = new AbortController();
  const { signal } = controller;
  const dialog = () => root.querySelector<HTMLDialogElement>(`dialog#${CSS.escape(id)}`);
  const stopForm = wireSourceForm(root, `${id}-form`, state);
  const stopOpen = effect(() => {
    const formOpen = state.formOpen.value && available();
    const modal = dialog();
    if (modal === null || modal.open === formOpen) return;
    if (formOpen) openDialog(modal);
    else closeDialog(modal);
  });
  root.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return;
      const trigger = event.target.closest<HTMLElement>('[data-action]');
      if (trigger?.dataset.action === `${id}:open`) {
        const modal = dialog();
        if (modal === null) return;
        trigger.focus();
        state.formOpen.value = true;
        openDialog(modal);
      }
    },
    { signal },
  );
  root.addEventListener(
    'kui-request-close',
    (event) => {
      if (event.target === dialog() && state.pending.peek()) event.preventDefault();
    },
    { capture: true, signal },
  );
  root.addEventListener(
    'close',
    (event) => {
      if (event.target === dialog()) state.formOpen.value = false;
    },
    { capture: true, signal },
  );
  return () => {
    stopOpen();
    stopForm();
    controller.abort();
  };
}

import { validateScene } from './scene.mjs';

const open = { action: 'open-comparison' };
const select = (name) => ({ action: 'select-file', name });
const control = (role, name, value) => ({ action: 'use-control', role, name, value });
const button = (name) => control('button', name);
const key = (name) => ({ action: 'press-key', key: name });
const evidence = (name, expect, steps) => ({ name, expect, ready: 'flow-evidence', steps });
const matchText = (text) => ({ text });
const heading = (name) => ({ role: 'heading', name });
const pressed = (name) => ({ role: 'button', name, pressed: true });
const comment = { action: 'comment', line: 3, text: 'Check the temporary path before replacing the file.' };

function flow(id, title, frames, extra = {}) {
  return validateScene({
    id,
    title,
    suites: ['comparison'],
    kind: frames.length === 1 ? 'still' : 'animation',
    viewport: { width: 1440, height: 900 },
    scheme: 'light',
    frames,
    ...extra,
  });
}

export const flowScenes = [
  flow('workbench-source-recovery', 'Recover from a source error', [
    { name: 'error', state: 'error', steps: [] },
    evidence('recovered', heading('review.ts'), [open, select('review.ts')]),
  ]),
  flow(
    'workbench-git-modes',
    'Open Git revision modes',
    [
      ['staged', 'Staged Changes', heading('mark.svg'), 'mark.svg'],
      ['unstaged', 'Unstaged Changes', heading('review.ts'), 'review.ts'],
      ['commit', 'Commit', heading('history.ts'), 'history.ts'],
      ['range', 'Commit Range', heading('history.ts'), 'history.ts'],
      ['branch', 'Branch Comparison', matchText('No Changed Files')],
    ].map(([name, mode, expect, file]) =>
      evidence(name, expect, [{ action: 'open-git-mode', mode }, ...(file === undefined ? [] : [select(file)])]),
    ),
  ),
  flow('workbench-direct-folders', 'Compare folders directly', [
    {
      name: 'diff',
      ready: 'diff',
      steps: [{ action: 'open-direct-comparison', folders: true }, select('release-notes.txt')],
    },
  ]),
  flow(
    'workbench-difftool',
    'Open a Git difftool review',
    [{ name: 'diff', ready: 'diff', steps: [select('release-notes.txt')] }],
    { difftool: true },
  ),
  flow('workbench-review-tools', 'Filter and review a changed file', [
    evidence('filtered', matchText('No Matching Files'), [
      open,
      control('searchbox', 'Filter Changed Files', 'absent'),
    ]),
    evidence('inline', pressed('Inline'), [
      control('searchbox', 'Filter Changed Files', ''),
      select('review.ts'),
      button('Inline'),
    ]),
    evidence('reviewed', { role: 'img', name: 'Reviewed' }, [
      button('File Actions'),
      control('menuitemcheckbox', 'Mark Reviewed'),
    ]),
    evidence('history', heading('review.ts'), [select('mark.svg'), button('Previous File Visit')]),
    evidence('find', matchText('1 of 1'), [
      key('Control+f'),
      control('searchbox', 'Find in Diff', 'return notes.length'),
    ]),
  ]),
  flow(
    'workbench-narrative-order',
    'Browse files in the suggested review order',
    [{ name: 'narrative', ready: 'analysis-narrative', steps: [open, { action: 'order-files', order: 'narrative' }] }],
    { analysis: 'fixture' },
  ),
  flow('workbench-image-gestures', 'Zoom, pan, and focus the comparison image', [
    {
      name: 'zoomed',
      ready: 'media-zoomed',
      steps: [open, select('mark.svg'), ...Array.from({ length: 8 }, () => button('Zoom In'))],
    },
    { name: 'panned', ready: 'media', steps: [{ action: 'pan-image' }] },
    evidence('focused', { role: 'button', name: 'Exit Focus' }, [button('Focus After Image')]),
  ]),
  flow('workbench-discussion-actions', 'Reply to a thread and move its anchor', [
    evidence('reply', matchText('1 reply'), [
      open,
      select('review.ts'),
      comment,
      control('textbox', 'Reply', 'The replacement now uses a unique path.'),
      button('Post Reply'),
    ]),
    evidence('moved', matchText('review.ts · After line 6'), [
      button('Move Comment'),
      control('spinbutton', 'Move to Line', '6'),
      button('Move'),
    ]),
  ]),
  flow(
    'workbench-analysis-settings',
    'Choose an analysis model and read guidance',
    [
      evidence('model', matchText('fixture'), [
        key('Escape'),
        button('Settings'),
        button('AI Settings'),
        control('combobox', 'Provider'),
        control('option', 'Demo Analysis Fixture'),
        button('Load Models'),
        control('combobox', 'Model'),
        control('option', 'fixture'),
      ]),
      evidence('guidance', matchText('Line 1 · Read the new value.'), [
        { action: 'save-analysis-settings' },
        open,
        select('review.ts'),
        button('Code Guidance'),
      ]),
    ],
    { analysis: 'fixture' },
  ),
  flow('workbench-storage', 'Review feedback storage and its cleanup confirmation', [
    evidence('usage', matchText('By Project'), [
      open,
      select('review.ts'),
      comment,
      button('Settings'),
      button('Feedback Storage'),
    ]),
    evidence('confirm', matchText('Clear All Saved Feedback?'), [button('Clear All')]),
  ]),
  flow('workbench-renderer-settings', 'Check diagram renderer setup', [
    evidence('status', matchText('No Renderer Configured'), [
      key('Escape'),
      button('Settings'),
      button('Diagram Renderers'),
      button('Check Again'),
    ]),
  ]),
  flow(
    'workbench-context-and-definition',
    'Reveal context and follow a definition',
    [
      evidence('context', { role: 'button', name: 'Add Comment to After Line 25' }, [
        open,
        select('context.ts'),
        { action: 'reveal-context' },
      ]),
      { name: 'definition', ready: 'definition-target', steps: [select('lookup.ts'), { action: 'jump-definition' }] },
    ],
    { extended: true },
  ),
  flow(
    'workbench-render-diagram',
    'Render a diagram using the local fixture',
    [{ name: 'diagram', ready: 'media', steps: [open, select('flow.dot'), button('Render Diagram')] }],
    { extended: true, renderer: 'fixture' },
  ),
  flow('workbench-image-comment', 'Comment on a region of an image', [
    evidence('region', matchText('Saves automatically'), [
      open,
      select('mark.png'),
      { action: 'start-image-region' },
      control('textbox', 'Comment', 'Check the fill inside this region.'),
      button('Add Comment'),
    ]),
  ]),
  flow(
    'workbench-publish-feedback',
    'Preview an attachment and publish an AI instruction',
    [
      evidence('attachment', { role: 'button', name: 'Shrink sample.png' }, [
        open,
        select('review.ts'),
        comment,
        { action: 'attach-sample' },
      ]),
      evidence('published', matchText('AI instruction copied.'), [
        button('Share Feedback'),
        control('menuitem', 'Copy AI Instruction'),
      ]),
    ],
    { clipboard: 'fixture' },
  ),
  flow(
    'workbench-cited-commit',
    'Open the commit linked by an AI note',
    [
      {
        name: 'commit',
        ready: 'cited-commit-diff',
        steps: [
          open,
          { action: 'order-files', order: 'risk' },
          select('review.ts'),
          { action: 'open-ai-note' },
          { action: 'follow-cited-commit' },
        ],
      },
    ],
    { analysis: 'fixture' },
  ),
  flow('workbench-saved-review', 'Restore a saved discussion after restarting the host', [
    evidence('restored', matchText('Saves automatically'), [
      open,
      select('review.ts'),
      comment,
      { action: 'restore-saved-review' },
    ]),
  ]),
];

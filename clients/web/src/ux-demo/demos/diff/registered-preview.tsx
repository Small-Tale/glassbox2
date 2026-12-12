import { CatalogExample, CatalogExampleStack } from '@kerfjs/ui/catalog';
import { Text } from '@kerfjs/ui/text';

import { RegisteredPreview, wireRegisteredPreview } from '../../../components/diff/registered-preview.js';
import { createRegisteredPreviews } from '../../../components/diff/registered-previews.js';
import type { RendererPreviewTarget } from '../../../shared/contract/renderer-preview.js';
import { resetDemo, wireDemoAction } from '../focused-examples.js';

const id = 'demo-registered-preview';
const selection = {
  source: { kind: 'paths', before: 'before', after: 'after' },
  path: 'report.txt',
  index: 0,
} as const;
const samples = [
  { name: 'Ready', key: 'ready', attachment: 'report.txt' },
  { name: 'Static Report', key: 'static' },
  { name: 'No Association', key: 'empty' },
  { name: 'Rendering Preview', key: 'pending' },
  { name: 'Preview Unavailable', key: 'failed' },
  {
    name: 'Long Attachment Name',
    key: 'long',
    attachment: 'monthly-revenue-and-expense-trends-by-project-and-region.txt',
  },
];
const previews = createRegisteredPreviews((target, abort, revision) => {
  if (revision === undefined) return Promise.resolve({ revision: 'fixture' });
  if (target.kind === 'comparison' && target.file.path === 'pending') {
    return new Promise((_resolve, reject) => {
      abort.addEventListener(
        'abort',
        () => {
          reject(new DOMException('Preview cancelled', 'AbortError'));
        },
        { once: true },
      );
    });
  }
  if (target.kind === 'comparison' && target.file.path === 'failed') return Promise.reject(new Error('Unavailable'));
  if (target.kind === 'comparison' && target.file.path === 'static') {
    return Promise.resolve({
      content_type: 'text/html',
      data_base64: btoa(
        '<h1>Monthly report</h1><table><tr><th>Region</th><th>Count</th></tr><tr><td>North</td><td>14</td></tr></table>',
      ),
    });
  }
  return Promise.resolve({
    content_type: 'image/svg+xml',
    data_base64: btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="100"><rect width="240" height="100" fill="lightblue"/><text x="20" y="55">Monthly Report</text></svg>',
    ),
  });
});
const targets = new Map<string, RendererPreviewTarget>();
for (const { key, attachment } of samples) {
  if (key === 'empty') continue;
  targets.set(
    `${key}:after`,
    attachment === undefined
      ? { kind: 'comparison', file: { ...selection, path: key }, side: 'after' }
      : { kind: 'attachment', attachment: { selection, thread: 1, attachment: 1 } },
  );
}
const reset = () => {
  previews.sync({}, targets);
  for (const key of targets.keys()) void previews.toggle(key);
};

export function RegisteredPreviewDemo() {
  return (
    <CatalogExampleStack width="full" rootAttributes={{ 'data-demo': 'registered-preview' }}>
      {samples.map(({ name, key, attachment }) => (
        <CatalogExample label={name} viewport={{ height: 'medium' }}>
          <RegisteredPreview id={id} target={key} previews={previews} attachment={attachment} />
          <Text>Monthly Report source</Text>
        </CatalogExample>
      ))}
      {resetDemo(id)}
    </CatalogExampleStack>
  );
}

export function wireRegisteredPreviewDemo(root: HTMLElement) {
  reset();
  const stop = wireRegisteredPreview(root, id, previews);
  const stopReset = wireDemoAction(root, `${id}:reset`, reset);
  return () => {
    previews.clear();
    stopReset();
    stop();
  };
}

import { initMerman, renderSvg, resourceOptions } from '@mermanjs/web-render';
import wasm from '@mermanjs/web-render/wasm?url';

import { boundedMermaidSources, isBoundedSvg, maxMermaidSourceBytes, maxMermaidSvgBytes } from './mermaid-protocol.ts';

async function render(sources: unknown) {
  if (!boundedMermaidSources(sources)) return null;

  try {
    await initMerman({ wasm });
    const results = sources.map((source) =>
      source === null
        ? null
        : renderSvg(source, {
            timeout_ms: 2_000,
            resources: resourceOptions('constrained', {
              max_source_bytes: maxMermaidSourceBytes,
              max_svg_bytes: maxMermaidSvgBytes,
            }),
            svg: { pipeline: 'resvg-safe', root_background_color: '#ffffff' },
          }),
    );
    return results.every((svg, index) => sources[index] === null || isBoundedSvg(svg)) ? results : null;
  } catch {
    return null;
  }
}

self.addEventListener(
  'message',
  (event: MessageEvent<unknown>) => {
    void render(event.data).then((result) => {
      self.postMessage(result);
    });
  },
  { once: true },
);

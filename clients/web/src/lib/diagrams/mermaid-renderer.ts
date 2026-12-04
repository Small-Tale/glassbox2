import { initMerman, renderSvg, resourceOptions } from '@mermanjs/web-render';
import wasm from '@mermanjs/web-render/wasm?url';

import { maxDiagramSourceBytes, maxDiagramSvgBytes } from './diagram-protocol.ts';

export async function mermaidRenderer() {
  await initMerman({ wasm });
  const resources = resourceOptions('constrained', {
    max_source_bytes: maxDiagramSourceBytes,
    max_svg_bytes: maxDiagramSvgBytes,
  });
  return (source: string) =>
    renderSvg(source, {
      timeout_ms: 2_000,
      resources,
      svg: { pipeline: 'resvg-safe', root_background_color: '#ffffff' },
    });
}

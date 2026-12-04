import { isBoundedSvg, isDiagramRequest } from './diagram-protocol.ts';

async function render(request: unknown) {
  if (!isDiagramRequest(request)) return null;
  const { format, sources } = request;
  try {
    const draw =
      format === 'graphviz'
        ? await (await import('./graphviz-renderer.ts')).graphvizRenderer()
        : await (await import('./mermaid-renderer.ts')).mermaidRenderer();
    const results = sources.map((source) => (source === null ? null : draw(source)));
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

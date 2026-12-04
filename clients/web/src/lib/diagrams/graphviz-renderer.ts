import { type Engine, Graphviz } from '@hpcc-js/wasm-graphviz';

const layoutEngines = new Set<string>([
  'dot',
  'neato',
  'fdp',
  'sfdp',
  'circo',
  'twopi',
  'osage',
  'patchwork',
  'nop',
  'nop2',
]);

function supportedEngine(engine: string): engine is Engine {
  return layoutEngines.has(engine);
}

export async function graphvizRenderer() {
  const graphviz = await Graphviz.load();
  return (source: string) => {
    const graph = graphviz.read(source);
    let engine: string;
    try {
      // The offline worker supplies no host files. Leave image-dependent graphs readable as source.
      if (
        graph
          .nodeNames()
          .some((node) => graph.getNodeAttr(node, 'image') !== '' || graph.getNodeAttr(node, 'shapefile') !== '') ||
        /<\s*img\b/iu.test(graph.write())
      ) {
        return null;
      }
      engine = graph.getGraphAttr('layout') || 'dot';
    } finally {
      graph.delete();
    }

    if (!supportedEngine(engine)) return null;
    // GB2-E6WHK0: direct layout preserves implicit labels even on the first graph.
    const output = graphviz.layout(source, 'svg', engine);
    const svgStart = output.indexOf('<svg ');
    // Drop the XML profile and external SVG doctype before constructing an opaque image URL.
    return svgStart < 0 ? null : output.slice(svgStart);
  };
}

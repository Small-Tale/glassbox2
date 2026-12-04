import { boundedMermaidSources, isBoundedSvg } from './mermaid-protocol.ts';

const deadlineMilliseconds = 10_000;

export function renderMermaid(sources: (string | null)[], signal: AbortSignal): Promise<(string | null)[] | null> {
  if (signal.aborted || !boundedMermaidSources(sources)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./mermaid-worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    function finish(result: (string | null)[] | null) {
      clearTimeout(deadline);
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      resolve(result);
    }
    const cancel = () => {
      finish(null);
    };
    const deadline = setTimeout(cancel, deadlineMilliseconds);
    signal.addEventListener('abort', cancel, { once: true });
    worker.addEventListener('error', cancel, { once: true });
    worker.addEventListener('messageerror', cancel, { once: true });
    worker.addEventListener(
      'message',
      ({ data }: MessageEvent<unknown>) => {
        const valid =
          Array.isArray(data) &&
          data.length === sources.length &&
          data.every((svg: unknown, index: number) => (sources[index] === null ? svg === null : isBoundedSvg(svg)));
        finish(valid ? (data as (string | null)[]) : null);
      },
      { once: true },
    );
    try {
      worker.postMessage(sources);
    } catch {
      cancel();
    }
  });
}

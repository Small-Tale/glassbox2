import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { uxReviewPlugin } from '@kerfjs/ui/vite-ux-review';
import { defineConfig } from 'vite';

function configureCatalogRoute(server) {
  server.middlewares.use((request, response, next) => {
    const url = request.url ?? '';
    const queryStart = url.indexOf('?');
    const pathname = queryStart === -1 ? url : url.slice(0, queryStart);
    if (pathname !== '/ux-demo') return next();

    const query = queryStart === -1 ? '' : url.slice(queryStart);
    response.writeHead(308, { Location: `/ux-demo/${query}` });
    response.end();
  });
}

function mermanNotices() {
  const require = createRequire(import.meta.url);
  const root = resolve(dirname(require.resolve('@mermanjs/web-render/wasm')), '../..');
  return {
    name: 'glassbox-merman-notices',
    async generateBundle() {
      const noticesDirectory = 'THIRD_PARTY_LICENSES';
      const noticeFiles = [
        'LICENSE',
        'THIRD_PARTY_NOTICES.md',
        ...(await readdir(join(root, noticesDirectory), { recursive: true, withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .map((entry) => resolve(entry.parentPath, entry.name).slice(root.length + 1)),
      ];
      for (const notice of noticeFiles.sort()) {
        this.emitFile({
          type: 'asset',
          fileName: `notices/merman/${notice.replaceAll('\\', '/')}`,
          source: await readFile(join(root, notice)),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [
    uxReviewPlugin(),
    mermanNotices(),
    {
      name: 'glassbox-catalog-route',
      configureServer: configureCatalogRoute,
      configurePreviewServer: configureCatalogRoute,
    },
  ],
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      input: {
        app: resolve(import.meta.dirname, 'index.html'),
        'ux-demo': resolve(import.meta.dirname, 'ux-demo/index.html'),
      },
    },
  },
});

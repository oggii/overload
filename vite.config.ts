import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';

// Dev server only: recorded answers of the Rust side for the browser preview (src/lib/host-preview.ts).
// They live in captures/ (git-ignored), never in public/, so they cannot end up in a build.
const previewFixtures = () => ({
  name: 'overload-preview-fixtures',
  configureServer(server: any) {
    server.middlewares.use('/preview/fixtures.json', (_req: any, res: any) => {
      if (!fs.existsSync('captures/fixtures.json')) { res.statusCode = 404; res.end('no fixtures recorded'); return; }
      res.setHeader('content-type', 'application/json');
      fs.createReadStream('captures/fixtures.json').pipe(res);
    });
  },
});

// Built into dist/ and served to the app window by Tauri; `npm run dev` serves it on :5188 for `tauri dev`.
export default defineConfig({
  clearScreen: false,
  plugins: [react(), tailwindcss(), previewFixtures()],
  build: { target: 'chrome130', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
  server: { port: 5188, strictPort: true },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';

// The renderer is loaded by Electron from dist/ (file://), so asset paths must be relative.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: { target: 'chrome130', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
  server: { port: 5188, strictPort: true },
});

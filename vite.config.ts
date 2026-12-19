import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';

// Built into dist/ and served to the app window by Tauri; `npm run dev` serves it on :5188 for `tauri dev`.
export default defineConfig({
  clearScreen: false,
  plugins: [react(), tailwindcss()],
  build: { target: 'chrome130', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
  server: { port: 5188, strictPort: true },
});
